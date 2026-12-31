import { GESTURES, type EngineJob } from '../../../shared/protocol.ts';
import { HOSTED, isPlayer, type HostedProvider } from '../../../shared/players.ts';
import { helpers, isTimeout, pause, Unanswered, type Answer } from './answer.ts';

type Chat = Extract<EngineJob, { kind: 'chat' }>;
type Json = Record<string, any>;
type Reading = Omit<Answer, 'ms'>;

/**
 * What a request asks for beyond the prompt. Models differ in what they accept, so a refused request is
 * tried again with less: first with little thinking and a fixed reply format, then only the format, then neither.
 */
type Shape = 0 | 1 | 2;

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
};
function formatOf(job: Chat): object {
  const { properties = {} } = job.schema as { properties?: Record<string, { type?: string; description?: string }> };
  // The server may ask for a line of text that this page has never heard of. It goes out the way it came.
  const known = Object.entries(properties).flatMap(([name, { type, description }]) => (name in FIELDS ? [[name, FIELDS[name]]] : type === 'string' ? [[name, { type, ...(description && { description }) }]] : []) as [string, object][]);
  const asked = Object.fromEntries(known.length ? known : ['action', 'gesture'].map((name) => [name, FIELDS[name]]));
  return { type: 'object', properties: asked, required: Object.keys(asked), additionalProperties: false };
}

/** Room for the thinking that counts towards the reply. A move itself takes about twenty tokens. */
const ROOM = 8192;

const cutShort = () => new Unanswered('model_error', 'The model ran out of room before it answered');
const declined = () => new Unanswered('model_error', 'The model declined to answer');
const newest = (list: Json[]) => [...list].sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map((m) => String(m.id));

const PROVIDERS: Record<HostedProvider, Provider> = {
  anthropic: {
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' }),
    list: 'https://api.anthropic.com/v1/models?limit=1000',
    models: (body) => (body.data ?? []).map((m: Json) => m.id),
    ask: (model, job, shape) => ({
      url: 'https://api.anthropic.com/v1/messages',
      body: {
        model, max_tokens: shape === 2 ? 4096 : ROOM, system: job.system, messages: [{ role: 'user', content: job.user }],
        ...(shape < 2 && { output_config: { format: { type: 'json_schema', schema: formatOf(job) }, ...(shape === 0 && { effort: 'low' }) } }),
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
      if (!text && !outside && body.stop_reason === 'max_tokens') throw cutShort();
      return { text, promptTokens: body.usage?.input_tokens ?? 0, replyTokens: body.usage?.output_tokens ?? 0, outside };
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
        model, instructions: job.system, input: job.user, max_output_tokens: ROOM, store: false,
        ...(shape < 2 && { text: { format: { type: 'json_schema', name: 'move', schema: formatOf(job), strict: true } } }),
        ...(shape === 0 && { reasoning: { effort: 'low' } }),
      },
    }),
    read(body) {
      const items: Json[] = body.output ?? [];
      const parts: Json[] = items.flatMap((o) => (o.type === 'message' ? o.content ?? [] : []));
      const text = parts.filter((c) => c.type === 'output_text').map((c) => c.text).join('');
      const outside = helpers(items.filter((o) => /_call|mcp/.test(o.type)).map((o) => o.type), parts.some((c) => c.annotations?.length));
      if (!text && !outside && parts.some((c) => c.type === 'refusal')) throw declined();
      if (!text && !outside && body.status === 'incomplete') throw cutShort();
      return { text, promptTokens: body.usage?.input_tokens ?? 0, replyTokens: body.usage?.output_tokens ?? 0, outside };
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
        model, messages: [{ role: 'system', content: job.system }, { role: 'user', content: job.user }], max_completion_tokens: ROOM, stream: false,
        ...(shape < 2 && { response_format: { type: 'json_schema', json_schema: { name: 'move', schema: formatOf(job), strict: true } } }),
        ...(shape === 0 && { reasoning_effort: 'low' }),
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
      if (!text && !outside && choice.finish_reason === 'length') throw cutShort();
      return { text, promptTokens: body.usage?.prompt_tokens ?? 0, replyTokens: body.usage?.completion_tokens ?? 0, outside };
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
          maxOutputTokens: ROOM,
          ...(shape < 2 && { responseMimeType: 'application/json', responseJsonSchema: formatOf(job) }),
          ...(shape === 0 && { thinkingConfig: { thinkingLevel: 'low' } }),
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
      if (!text && !outside && candidate?.finishReason === 'MAX_TOKENS') throw cutShort();
      if (!text && !outside && (body.promptFeedback?.blockReason || (candidate && candidate.finishReason !== 'STOP'))) throw declined();
      const usage = body.usageMetadata ?? {};
      return { text, promptTokens: usage.promptTokenCount ?? 0, replyTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), outside };
    },
  },
};

type Trouble = { kind: 'busy' | 'shape' } | { kind: 'final'; message: string };

/** What an error reply means for the match. `said` is the provider's own wording and never leaves this PC. */
export function diagnose(provider: HostedProvider, model: string, status: number, body: Json | null): { trouble: Trouble; said: string } {
  const { company } = HOSTED[provider];
  const error = body?.error;
  const said = String((typeof error === 'string' ? error : error?.message) ?? '').slice(0, 400);
  const code = String(error?.code ?? error?.details?.error_code ?? body?.code ?? '');
  const final = (message: string) => ({ trouble: { kind: 'final', message } as const, said });

  if (/CORS requests are not allowed/i.test(said)) return final(`This ${company} organization does not allow requests from a browser.`);
  if (code === 'insufficient_quota' || code === 'enforced_spend_limit_reached' || status === 402
    || (status < 429 && /credit|billing|usage limit|spend(ing)? limit/i.test(said))) return final(`The ${company} account has no credit left, or has reached its spending limit.`);
  if (status === 401 || (status < 404 && /api[ _-]?key/i.test(said))) return final(`${company} did not accept the API key.`);
  if (status === 403) return final(`The ${company} API key is not allowed to use ${model}.`);
  if (status === 404) return final(`${company} has no model called ${model} for this key.`);
  if (status === 408 || status === 409 || status === 429 || status >= 500) return { trouble: { kind: 'busy' }, said };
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

/** What each model turned out to accept, so that is only found out once. */
const shapes = new Map<string, Shape>();

export async function askHosted(provider: HostedProvider, model: string, key: string, job: Chat, signal: AbortSignal): Promise<Answer> {
  const { company } = HOSTED[provider];
  const id = `${provider}/${model}`;
  let turnedAway = '', unreachable = 0;
  try {
    for (let attempt = 0; ; attempt++) {
      const shape = shapes.get(id) ?? 0;
      const { url, body } = PROVIDERS[provider].ask(model, job, shape);
      const sent = performance.now();
      let response: Response | null = null;
      try { response = await call(provider, key, url, signal, body); } catch (error) { if (signal.aborted) throw error; }
      if (response) {
        const reply = await response.json().catch(() => null) as Json | null;
        if (response.ok && reply) {
          // Passed on word for word, prose and all: the server finds the move, and everybody can read the rest.
          return { ...PROVIDERS[provider].read(reply), ms: Math.round(performance.now() - sent) };
        }
        const { trouble, said } = diagnose(provider, model, response.status, reply);
        if (trouble.kind === 'final') throw new Unanswered('unavailable', trouble.message, said);
        if (trouble.kind === 'shape') {
          if (shape === 2) throw new Unanswered('unavailable', `${company} does not accept poker questions for ${model}.`, said);
          shapes.set(id, /format|schema|output_config/i.test(said) && !/effort|reason|thinking/i.test(said) ? 2 : (shape + 1) as Shape);
          continue;
        }
        turnedAway = said || `status ${response.status}`;
      } else if (++unreachable >= 4) throw new Unanswered('unavailable', `${company} could not be reached from the PC that runs the models.`);
      await pause(Math.min(8000, 600 * 2 ** Math.min(attempt, 4)) * (0.7 + Math.random() * 0.6), signal);
    }
  } catch (error) {
    // Being kept waiting at the door is not the model thinking slowly.
    if (isTimeout(signal.reason) && turnedAway) throw new Unanswered('unavailable', `${company} is turning requests away right now.`, turnedAway);
    throw error;
  }
}
