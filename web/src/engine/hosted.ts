import { GESTURES, type Effort, type EngineJob } from '../../../shared/protocol.ts';
import { HOSTED, isPlayer, type HostedProvider } from '../../../shared/players.ts';
import { objectIn } from '../../../shared/reply.ts';
import { helpers, isTimeout, pause, Unanswered, type Answer } from './answer.ts';

type Chat = Extract<EngineJob, { kind: 'chat' }>;
type Json = Record<string, any>;
type Reading = Omit<Answer, 'ms' | 'effort'>;

/**
 * What a request asks for beyond the prompt: how much thinking, a fixed form for the reply, and how many tokens it may take, thinking
 * included. Models differ in what they accept, so a refused request is tried again without the one that was turned down.
 */
interface Shape { effort: Effort | null; form: boolean; room: number }
/** What has been turned down. */
type Refused = Partial<Record<keyof Shape, true>>;

interface Provider {
  headers(key: string): Record<string, string>;
  /** Where the models this key can use are listed, and how to read that list. */
  list: string;
  models(body: Json): string[];
  ask(model: string, job: Chat, shape: Shape): { url: string; body: Json };
  read(body: Json): Reading;
}

/**
 * The same format for every decision in a match. Providers prepare each new format before the model may start, and a
 * format listing the menu would be a new one nearly every time. The menu is in the prompt, and the server
 * checks every move anyway. Not every company takes limits for a number or a text either, so those are only in the words.
 */
const FIELDS: Record<string, object> = {
  thought: { type: 'string', description: 'One short sentence.' },
  win_chance: { type: 'integer', description: 'A whole number from 0 to 100.' },
  action: { type: 'string', description: 'One item from the menu, copied exactly.' },
  gesture: { type: 'string', enum: [...GESTURES] },
  say: { type: 'string', description: 'One short sentence to your opponent, or nothing.' },
  speech: { type: 'string', description: 'Two or three short sentences.' },
  why: { type: 'string', description: 'One short sentence.' },
  sure: { type: 'integer', description: 'A whole number from 0 to 100.' },
};
function formatOf(job: Chat): object {
  const { properties = {} } = job.schema as { properties?: Record<string, { type?: string; description?: string }> };
  // The server may ask for a line of text that this page has never heard of. It goes out the way it came.
  const known = Object.entries(properties).flatMap(([name, { type, description }]) => (name in FIELDS ? [[name, FIELDS[name]]] : type === 'string' ? [[name, { type, ...(description && { description }) }]] : []) as [string, object][]);
  const asked = Object.fromEntries(known.length ? known : ['action', 'gesture'].map((name) => [name, FIELDS[name]]));
  return { type: 'object', properties: asked, required: Object.keys(asked), additionalProperties: false };
}

/** A move itself takes about twenty tokens, and the rest is for thinking. Whoever is to think harder must not run into a wall, and that goes for a model that does not take the setting and thinks as much as it likes, too. */
const ROOM = { usual: 8192, plenty: 32_768 };

/** Whether an answer that ran out of room was over before it had come to a move. */
const unfinished = (text: string, outside: string): boolean => !outside && !objectIn(text.trim());

const cutShort = () => new Unanswered('model_error', 'The model ran out of room before it answered');
const formless = () => new Unanswered('model_error', 'The answer did not come in the form that was asked for');
const declined = (said?: string) => new Unanswered('model_error', 'The model declined to answer', said);
const newest = (list: Json[]) => [...list].sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => String(m.id));

const PROVIDERS: Record<HostedProvider, Provider> = {
  anthropic: {
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }),
    list: 'https://api.anthropic.com/v1/models?limit=1000',
    models: (body) => (body.data ?? []).map((m: Json) => m.id),
    ask: (model, job, shape) => ({
      url: 'https://api.anthropic.com/v1/messages',
      body: {
        model, max_tokens: shape.effort || shape.form ? shape.room : 4096, system: job.system, messages: [{ role: 'user', content: job.user }],
        // Some older models only think if they are told to, however much effort is asked for. With little effort they never were, and that stays as it is, so that results can be compared.
        ...(shape.effort === 'medium' && { thinking: { type: 'adaptive' } }),
        ...((shape.effort || shape.form) && { output_config: { ...(shape.form && { format: { type: 'json_schema', schema: formatOf(job) } }), ...(shape.effort && { effort: shape.effort }) } }),
      },
    }),
    read(body) {
      const blocks: Json[] = body.content ?? [];
      const text = blocks.filter((c) => c.type === 'text').map((c) => c.text).join('');
      const outside = helpers(
        [
          ...blocks.filter((c) => /tool|search|fetch|execution/.test(c.type)).map((c) => c.name ?? c.type),
          ...Object.entries(body.usage?.server_tool_use ?? {}).filter(([, n]) => Number(n) > 0).map(([what]) => what),
        ],
        blocks.some((c) => c.citations?.length),
      );
      if (body.stop_reason === 'refusal') throw declined();
      if (body.stop_reason === 'schema_enforcement_failed' && unfinished(text, outside)) throw formless();
      if (body.stop_reason === 'max_tokens' && unfinished(text, outside)) throw cutShort();
      return { text, promptTokens: body.usage?.input_tokens ?? 0, replyTokens: body.usage?.output_tokens ?? 0, outside, model: body.model };
    },
  },
  openai: {
    headers: (key) => ({ authorization: `Bearer ${key}` }),
    list: 'https://api.openai.com/v1/models',
    models: (body) => newest(body.data ?? [])
      .filter((id) => /^(gpt-|chatgpt-|o\d)/.test(id) && !/audio|realtime|transcribe|tts|image|embed|search|moderation|instruct|live|translate/.test(id)),
    ask: (model, job, shape) => ({
      url: 'https://api.openai.com/v1/responses',
      body: {
        model, instructions: job.system, input: job.user, max_output_tokens: shape.room, store: false,
        ...(shape.form && { text: { format: { type: 'json_schema', name: 'move', schema: formatOf(job), strict: true } } }),
        ...(shape.effort && { reasoning: { effort: shape.effort } }),
      },
    }),
    read(body) {
      const items: Json[] = body.output ?? [];
      const parts: Json[] = items.flatMap((o) => (o.type === 'message' ? o.content ?? [] : []));
      const text = parts.filter((c) => c.type === 'output_text').map((c) => c.text).join('');
      const outside = helpers(items.filter((o) => /_call|mcp/.test(o.type)).map((o) => o.type), parts.some((c) => c.annotations?.length));
      if (!text && !outside && parts.some((c) => c.type === 'refusal')) throw declined();
      if (body.status === 'incomplete' && unfinished(text, outside)) throw body.incomplete_details?.reason === 'content_filter' ? declined() : cutShort();
      return { text, promptTokens: body.usage?.input_tokens ?? 0, replyTokens: body.usage?.output_tokens ?? 0, outside, model: body.model };
    },
  },
  xai: {
    headers: (key) => ({ authorization: `Bearer ${key}` }),
    list: 'https://api.x.ai/v1/models',
    // Models that search or call in others on their own would not be playing from their own knowledge.
    models: (body) => newest(body.data ?? []).filter((id) => /^grok-/.test(id) && !/image|imagine|video|voice|audio|embed|search|research|multi-agent/.test(id)),
    ask: (model, job, shape) => ({
      url: 'https://api.x.ai/v1/chat/completions',
      body: {
        model, messages: [{ role: 'system', content: job.system }, { role: 'user', content: job.user }], max_completion_tokens: shape.room, stream: false,
        ...(shape.form && { response_format: { type: 'json_schema', json_schema: { name: 'move', schema: formatOf(job), strict: true } } }),
        ...(shape.effort && { reasoning_effort: shape.effort }),
      },
    }),
    read(body) {
      const choice = body.choices?.[0] ?? {};
      const text = choice.message?.content ?? '';
      const used = Object.entries(body.server_side_tool_usage ?? body.usage?.server_side_tool_usage ?? {}).filter(([, n]) => Number(n) > 0).map(([what]) => what);
      const outside = helpers(
        [...(choice.message?.tool_calls ?? []).map((c: Json) => c.function?.name ?? c.type), ...used],
        !!body.citations?.length || body.usage?.num_sources_used > 0,
      );
      if (!text && !outside && choice.message?.refusal) throw declined();
      if (choice.finish_reason === 'length' && unfinished(text, outside)) throw cutShort();
      // The thinking is on the bill, but only the total has it.
      const { prompt_tokens: read = 0, completion_tokens: written = 0, total_tokens: total = 0 } = body.usage ?? {};
      return { text, promptTokens: read, replyTokens: Math.max(written, total - read), outside, model: body.model };
    },
  },
  google: {
    headers: (key) => ({ 'x-goog-api-key': key }),
    list: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    models: (body) => (body.models ?? [])
      .filter((m: Json) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
      .map((m: Json) => String(m.name).replace(/^models\//, ''))
      .filter((id: string) => /^gemini-/.test(id) && !/image|tts|audio|live|embed|robotics|computer|video|research/.test(id)),
    ask: (model, job, shape) => ({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      body: {
        systemInstruction: { parts: [{ text: job.system }] },
        contents: [{ role: 'user', parts: [{ text: job.user }] }],
        generationConfig: {
          maxOutputTokens: shape.room,
          ...(shape.form && { responseMimeType: 'application/json', responseJsonSchema: formatOf(job) }),
          ...(shape.effort && { thinkingConfig: { thinkingLevel: shape.effort } }),
        },
      },
    }),
    read(body) {
      const candidate = body.candidates?.[0];
      const parts: Json[] = candidate?.content?.parts ?? [];
      const text = parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
      const outside = helpers(
        parts.flatMap((p) => [p.functionCall && (p.functionCall.name ?? 'function'), p.toolCall && 'tool', p.executableCode && 'code'].filter(Boolean)),
        !!(candidate?.groundingMetadata?.groundingChunks?.length || candidate?.groundingMetadata?.webSearchQueries?.length || candidate?.urlContextMetadata?.urlMetadata?.length),
      );
      if (/^(MAX_TOKENS|CONTINUATION)$/.test(candidate?.finishReason) && unfinished(text, outside)) throw cutShort();
      if (!text && !outside && (body.promptFeedback?.blockReason || (candidate && candidate.finishReason !== 'STOP'))) throw declined();
      const usage = body.usageMetadata ?? {};
      return { text, promptTokens: usage.promptTokenCount ?? 0, replyTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), outside, model: body.modelVersion };
    },
  },
};

/** `words`: the company does not let the model answer this one question. `shape`: something that was asked for beyond the prompt. */
type Trouble = { kind: 'busy' | 'words' | 'shape' } | { kind: 'final'; message: string };

/** What an error reply means for the match. `said` is the provider's own wording and never leaves this PC. */
export function diagnose(provider: HostedProvider, model: string, status: number, body: Json | null): { trouble: Trouble; said: string } {
  const { company } = HOSTED[provider];
  const error = body?.error;
  const said = String((typeof error === 'string' ? error : error?.message) ?? '').slice(0, 400);
  const code = String(error?.code ?? error?.details?.error_code ?? body?.code ?? '');
  const final = (message: string) => ({ trouble: { kind: 'final', message } as const, said });

  if (/CORS requests are not allowed/i.test(said)) return final(`This ${company} organization does not allow requests from a browser.`);
  // This is how xAI turns down a question, with the status of a key that is not allowed in. An account that is blocked for what it did is something else.
  if (status !== 401 && /\b(?:content|prompt|request|input) violat\w* (?:\w+ ){0,2}usage guideline|can['’]t help with that request/i.test(said)) return { trouble: { kind: 'words' }, said };
  if (code === 'insufficient_quota' || code === 'enforced_spend_limit_reached' || status === 402
    || (status < 429 && /credit|billing|usage limit|spend(ing)? limit/i.test(said))) return final(`The ${company} account has no credit left, or has reached its spending limit.`);
  if (status === 401 || (status < 404 && /api[ _-]?key/i.test(said))) return final(`${company} did not accept the API key.`);
  if (status === 403) return final(`The ${company} API key is not allowed to use ${model}.`);
  if (status === 404) return final(`${company} has no model called ${model} for this key.`);
  if (status === 408 || status === 409 || status === 429 || status >= 500) return { trouble: { kind: 'busy' }, said };
  if (code === 'invalid_prompt' || /flagged|usage polic|content (filter|polic)/i.test(said)) return { trouble: { kind: 'words' }, said };
  return { trouble: { kind: 'shape' }, said };
}

async function call(provider: HostedProvider, key: string, url: string, signal: AbortSignal, body?: Json): Promise<Response> {
  return fetch(url, {
    method: body ? 'POST' : 'GET', signal, credentials: 'omit', referrerPolicy: 'no-referrer',
    headers: { ...PROVIDERS[provider].headers(key), ...(body && { 'content-type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
}

/** Check a key by asking which models it can use. Costs nothing. */
export async function listModels(provider: HostedProvider, key: string): Promise<string[]> {
  const { company } = HOSTED[provider];
  if (!/^[\x21-\x7e]{8,400}$/.test(key)) throw new Unanswered('unavailable', 'That does not look like an API key.');
  let response: Response;
  try {
    response = await call(provider, key, PROVIDERS[provider].list, AbortSignal.timeout(20_000));
  } catch {
    throw new Unanswered('unavailable', `${company} could not be reached from this PC.`);
  }
  const body = await response.json().catch(() => null) as Json | null;
  if (!response.ok) {
    const { trouble, said } = diagnose(provider, 'that model', response.status, body);
    throw new Unanswered('unavailable', trouble.kind === 'final' ? trouble.message : `${company} is not answering properly right now.`, said);
  }
  const models = PROVIDERS[provider].models(body ?? {}).filter((id) => isPlayer(`${provider}/${id}`));
  if (!models.length) throw new Unanswered('unavailable', `This ${company} key works, but no chat models come with it.`);
  return [...new Set(models)];
}

/** What each model turned out not to accept, so that is only found out once. */
const refused = new Map<string, Refused>();
/** Every shape that a model has taken, with the lines of its form. If one of these is turned down later, it cannot be the shape. */
const taken = new Set<string>();

/** What to leave out next: what the company complains about, or else one after the other. */
function tooMuch(said: string, not: Refused, plenty: boolean): keyof Shape | undefined {
  const left = (['effort', 'form', 'room'] as const).filter((what) => !not[what] && (what !== 'room' || plenty));
  const named = /max\w*tokens/i.test(said) ? 'room' : /format|schema/i.test(said) && !/effort|reason|thinking/i.test(said) ? 'form' : 'effort';
  return left.find((what) => what === named) ?? left[0];
}

export async function askHosted(provider: HostedProvider, model: string, key: string, job: Chat, signal: AbortSignal): Promise<Answer> {
  const { company } = HOSTED[provider], wanted = job.effort ?? 'low', id = `${provider}/${model} ${wanted}`, plenty = wanted === 'medium', arrived = performance.now();
  const shapeOf = (not: Refused): Shape => ({ effort: not.effort ? null : wanted, form: !not.form, room: plenty && !not.room ? ROOM.plenty : ROOM.usual });
  const nameOf = (shape: Shape) => `${id} ${JSON.stringify([shape, formatOf(job)])}`;
  /** What is left out of this question. Only when the company takes it that way are the next ones asked like that as well. */
  let less: Refused = {}, named = true;
  let turnedAway = '', unreachable = 0, sent = arrived;
  try {
    for (let attempt = 0; ; attempt++) {
      // A model that has taken everything once needs nothing left out, whatever another question ran into.
      const not: Refused = { ...(!taken.has(nameOf(shapeOf({}))) && refused.get(id)), ...less }, shape = shapeOf(not), whole = nameOf(shape);
      const { url, body } = PROVIDERS[provider].ask(model, job, shape);
      sent = performance.now();
      let response: Response | null = null;
      try { response = await call(provider, key, url, signal, body); } catch (error) { if (signal.aborted) throw error; }
      const reply = (await response?.json().catch(() => { if (signal.aborted) throw signal.reason; }) ?? null) as Json | null;
      if (response && (reply || !response.ok)) {
        if (response.ok && reply) {
          taken.add(whole);
          if (named && Object.keys(less).length) refused.set(id, not);
          // Passed on word for word, prose and all: the server finds the move, and everybody can read the rest.
          // How much it was really asked to think belongs on record, and so does the name of the model that says it answered.
          const { model: answering, ...read } = PROVIDERS[provider].read(reply);
          return { ...read, ...(typeof answering === 'string' && { model: answering }), effort: shape.effort ?? 'none', ms: Math.round(performance.now() - sent) };
        }
        const { trouble, said } = diagnose(provider, model, response.status, reply);
        if (trouble.kind === 'final') throw new Unanswered('unavailable', trouble.message, said);
        if (trouble.kind === 'words') throw declined(said);
        if (trouble.kind === 'shape') {
          // Then it is about this one question, and leaving something out would take the thinking away from all the others after it. Somebody has to have a look.
          if (taken.has(whole)) throw new Unanswered('unavailable', `${company} turned down a question for ${model}.`, said);
          const what = tooMuch(said, not, plenty);
          if (!what) throw new Unanswered('unavailable', `${company} does not accept poker questions for ${model}.`, said);
          // A "Bad request" that says no more may pass. So it counts for this question only, and the next one is asked in full again.
          named &&= /max\w*tokens|format|schema|effort|reason|thinking/i.test(said);
          less = { ...less, [what]: true };
          continue;
        }
        turnedAway = said || `status ${response.status}`;
        sent = Infinity;
      // Nothing came back, or a reply that breaks off. Neither says anything about what the model accepts.
      } else if (++unreachable >= 4) throw new Unanswered('unavailable', `${company} could not be reached from the PC that runs the models.`);
      await pause(Math.min(8000, 600 * 2 ** Math.min(attempt, 4)) * (0.7 + Math.random() * 0.6), signal);
    }
  } catch (error) {
    // Being kept waiting at the door is not the model thinking slowly. After one short wait it is, or a slow model would get a second try that others do not get.
    if (isTimeout(signal.reason) && turnedAway && Math.min(sent, performance.now()) - arrived > job.timeoutMs / 10) throw new Unanswered('unavailable', `${company} is turning requests away right now.`, turnedAway);
    throw error;
  }
}
