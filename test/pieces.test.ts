import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { EngineJob } from '../shared/protocol.ts';
import { HOSTED, HOSTED_PROVIDERS, type HostedProvider } from '../shared/players.ts';
import { Unanswered, type Answer } from '../web/src/engine/answer.ts';
import { askHosted } from '../web/src/engine/hosted.ts';

/** Long answers come in pieces. Whatever a company sends that way has to end up as the very same answer as if it had come as a whole. */
const KEY = 'made-up-key-for-tests';
const ANSWER = '{"why":"It bets “that” with nothing, 5♠ or not.","action":"call_18","sure":70}';
const question = {
  id: 'j1', kind: 'chat', model: '', system: 'You play poker.', user: 'Your move.', temperature: 0, timeoutMs: 20_000, effort: 'medium',
  schema: { properties: { why: { type: 'string' }, action: { type: 'string' }, sure: { type: 'integer' } } },
} as unknown as Extract<EngineJob, { kind: 'chat' }>;
const never = () => new AbortController().signal;
type Json = Record<string, any>;

const real = { fetch: globalThis.fetch, now: performance.now, wait: globalThis.setTimeout };
/** The waits before another try are as long as ever in the app. Here they pass twenty times as fast. */
beforeEach(() => { globalThis.setTimeout = ((run: () => void, ms = 0) => real.wait(run, ms / 20)) as typeof setTimeout; });
afterEach(() => { globalThis.fetch = real.fetch; performance.now = real.now; globalThis.setTimeout = real.wait; });

/** What a company sends bit by bit, in the order and the form that it says it does. `text` comes in several parts. */
const inPieces: Record<HostedProvider, (whole: Json) => Json[]> = {
  anthropic: ({ content = [], stop_reason, usage, ...about }) => [
    { type: 'message_start', message: { ...about, type: 'message', role: 'assistant', content: [], stop_reason: null, ...(usage && { usage: { ...usage, output_tokens: 1 } }) } },
    ...content.flatMap((block: Json, index: number): Json[] => [
      { type: 'content_block_start', index, content_block: block.type === 'text' ? { type: 'text', text: '' } : { ...block, input: {} } },
      { type: 'ping' },
      ...(block.type === 'thinking' ? [{ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: '' } }, { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: 'abc' } }] : []),
      ...(block.type === 'server_tool_use' ? [{ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: '{"query":"text"}' } }] : []),
      ...(block.citations ?? []).map((citation: Json) => ({ type: 'content_block_delta', index, delta: { type: 'citations_delta', citation } })),
      ...parts(block.text).map((text) => ({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } })),
      { type: 'content_block_stop', index },
    ]),
    { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: usage?.output_tokens, ...(usage?.server_tool_use && { server_tool_use: usage.server_tool_use }) } },
    { type: 'message_stop' },
  ],
  openai: (whole) => [
    { type: 'response.created', response: { ...whole, status: 'in_progress', output: [], usage: null, error: null } },
    ...(whole.output ?? []).flatMap((item: Json, output_index: number): Json[] => [
      { type: 'response.output_item.added', output_index, item: { ...item, content: [] } },
      ...(item.content ?? []).flatMap((c: Json) => parts(c.text).map((delta) => ({ type: 'response.output_text.delta', output_index, delta }))),
      { type: 'response.output_item.done', output_index, item },
    ]),
    { type: `response.${whole.status}`, response: whole },
  ],
  xai: ({ choices: [{ message, finish_reason }], usage, citations, ...about }) => [
    { ...about, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }], usage: null },
    { ...about, choices: [{ index: 0, delta: { reasoning_content: 'Hmm. {"action":"fold"}' } }] },
    ...parts(message.content).map((content) => ({ ...about, choices: [{ index: 0, delta: { content }, finish_reason: null }] })),
    ...(message.refusal ? [{ ...about, choices: [{ index: 0, delta: { refusal: message.refusal } }] }] : []),
    ...(message.tool_calls ?? []).flatMap((c: Json, index: number) => [
      { ...about, choices: [{ index: 0, delta: { tool_calls: [{ index, id: 'c1', type: 'function', function: { name: c.function.name, arguments: '' } }] } }] },
      { ...about, choices: [{ index: 0, delta: { tool_calls: [{ index, function: { arguments: '{}' } }] } }] },
    ]),
    { ...about, choices: [{ index: 0, delta: {}, finish_reason }], usage: null },
    { ...about, choices: [], usage, ...(citations && { citations }) },
  ],
  google: ({ candidates, usageMetadata: usage = {}, ...about }) => (!candidates ? [about] : [
    { ...about, candidates: [{ content: { parts: [{ text: '' }], role: 'model' } }], usageMetadata: { promptTokenCount: usage.promptTokenCount, thoughtsTokenCount: usage.thoughtsTokenCount } },
    ...(candidates[0].content?.parts ?? []).flatMap((p: Json) => (p.text ? parts(p.text).map((text) => ({ ...p, text })) : [p])).map((p: Json) => ({ ...about, candidates: [{ content: { parts: [p], role: 'model' } }], usageMetadata: { ...usage, ...('candidatesTokenCount' in usage && { candidatesTokenCount: 1 }) } })),
    { ...about, candidates: [{ ...candidates[0], content: { parts: [{ text: '' }], role: 'model' } }], usageMetadata: usage },
  ]),
};
const parts = (text = ''): string[] => text.match(/[^]{1,7}/gu) ?? [];

type Way = { eol?: string; /** Bytes in every packet. */ size?: number; then?: 'drop' | 'silence' | 'end' };
type Turn = { status?: number; whole?: unknown; stream?: Json[]; raw?: string } & Way | 'offline' | 'silence';
interface Sent { url: string; body: any }

/** Answers each request in turn; the last answer repeats. */
function pretend(...turns: Turn[]): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const signal = init.signal!;
    signal.throwIfAborted();
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const turn = turns[Math.min(sent.length, turns.length) - 1];
    if (turn === 'offline') throw new TypeError('Failed to fetch');
    if (turn === 'silence') return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    if ('whole' in turn) return new Response(JSON.stringify(turn.whole), { status: turn.status ?? 200, headers: { 'content-type': 'application/json' } });
    const { eol = '\n', size = 64, then = 'end' } = turn, bytes = new TextEncoder().encode(turn.raw ?? turn.stream!.map((e) => `event: ${e.type}${eol}data: ${JSON.stringify(e)}${eol}${eol}`).join(`: still here${eol}${eol}`) + (then === 'end' ? `data: [DONE]${eol}${eol}` : ''));
    let at = 0;
    return new Response(new ReadableStream({
      start(c) { signal.addEventListener('abort', () => { try { c.error(signal.reason); } catch { /* It is over already. */ } }); },
      pull(c) {
        if (at < bytes.length) c.enqueue(bytes.slice(at, at += size));
        else if (then === 'end') c.close();
        else if (then === 'drop') c.error(new TypeError('network error'));
        else return new Promise<void>(() => {});
      },
    }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  }) as typeof fetch;
  return sent;
}

const text = (t: string): Record<HostedProvider, Json> => ({
  anthropic: { model: 'm-1', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: t }], stop_reason: 'end_turn', usage: { input_tokens: 300, output_tokens: 25 } },
  openai: { model: 'm-1', status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: t }] }], usage: { input_tokens: 300, output_tokens: 25 } },
  xai: { model: 'm-1', choices: [{ message: { content: t }, finish_reason: 'stop' }], usage: { prompt_tokens: 300, completion_tokens: 5, total_tokens: 325 } },
  google: { modelVersion: 'm-1', candidates: [{ content: { parts: [{ text: 'Hmm', thought: true }, { text: t }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 20, thoughtsTokenCount: 5 } },
});
/** Everything else that a company may send: no answer, half of one, and every sign of somebody else's help. */
const OTHERS: Record<HostedProvider, Json[]> = {
  anthropic: [
    { content: [], stop_reason: 'refusal' }, { content: [{ type: 'text', text: '{"why":"It b' }], stop_reason: 'max_tokens' }, { content: [{ type: 'text', text: ANSWER }], stop_reason: 'max_tokens' },
    { content: [{ type: 'text', text: 'Well' }], stop_reason: 'schema_enforcement_failed' }, { content: [{ type: 'server_tool_use', name: 'web_search' }, { type: 'text', text: ANSWER }], stop_reason: 'end_turn' },
    { content: [{ type: 'text', text: ANSWER, citations: [{ url: 'https://example.com' }] }], stop_reason: 'end_turn' }, { content: [{ type: 'text', text: ANSWER }], stop_reason: 'end_turn', usage: { input_tokens: 9, output_tokens: 8, server_tool_use: { web_search_requests: 2 } } },
  ],
  openai: [
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'No.' }] }] }, { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'reasoning' }] },
    { status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [] }, { status: 'completed', output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: ANSWER }] }] },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: ANSWER, annotations: [{ type: 'url_citation' }] }] }] },
  ],
  xai: [
    { choices: [{ message: { content: '', refusal: 'I would rather not.' }, finish_reason: 'stop' }] }, { choices: [{ message: { content: '{"why":"It b' }, finish_reason: 'length' }] },
    { choices: [{ message: { content: ANSWER, tool_calls: [{ function: { name: 'browse' } }] }, finish_reason: 'stop' }] }, { choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }], citations: ['https://example.com'] },
    { choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }], usage: { num_sources_used: 3 } }, { choices: [{ message: { content: ANSWER }, finish_reason: 'stop' }], usage: { server_side_tool_usage_details: { web_search_calls: 1, mcp_calls: 0 } } },
  ],
  google: [
    { promptFeedback: { blockReason: 'OTHER' } }, { candidates: [{ finishReason: 'SAFETY' }] }, ...['SAFETY', 'RECITATION'].map((finishReason) => ({ candidates: [{ content: { parts: [{ text: '{"why":"It b' }] }, finishReason }] })), { candidates: [{ content: { parts: [{ text: '{"why":"It b' }] }, finishReason: 'MAX_TOKENS' }] },
    { candidates: [{ content: { parts: [{ functionCall: { name: 'look_up' } }, { text: ANSWER }] }, finishReason: 'STOP' }] }, { candidates: [{ content: { parts: [{ executableCode: { code: '1+1' } }, { text: ANSWER }] }, finishReason: 'STOP' }] },
    { candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP', groundingMetadata: { groundingChunks: [{ web: {} }] } }] }, { candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP', groundingMetadata: { webSearchQueries: ['x'] } }] },
    { candidates: [{ content: { parts: [{ text: ANSWER }] }, finishReason: 'STOP', urlContextMetadata: { urlMetadata: [{}] } }] },
  ],
};

/** What is left of an answer when the clock is taken out, or what it failed with. */
const outcome = async (run: Promise<Answer>): Promise<unknown> => {
  try { const { ms: _, ...rest } = await run; return rest; } catch (error) { assert.ok(error instanceof Unanswered, String(error)); return [error.failure, error.message, error.aside]; }
};
const failure = async (run: Promise<unknown>): Promise<Unanswered> => {
  try { await run; } catch (error) { assert.ok(error instanceof Unanswered, String(error)); return error; }
  throw new Error('It should have failed');
};
const asksForPieces: Record<HostedProvider, (sent: Sent) => boolean> = {
  anthropic: (s) => s.body.stream === true, openai: (s) => s.body.stream === true, xai: (s) => s.body.stream === true && s.body.stream_options.include_usage === true, google: (s) => s.url.endsWith(':streamGenerateContent?alt=sse'),
};
const wantsWhole: Record<HostedProvider, (sent: Sent) => boolean> = {
  anthropic: (s) => !('stream' in s.body), openai: (s) => !('stream' in s.body), xai: (s) => s.body.stream === false && !('stream_options' in s.body), google: (s) => s.url.endsWith(':generateContent'),
};
let fresh = 0;
const name = () => `model-${fresh++}`;

describe('an answer that comes in pieces', () => {
  for (const provider of HOSTED_PROVIDERS) {
    const { company } = HOSTED[provider], whole = text(ANSWER)[provider], stream = inPieces[provider](whole);

    it(`${provider}: is the same as a whole one, however it is cut up`, async () => {
      for (const [i, body] of [whole, ...OTHERS[provider]].entries()) {
        pretend({ whole: body });
        const expected = await outcome(askHosted(provider, name(), KEY, question, never()));
        if (!i) assert.deepEqual(expected, { text: ANSWER, promptTokens: 300, replyTokens: 25, outside: '', model: 'm-1', effort: 'medium' });
        for (const way of [{}, { size: 1 }, { size: 5, eol: '\r\n' }, { size: 1e6 }] as Way[]) {
          const sent = pretend({ stream: inPieces[provider](body), ...way });
          assert.deepEqual(await outcome(askHosted(provider, name(), KEY, question, never())), expected, `${i} ${JSON.stringify(way)}`);
          assert.ok(sent.length === 1 && asksForPieces[provider](sent[0]), `${i}`);
        }
      }
    });

    if (provider === 'google' || provider === 'xai') it(`${provider}: has every name on it that was on one of its pieces`, async () => {
      const key = provider === 'google' ? 'modelVersion' : 'model', renamed = (names: string[]) => stream.map((e, i) => ({ ...e, [key]: names[Math.min(i, names.length - 1)] }));
      for (const [names, expected] of [[['m-1', 'm-2'], 'm-1//m-2'], [['m-1'], 'm-1'], [['', 'm-2'], 'm-2'], [['m-1', ''], 'm-1']] as [string[], string][]) {
        pretend({ stream: renamed(names) });
        const answer = await askHosted(provider, name(), KEY, question, never());
        assert.deepEqual([answer.text, answer.model], [ANSWER, expected]);
      }
    });

    it(`${provider}: only where there is a lot of thinking to do, and everything else is asked as before`, async () => {
      const { effort: _, ...usual } = question, sent = pretend({ whole });
      for (const job of [usual, { ...question, effort: 'low' }]) await askHosted(provider, name(), KEY, job as typeof question, never());
      assert.ok(sent.length === 2 && sent.every(wantsWhole[provider]));
    });

    it(`${provider}: half of one is none, and is asked for again`, async () => {
      for (const then of ['drop', 'end'] as const) for (const length of [1, 3, stream.length - 3]) {
        const sent = pretend({ raw: stream.slice(0, length).map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), then }, { stream });
        const answer = await askHosted(provider, name(), KEY, question, never());
        assert.deepEqual([answer.text, answer.effort, sent.length], [ANSWER, 'medium', 2], `${then} after ${length}`);
        assert.ok(sent.every(asksForPieces[provider]));
      }
      const torn = pretend({ raw: `data: ${JSON.stringify(stream[0])}\n\ndata: {"type":"mess` }, { stream });
      assert.deepEqual([(await askHosted(provider, name(), KEY, question, never())).text, torn.length], [ANSWER, 2]);
    });

    it(`${provider}: nothing is missing when the line drops after the last word`, async () => {
      const sent = pretend({ stream, then: 'drop' });
      assert.deepEqual([(await askHosted(provider, name(), KEY, question, never())).text, sent.length], [ANSWER, 1]);
    });

    it(`${provider}: a line that dropped is not the model being late`, async () => {
      // Too much time has passed until the second try, and that one does not get all of it. So nothing goes on record, and the question is asked again later.
      const job = { ...question, timeoutMs: 150 }, half: Turn = { stream: stream.slice(0, 2), then: 'drop' };
      const sent = pretend(half, 'silence'), error = await failure(askHosted(provider, name(), KEY, job, AbortSignal.timeout(job.timeoutMs)));
      assert.deepEqual([error.failure, error.message, error.lost, sent.length], ['unavailable', `The line to ${company} dropped before the answer was there.`, true, 2]);
      // A short hiccup right at the start changes nothing: after it there is as good as all the time.
      pretend('offline', { stream: stream.slice(0, 2), then: 'silence' });
      await assert.rejects(askHosted(provider, name(), KEY, { ...question, timeoutMs: 20_000 }, AbortSignal.timeout(150)), { name: 'TimeoutError' });
      // And one that thinks for too long is late, like before.
      const slow = pretend({ stream: stream.slice(0, 2), then: 'silence' });
      await assert.rejects(askHosted(provider, name(), KEY, { ...question, timeoutMs: 80 }, AbortSignal.timeout(80)), { name: 'TimeoutError' });
      assert.equal(slow.length, 1);
    });

    it(`${provider}: stops reading when the server calls it off`, async () => {
      const off = new AbortController(), why = new Error('Called off');
      pretend({ stream: stream.slice(0, 2), then: 'silence' });
      real.wait(() => off.abort(why), 30);
      await assert.rejects(askHosted(provider, name(), KEY, question, off.signal), why);
    });

    it(`${provider}: an account that only gets whole answers loses nothing else, and is asked that way from then on`, async () => {
      const model = name(), sent = pretend({ status: 400, whole: { error: { message: 'Your organization must be verified to stream this model.', param: 'stream', code: 'unsupported_value' } } }, { whole });
      for (let i = 0; i < 2; i++) assert.deepEqual([(await askHosted(provider, model, KEY, question, never())).effort, i], ['medium', i]);
      assert.deepEqual(sent.map((s) => [asksForPieces[provider](s), wantsWhole[provider](s)]), [[true, false], [false, true], [false, true]]);
      // The line did not hold for the minutes that a whole answer takes. Asking again would only cost money.
      let now = 0;
      performance.now = () => now;
      const kept = globalThis.fetch;
      let asked = 0;
      globalThis.fetch = (async () => { asked++; now += 300_000; throw new TypeError('Failed to fetch'); }) as typeof fetch;
      const error = await failure(askHosted(provider, model, KEY, { ...question, timeoutMs: 1_200_000 }, never()));
      globalThis.fetch = kept;
      assert.deepEqual([error.failure, error.message, error.aside, asked], ['unavailable', `${company} sends this account only whole answers, and the line did not hold long enough for this one.`, 'Your organization must be verified to stream this model.', 1]);
    });
  }

  /** What goes wrong in the middle of an answer, in every company's words. */
  const WRONG: Record<HostedProvider, Json> = {
    anthropic: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, openai: { type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message: 'Overloaded' } } },
    xai: { error: { message: 'Overloaded', code: 'internal' } }, google: { error: { code: 503, message: 'Overloaded', status: 'UNAVAILABLE' } },
  };
  for (const provider of HOSTED_PROVIDERS) it(`${provider}: something that goes wrong in the middle is the company's affair, and is tried again a few times`, async () => {
    const { company } = HOSTED[provider], stream = inPieces[provider](text(ANSWER)[provider]), broken: Turn = { stream: [...stream.slice(0, 2), WRONG[provider]] }, model = name();
    const sent = pretend(broken, { stream }), answer = await askHosted(provider, model, KEY, question, never());
    assert.deepEqual([answer.text, answer.effort, sent.length, sent.every(asksForPieces[provider])], [ANSWER, 'medium', 2, true]);
    const always = pretend(broken), error = await failure(askHosted(provider, model, KEY, question, never()));
    assert.deepEqual([error.failure, error.message, error.aside, always.length], ['unavailable', `${company} is turning requests away right now.`, 'Overloaded', 4]);
    // Even if it sounds like something that was asked for: this question had been taken like that, so nothing is left out.
    const odd = pretend({ stream: [{ type: 'error', error: { message: 'The stream has an invalid format.' } }] }, { stream });
    assert.deepEqual([(await askHosted(provider, name(), KEY, question, never())).effort, odd.length, odd.every(asksForPieces[provider])], ['medium', 2, true]);
  });

  it('knows an account without credit, a key that was taken away and a question that is not allowed in the middle of an answer, too', async () => {
    const wrong = async (provider: HostedProvider, e: Json) => { const sent = pretend({ stream: [e] }), { failure: kind, message } = await failure(askHosted(provider, 'model-x', KEY, question, never())); return [kind, message, sent.length]; };
    assert.deepEqual(await wrong('openai', { type: 'error', code: 'insufficient_quota', message: 'You exceeded your current quota.' }), ['unavailable', 'The OpenAI account has no credit left, or has reached its spending limit.', 1]);
    assert.deepEqual(await wrong('openai', { type: 'response.failed', response: { error: { code: 'invalid_prompt', message: 'Invalid prompt.' } } }), ['model_error', 'The model declined to answer', 1]);
    for (const [provider, error] of [
      ['anthropic', { type: 'invalid_request_error', message: 'Output blocked by content filtering policy' }], ['openai', { type: 'invalid_request_error', message: 'This was flagged as potentially violating our usage policy.' }],
      ['openai', { code: 'cyber_policy', message: 'This request was flagged.' }], ['xai', { code: 400, message: 'Content violates usage guidelines.' }],
    ] as [HostedProvider, Json][]) assert.deepEqual(await wrong(provider, { type: 'error', error }), ['model_error', 'The model declined to answer', 1], JSON.stringify(error));
    assert.deepEqual(await wrong('anthropic', { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), ['unavailable', 'Anthropic did not accept the API key.', 1]);
  });

  it('is found in the list of what was said, too, if the last message comes without it', async () => {
    const stream = inPieces.openai(text(ANSWER).openai);
    stream.at(-1)!.response = { ...stream.at(-1)!.response, output: [] };
    pretend({ stream });
    assert.equal((await askHosted('openai', name(), KEY, question, never())).text, ANSWER);
  });

  it('does not take a word that only looks like the end for one when the line drops', async () => {
    const xai = inPieces.xai(text(ANSWER).xai).map((e) => ({ ...e, choices: e.choices.map((c: Json) => ({ ...c, finish_reason: 'end_turn' })) }));
    const google = inPieces.google(text(ANSWER).google).map((e) => ({ ...e, candidates: [{ ...e.candidates[0], finishReason: 'STOP' }] }));
    for (const [provider, stream] of [['xai', xai], ['google', google]] as const) for (const length of [1, 2, 5]) {
      const sent = pretend({ stream: stream.slice(0, length), then: 'drop' }, { stream });
      assert.deepEqual([(await askHosted(provider, name(), KEY, question, never())).text, sent.length], [ANSWER, 2], `${provider} ${length}`);
    }
    // xAI says goodbye at the very end. Without that, a line that was closed in good order is a line that dropped.
    const closed = pretend({ raw: xai.slice(0, 4).map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') }, { stream: xai });
    assert.deepEqual([(await askHosted('xai', name(), KEY, question, never())).text, closed.length], [ANSWER, 2]);
    pretend({ stream: inPieces.google({ candidates: [{ content: { parts: [{ text: '{"why":"It b' }] }, finishReason: 'SAFETY' }] }) });
    assert.equal((await failure(askHosted('google', name(), KEY, question, never()))).message, 'The model declined to answer');
  });

  it('hears an error that comes without the form of a message', async () => {
    const [first] = inPieces.google(text(ANSWER).google), broken: Turn = { raw: `data: ${JSON.stringify(first)}\n\n{\n  "error": {\n    "code": 503,\n    "message": "The model is overloaded.",\n    "status": "UNAVAILABLE"\n  }\n}\n` };
    for (const turn of [broken, { raw: '[{"error":{"code":503,"message":"The model is overloaded."}}]' } as Turn]) {
      pretend(turn);
      const error = await failure(askHosted('google', name(), KEY, question, never()));
      assert.deepEqual([error.failure, error.message, error.aside, error.lost], ['unavailable', 'Google is turning requests away right now.', 'The model is overloaded.', false]);
    }
  });

  it('asks Google to sum up its thinking now and then, because the line is silent otherwise, and keeps that out of the answer', async () => {
    const sent = pretend({ stream: inPieces.google(text(ANSWER).google) }), model = name();
    assert.equal((await askHosted('google', model, KEY, question, never())).text, ANSWER);
    assert.deepEqual(sent[0].body.generationConfig.thinkingConfig, { thinkingLevel: 'medium', includeThoughts: true });
    // Without pieces there is no line to keep alive, and whoever does not take it is asked for a whole answer, with as much thinking as before.
    const other = pretend({ status: 400, whole: { error: { message: 'include_thoughts is not supported for this model.' } } }, { whole: text(ANSWER).google });
    assert.equal((await askHosted('google', name(), KEY, question, never())).effort, 'medium');
    assert.deepEqual(other.map((s) => s.body.generationConfig.thinkingConfig), [{ thinkingLevel: 'medium', includeThoughts: true }, { thinkingLevel: 'medium' }]);
  });

  it('does not go on reading when everything has been said, even if nobody hangs up', async () => {
    for (const provider of ['anthropic', 'openai', 'xai'] as const) {
      pretend({ raw: inPieces[provider](text(ANSWER)[provider]).map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', then: 'silence' });
      assert.equal((await askHosted(provider, name(), KEY, question, AbortSignal.timeout(500))).text, ANSWER, provider);
    }
  });

  /** What happens after minutes of thinking, with a clock that only moves when somebody thinks. */
  const after = async (minutes: number, ...turns: ('drop' | 'silent drop' | 'busy inside' | 'busy' | 'offline' | 'fine')[]) => {
    const stream = inPieces.openai(text(ANSWER).openai);
    let now = 0, n = 0;
    performance.now = () => now;
    const way: Record<string, Turn> = { drop: { stream: stream.slice(0, 2), then: 'drop' }, 'busy inside': { stream: [stream[0], { type: 'error', code: 'server_error', message: 'Overloaded' }] }, busy: { status: 429, whole: { error: { message: 'Rate limit reached' } } }, fine: { stream } };
    const line = (async (url: string, init: RequestInit) => {
      const turn = turns[Math.min(n++, turns.length - 1)];
      if (turn !== 'busy' && turn !== 'offline') now += minutes * 60_000;
      if (turn === 'silent drop' || turn === 'offline') throw new TypeError('Failed to fetch');
      pretend(way[turn]);
      const answer = globalThis.fetch(url, init);
      globalThis.fetch = line;
      return answer;
    }) as typeof fetch;
    globalThis.fetch = line;
    try { return [(await askHosted('openai', name(), KEY, { ...question, timeoutMs: 1_200_000 }, never())).text, n]; } catch (error) { const { message, lost } = error as Unanswered; return [message, lost, n]; }
  };
  it('a single hiccup after minutes of thinking is worth another try, but the same long answer is not paid for again and again', async () => {
    for (const turns of [['busy inside', 'fine'], ['drop', 'fine'], ['silent drop', 'fine']] as const) assert.deepEqual(await after(5, ...turns), [ANSWER, 2], turns.join());
    assert.deepEqual(await after(5, 'drop', 'busy', 'fine'), [ANSWER, 3]);
    const dropped = 'The line to OpenAI dropped before the answer was there.';
    assert.deepEqual([await after(5, 'drop'), await after(5, 'silent drop'), await after(5, 'busy inside')], [[dropped, true, 2], [dropped, true, 2], ['OpenAI is turning requests away right now.', true, 2]]);
    assert.deepEqual([await after(1, 'drop'), await after(0, 'silent drop')], [[dropped, true, 4], ['OpenAI could not be reached from the PC that runs the models.', false, 4]]);
    // Whatever goes wrong afterwards, the thinking was paid for. Only if nobody had begun to think is another try free.
    assert.deepEqual(await after(5, 'drop', 'offline'), ['OpenAI could not be reached from the PC that runs the models.', true, 3]);
    assert.deepEqual(await after(1, 'busy inside'), ['OpenAI is turning requests away right now.', false, 4]);
  });

  it('remembers that somebody has paid when the company turns everybody away after that, or when the time runs out in the middle of a thought', async () => {
    let now = 0, n = 0;
    performance.now = () => now;
    const busy = () => { now += 30_000; return new Response('{"error":{"message":"Try again later"}}', { status: 503 }); };
    globalThis.fetch = (async () => { if (n++) return busy(); now += 300_000; throw new TypeError('network error'); }) as typeof fetch;
    let error = await failure(askHosted('openai', name(), KEY, { ...question, timeoutMs: 1_200_000 }, never()));
    assert.deepEqual([error.message, error.lost], ['OpenAI is turning requests away right now.', true]);
    for (const status of [401, 402, 403, 404]) {
      n = now = 0;
      globalThis.fetch = (async () => { if (n++) return new Response('{"error":{"message":"No."}}', { status }); now += 300_000; throw new TypeError('network error'); }) as typeof fetch;
      assert.deepEqual([(await failure(askHosted('openai', name(), KEY, { ...question, timeoutMs: 1_200_000 }, never()))).lost, n], [true, 2], `${status}`);
    }
    n = now = 0;
    globalThis.fetch = (async (_: string, { signal }: RequestInit) => {
      if (n++ < 5) return busy();
      now += 1_000_000;
      return new Promise((_, no) => signal!.addEventListener('abort', () => no(signal!.reason)));
    }) as typeof fetch;
    error = await failure(askHosted('openai', name(), KEY, { ...question, timeoutMs: 1_200_000 }, AbortSignal.timeout(1500)));
    assert.deepEqual([error.message, error.lost, n], ['OpenAI is turning requests away right now.', true, 6]);
  });

  it('does not wait at the door of a busy company for longer than before', async () => {
    let now = 0;
    performance.now = () => now;
    const sent: number[] = [];
    globalThis.fetch = (async () => { sent.push(now); now += 130_000; return new Response('{"error":{"message":"Rate limit reached"}}', { status: 429 }); }) as typeof fetch;
    const error = await failure(askHosted('google', name(), KEY, { ...question, timeoutMs: 1_200_000 }, never()));
    assert.deepEqual([error.failure, error.message, sent], ['unavailable', 'Google is turning requests away right now.', [0, 130_000]]);
  });
});
