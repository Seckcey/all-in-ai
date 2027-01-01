import { GESTURES, type Effort, type EngineJob } from '../../../shared/protocol.ts';
import { HOSTED, isPlayer, THEN, type HostedProvider } from '../../../shared/players.ts';
import { objectIn } from '../../../shared/reply.ts';
import { helpers, isTimeout, pause, Unanswered, type Answer } from './answer.ts';

type Chat = Extract<EngineJob, { kind: 'chat' }>;
type Json = Record<string, any>;
type Reading = Omit<Answer, 'ms' | 'effort'>;

/**
 * What a request asks for beyond the prompt: how much thinking, a fixed form for the reply, and how many tokens it may take, thinking
 * included. Models differ in what they accept, so a refused request is tried again without the one that was turned down.
 * `pieces` has the answer sent bit by bit while it is being written. It is the same answer, but a line on which nothing happens for minutes is easily cut somewhere on the way.
 */
interface Shape { effort: Effort | null; form: boolean; room: number; pieces: boolean }
/** What has been turned down, and in what words. */
type Refused = Partial<Record<keyof Shape, string>>;

interface Provider {
  headers(key: string): Record<string, string>;
  /** Where the models this key can use are listed, and how to read that list. */
  list: string;
  models(body: Json): string[];
  ask(model: string, job: Chat, shape: Shape): { url: string; body: Json };
  read(body: Json): Reading;
  /**
   * Puts the pieces of an answer together as if it had come as a whole, so that `read` finds everything in its place. Null if the end is missing.
   * `cut`: the line dropped. Google has a word for the end that can also stand on a piece in the middle, and then only a whole answer is one.
   */
  join(events: Json[], cut: boolean): Json | null;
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

/** Every piece of an answer has the name of the model on it. It should be the same one all the way, and if it is not, whoever checks the match has to see that. */
const names = (all: unknown[]): string | undefined => [...new Set(all.filter((name) => typeof name === 'string' && name))].join(THEN) || undefined;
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
        model, max_tokens: shape.effort || shape.form ? shape.room : 4096, system: job.system, messages: [{ role: 'user', content: job.user }], ...(shape.pieces && { stream: true }),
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
    join(events) {
      const blocks: Json[] = [];
      let whole: Json = {};
      for (const { type, message, index, content_block: block, delta, usage } of events) {
        if (type === 'message_start') whole = { ...message };
        else if (type === 'content_block_start') blocks[index] = { ...block };
        else if (type === 'content_block_delta' && delta.type === 'text_delta') blocks[index].text = (blocks[index].text ?? '') + delta.text;
        else if (type === 'content_block_delta' && delta.type === 'citations_delta') blocks[index].citations = [...(blocks[index].citations ?? []), delta.citation];
        // These counts are of everything up to here, and not of what is new.
        else if (type === 'message_delta') whole = { ...whole, ...delta, usage: { ...whole.usage, ...usage } };
      }
      return events.some((e) => e.type === 'message_stop') ? { ...whole, content: blocks.filter(Boolean) } : null;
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
        model, instructions: job.system, input: job.user, max_output_tokens: shape.room, store: false, ...(shape.pieces && { stream: true }),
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
    join(events) {
      // The last one has the whole answer in it, and nothing more is needed unless it was left empty there.
      const end = events.find((e) => e.type === 'response.completed' || e.type === 'response.incomplete'), whole = end && (end.response ?? end);
      return whole ? { ...whole, model: names([...events.map((e) => e.response?.model), whole.model]), output: whole.output?.length ? whole.output : events.filter((e) => e.type === 'response.output_item.done').map((e) => e.item) } : null;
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
        model, messages: [{ role: 'system', content: job.system }, { role: 'user', content: job.user }], max_completion_tokens: shape.room, stream: shape.pieces, ...(shape.pieces && { stream_options: { include_usage: true } }),
        ...(shape.form && { response_format: { type: 'json_schema', json_schema: { name: 'move', schema: formatOf(job), strict: true } } }),
        ...(shape.effort && { reasoning_effort: shape.effort }),
      },
    }),
    read(body) {
      const choice = body.choices?.[0] ?? {};
      const text = choice.message?.content ?? '';
      const used = Object.entries({ ...body.server_side_tool_usage, ...body.usage?.server_side_tool_usage, ...body.usage?.server_side_tool_usage_details }).filter(([, n]) => Number(n) > 0).map(([what]) => what);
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
    join(events) {
      const calls: Json[] = [], message: Json = { content: '', tool_calls: calls };
      let whole: Json = {}, end: string | null = null;
      for (const { choices, done: _, ...about } of events) {
        whole = { ...whole, ...Object.fromEntries(Object.entries(about).filter(([, value]) => value != null)) };
        const { delta = {}, finish_reason: reason } = choices?.[0] ?? {};
        message.content += delta.content ?? '';
        if (delta.refusal) message.refusal = (message.refusal ?? '') + delta.refusal;
        // Only the first piece of a call has its name.
        for (const c of delta.tool_calls ?? []) calls[c.index ?? calls.length] ??= c;
        end = reason ?? end;
      }
      whole.model = names(events.map((e) => e.model));
      message.tool_calls = calls.filter(Boolean);
      // This word can stand on a piece in the middle, too. Then only the very last message says that it is over.
      if (end === 'end_turn' && !events.some((e) => e.done) && !objectIn(message.content.trim())) return null;
      return end ? { ...whole, choices: [{ message, finish_reason: end }] } : null;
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
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${shape.pieces ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
      body: {
        systemInstruction: { parts: [{ text: job.system }] },
        contents: [{ role: 'user', parts: [{ text: job.user }] }],
        generationConfig: {
          maxOutputTokens: shape.room,
          ...(shape.form && { responseMimeType: 'application/json', responseJsonSchema: formatOf(job) }),
          // It says nothing at all while it thinks, unless it is asked to sum up now and then what it is thinking about. Nobody reads that, but it keeps the line alive.
          ...(shape.effort && { thinkingConfig: { thinkingLevel: shape.effort, ...(shape.pieces && { includeThoughts: true }) } }),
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
      const stopped = body.promptFeedback?.blockReason || (candidate && candidate.finishReason !== 'STOP');
      // In pieces, what came before a filter stepped in is still there. Half an answer is none.
      if (stopped && (candidate?.finishReason ? unfinished(text, outside) : !text && !outside)) throw declined();
      const usage = body.usageMetadata ?? {};
      return { text, promptTokens: usage.promptTokenCount ?? 0, replyTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), outside, model: body.modelVersion };
    },
    join(events, cut) {
      const last = (of: (e: Json) => unknown) => events.map(of).findLast((found) => found != null), all = (of: (e: Json) => unknown[] | undefined) => events.flatMap((e) => of(e) ?? []);
      const reason = last((e) => e.candidates?.[0]?.finishReason), promptFeedback = last((e) => e.promptFeedback) as Json | undefined;
      if (!reason && !promptFeedback?.blockReason) return null;
      const from = (e: Json): Json => e.candidates?.[0] ?? {}, parts = all((e) => from(e).content?.parts) as Json[];
      if (cut && reason === 'STOP' && !objectIn(parts.filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim())) return null;
      return {
        promptFeedback, modelVersion: names(events.map((e) => e.modelVersion)), usageMetadata: Object.assign({}, ...events.map((e) => e.usageMetadata)),
        ...(reason && { candidates: [{
          finishReason: reason, content: { parts },
          groundingMetadata: { groundingChunks: all((e) => from(e).groundingMetadata?.groundingChunks), webSearchQueries: all((e) => from(e).groundingMetadata?.webSearchQueries) },
          urlContextMetadata: { urlMetadata: all((e) => from(e).urlContextMetadata?.urlMetadata) },
        }] }),
      };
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

/** The messages in a stream of them. A sign that somebody is still there is passed over. An error may come just like that, without the form of a message. */
async function* messages(stream: ReadableStream<Uint8Array>): AsyncGenerator<Json> {
  const reader = stream.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader();
  let rest = '', data: string[] = [], bare = '';
  try {
    for (let over = false; !over;) {
      const { value, done } = await reader.read();
      const lines = (rest + (done ? '\n\n' : value)).split('\n');
      rest = lines.pop()!;
      for (const line of lines.map((l) => l.replace(/\r$/, ''))) {
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        else if (!/^(?::|event:|id:|retry:)/.test(line)) bare += `${line}\n`;
        if (line || !data.length) continue;
        const text = data.join('\n');
        data = [];
        yield text === '[DONE]' ? { done: true } : JSON.parse(text) as Json;
        if (text === '[DONE]') return;
      }
      over = done;
    }
    const odd = bare.trim() ? JSON.parse(bare) as Json : null, said = Array.isArray(odd) ? odd[0] : odd;
    if (said?.error) yield said;
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** An error in the middle of an answer comes without a number, only with a word for what it is. Most often the company is at fault, and it is worth another try. */
function statusOf(error: Json): number {
  if (Number(error.code) >= 400 && Number(error.code) < 600) return Number(error.code);
  const word = `${error.type ?? ''} ${error.code ?? ''} ${error.status ?? ''}`;
  const [, status] = ([[/authentication/, 401], [/billing/, 402], [/permission/i, 403], [/not_found/i, 404], [/rate_limit|quota|exhausted/i, 429], [/invalid_prompt|invalid_request|_policy/, 400]] as const).find(([what]) => what.test(word)) ?? [null, 500];
  return status;
}

/** What came back, whether whole or in pieces. `begun`: the company had accepted the question before something went wrong. */
interface Reply { status: number; body: Json | null; begun: boolean }
async function receive(provider: HostedProvider, response: Response, signal: AbortSignal): Promise<Reply> {
  const { status, ok: begun } = response;
  if (!begun || !response.body || !/event-stream/.test(response.headers.get('content-type') ?? '')) {
    return { status, begun, body: await response.json().catch(() => { if (signal.aborted) throw signal.reason; return null; }) as Json | null };
  }
  const events: Json[] = [];
  let cut: unknown = null;
  try {
    for await (const e of messages(response.body)) {
      const error = e.error ?? (e.type === 'error' ? e : e.type === 'response.failed' ? e.response?.error ?? {} : null);
      if (error) return { status: statusOf(error), begun, body: { ...e, error } };
      events.push(e);
      // Nothing comes after these, and not everybody hangs up.
      if (/^(?:message_stop|response\.(?:completed|incomplete))$/.test(e.type)) break;
    }
  } catch (error) { cut = error; }
  const body = PROVIDERS[provider].join(events, cut !== null);
  // If the line drops after the last word, nothing is missing.
  if (!body && cut && signal.aborted) throw signal.reason;
  return { status, begun, body };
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

/** As long as anybody waits at the door of a busy company before a person has a look. An answer that got lost after more than that is asked for only once more, because the thinking is probably paid for every time. */
const PATIENCE_MS = 240_000;

/** What to leave out next: what the company complains about, or else one after the other. Pieces are never guessed at, because the answer stays the same without them. */
function tooMuch(said: string, not: Refused, plenty: boolean): keyof Shape | undefined {
  const left = (['effort', 'form', 'room'] as const).filter((what) => !not[what] && (what !== 'room' || plenty));
  const named = /max\w*tokens/i.test(said) ? 'room' : /format|schema/i.test(said) && !/effort|reason|thinking/i.test(said) ? 'form' : 'effort';
  return left.find((what) => what === named) ?? left[0];
}

export async function askHosted(provider: HostedProvider, model: string, key: string, job: Chat, signal: AbortSignal): Promise<Answer> {
  const { company } = HOSTED[provider], wanted = job.effort ?? 'low', id = `${provider}/${model} ${wanted}`, plenty = wanted === 'medium', arrived = performance.now();
  const shapeOf = (not: Refused): Shape => ({ effort: not.effort ? null : wanted, form: !not.form, room: plenty && !not.room ? ROOM.plenty : ROOM.usual, pieces: plenty && !not.pieces });
  const nameOf = (shape: Shape) => `${id} ${JSON.stringify([shape, formatOf(job)])}`;
  /** What is left out of this question. Only when the company takes it that way are the next ones asked like that as well. */
  let less: Refused = {}, named = true;
  /** What went wrong the last time that was not the model's doing. */
  let trouble: { message: string; aside: string } | null = null, lost = 0, sent = arrived, door = arrived;
  /** Some thinking was done for nothing. That stays true, whatever goes wrong after it. */
  let paid = false;
  const givingUp = () => new Unanswered('unavailable', trouble!.message, trouble!.aside, paid);
  try {
    for (let attempt = 0; ; attempt++) {
      // A model that has taken everything once needs nothing left out, whatever another question ran into.
      const not: Refused = { ...(!taken.has(nameOf(shapeOf({}))) && refused.get(id)), ...less }, shape = shapeOf(not), whole = nameOf(shape);
      const { url, body } = PROVIDERS[provider].ask(model, job, shape);
      sent = performance.now();
      let reply: Reply | null = null;
      try { reply = await receive(provider, await call(provider, key, url, signal, body), signal); } catch (error) { if (signal.aborted) throw error; }
      const now = performance.now(), took = now - sent, long = took > PATIENCE_MS;
      if (reply && reply.status < 400 && reply.body) {
        taken.add(whole);
        if (named && Object.keys(less).length) refused.set(id, not);
        // Passed on word for word, prose and all: the server finds the move, and everybody can read the rest.
        // How much it was really asked to think belongs on record, and so does the name of the model that says it answered.
        const { model: answering, ...read } = PROVIDERS[provider].read(reply.body);
        return { ...read, ...(typeof answering === 'string' && { model: answering }), effort: shape.effort ?? 'none', ms: Math.round(took) };
      }
      // Nobody is thinking any more, until the question goes out once again.
      sent = Infinity;
      paid ||= long;
      if (reply && reply.status >= 400) {
        const { trouble: what, said } = diagnose(provider, model, reply.status, reply.body);
        // Some accounts only get whole answers. That changes nothing about the question.
        if (shape.pieces && !reply.begun && reply.status < 429 && reply.status !== 401 && /\bstream|include_?thoughts/i.test(said)) { less = { ...less, pieces: said }; continue; }
        if (what.kind === 'final') throw new Unanswered('unavailable', what.message, said, paid);
        if (what.kind === 'words') throw declined(said);
        if (what.kind === 'shape' && !reply.begun) {
          // Then it is about this one question, and leaving something out would take the thinking away from all the others after it. Somebody has to have a look.
          if (taken.has(whole)) throw new Unanswered('unavailable', `${company} turned down a question for ${model}.`, said, paid);
          const next = tooMuch(said, not, plenty);
          if (!next) throw new Unanswered('unavailable', `${company} does not accept poker questions for ${model}.`, said, paid);
          // A "Bad request" that says no more may pass. So it counts for this question only, and the next one is asked in full again.
          named &&= /max\w*tokens|format|schema|effort|reason|thinking/i.test(said);
          less = { ...less, [next]: said || 'Bad request' };
          continue;
        }
        trouble = { message: `${company} is turning requests away right now.`, aside: said || `status ${reply.status}` };
        // Only the time at the door counts, and not the time that it spent thinking before.
        if (reply.begun) { door = now; lost += long ? 2 : 1; }
        if (lost >= 4 || now - door > PATIENCE_MS) throw givingUp();
      } else {
        // Nothing came back, or a reply that breaks off. Neither says anything about what the model accepts.
        if (plenty && !shape.pieces && long) throw new Unanswered('unavailable', `${company} sends this account only whole answers, and the line did not hold long enough for this one.`, not.pieces, true);
        // Did it get through to the company at all? Then it had begun to think.
        const begun = !!reply || took > 10_000;
        paid ||= begun;
        trouble = { message: begun ? `The line to ${company} dropped before the answer was there.` : `${company} could not be reached from the PC that runs the models.`, aside: '' };
        door = now;
        if ((lost += long ? 2 : 1) >= 4) throw givingUp();
      }
      await pause(Math.min(8000, 600 * 2 ** Math.min(attempt, 4)) * (0.7 + Math.random() * 0.6), signal);
    }
  } catch (error) {
    // Being kept waiting at the door is not the model thinking slowly, and neither is a line that drops. After one short wait it is, or a slow model would get a second try that others do not get.
    const now = performance.now();
    if (isTimeout(signal.reason) && trouble && Math.min(sent, now) - arrived > job.timeoutMs / 10) { paid ||= now - sent > 10_000; throw givingUp(); }
    throw error;
  }
}
