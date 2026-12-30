import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { EngineJob } from '../shared/protocol.ts';
import { HOSTED_PROVIDERS, type HostedProvider } from '../shared/players.ts';
import { Unanswered } from '../web/src/engine/answer.ts';
import { askHosted, listModels } from '../web/src/engine/hosted.ts';

const KEY = 'made-up-key-for-tests';
const MOVE = '{"action":"raise_to_12","gesture":"tap_felt"}';
const job = { id: 'j1', kind: 'chat', model: '', system: 'You play poker.', user: 'Your move.', schema: {}, temperature: 0.7, timeoutMs: 1000 } as unknown as Extract<EngineJob, { kind: 'chat' }>;
const never = () => new AbortController().signal;

interface Sent { url: string; init: RequestInit; body: any; headers: Record<string, string> }
const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

/** Answers each request in turn; the last answer repeats. Nothing leaves this computer. */
function pretend(...answers: ([number, unknown] | 'offline' | 'silent')[]): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), init, body: init.body ? JSON.parse(String(init.body)) : null, headers: init.headers as Record<string, string> });
    const next = answers[Math.min(sent.length, answers.length) - 1];
    if (next === 'offline') throw new TypeError('Failed to fetch');
    if (next === 'silent') return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)));
    return new Response(JSON.stringify(next[1]), { status: next[0] });
  }) as typeof fetch;
  return sent;
}

/** What each company sends back for a finished move. */
const said = (text: string): Record<HostedProvider, unknown> => ({
  anthropic: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 300, output_tokens: 25 } },
  openai: { status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 300, output_tokens: 25 } },
  xai: { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 300, completion_tokens: 25 } },
  google: { candidates: [{ content: { parts: [{ text: 'Hmm', thought: true }, { text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 20, thoughtsTokenCount: 5 } },
});

const failure = async (run: Promise<unknown>): Promise<Unanswered> => {
  try { await run; } catch (error) { assert.ok(error instanceof Unanswered, String(error)); return error; }
  throw new Error('It should have failed');
};

describe('asking a hosted model for a move', () => {
  for (const provider of HOSTED_PROVIDERS) {
    it(`${provider}: sends the prompt with a fixed reply format and reads the move`, async () => {
      const sent = pretend([200, said(MOVE)[provider]]);
      const answer = await askHosted(provider, 'model-a', KEY, job, never());
      assert.deepEqual([answer.text, answer.promptTokens, answer.replyTokens], [MOVE, 300, 25]);
      const { url, init, body, headers } = sent[0];
      const whole = JSON.stringify(body);
      assert.ok(whole.includes('You play poker.') && whole.includes('Your move.'));
      assert.ok(whole.includes('"look_at_cards"'), 'the reply format lists the gestures');
      assert.ok(whole.includes('"low"'), 'asks for little thinking');
      // The key goes in a header, never in the address, and cookies and the page address stay home.
      assert.ok(Object.values(headers).some((h) => h.includes(KEY)));
      assert.ok(!url.includes(KEY) && !whole.includes(KEY));
      assert.equal(init.credentials, 'omit');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.ok(url.startsWith('https://'));
    });
  }

  it('asks again with less when a model does not know an option, and remembers that', async () => {
    const sent = pretend([400, { error: { message: 'This model does not support the effort parameter.' } }], [200, said(MOVE).anthropic]);
    assert.equal((await askHosted('anthropic', 'no-effort', KEY, job, never())).text, MOVE);
    await askHosted('anthropic', 'no-effort', KEY, job, never());
    assert.equal(sent.length, 3);
    assert.equal(sent[0].body.output_config.effort, 'low');
    assert.deepEqual([sent[1], sent[2]].map((s) => ['effort' in s.body.output_config, 'format' in s.body.output_config]), [[false, true], [false, true]]);
  });

  it('passes on everything a model says when it cannot be given a format', async () => {
    const chatty = `Sure!\n\`\`\`json\n${MOVE}\n\`\`\``;
    const sent = pretend([400, { error: { message: "Invalid parameter: 'text.format' of type 'json_schema' is not supported with this model." } }], [200, said(chatty).openai]);
    assert.equal((await askHosted('openai', 'no-format', KEY, job, never())).text, chatty);
    assert.deepEqual(['text' in sent[1].body, 'reasoning' in sent[1].body], [false, false]);
  });

  it('waits for a busy provider and does not count the wait as thinking', async () => {
    const sent = pretend([429, { error: { message: 'Rate limit reached' } }], 'offline', [200, said(MOVE).xai]);
    const started = performance.now();
    const answer = await askHosted('xai', 'busy', KEY, job, never());
    assert.equal(sent.length, 3);
    assert.ok(performance.now() - started > 900);
    assert.ok(answer.ms < 200, `${answer.ms} ms`);
  });

  it('pauses the match instead of folding when the provider keeps turning requests away', async () => {
    pretend([529, { error: { message: 'Overloaded' } }]);
    const error = await failure(askHosted('anthropic', 'overloaded', KEY, job, AbortSignal.timeout(700)));
    assert.deepEqual([error.failure, error.message, error.aside], ['unavailable', 'Anthropic is turning requests away right now.', 'Overloaded']);
  });

  it('lets a slow model time out', async () => {
    pretend('silent');
    await assert.rejects(askHosted('google', 'slow', KEY, job, AbortSignal.timeout(60)), { name: 'TimeoutError' });
  });

  it('reports a refusal or an unfinished reply as the model\'s own error', async () => {
    pretend([200, { content: [], stop_reason: 'refusal' }]);
    assert.equal((await failure(askHosted('anthropic', 'shy', KEY, job, never()))).failure, 'model_error');
    pretend([200, { status: 'incomplete', output: [{ type: 'reasoning' }] }]);
    assert.equal((await failure(askHosted('openai', 'rambling', KEY, job, never()))).failure, 'model_error');
    pretend([200, { promptFeedback: { blockReason: 'OTHER' } }]);
    assert.equal((await failure(askHosted('google', 'blocked', KEY, job, never()))).failure, 'model_error');
  });
});

describe('a key that does not work', () => {
  const cases: [HostedProvider, number, unknown, RegExp][] = [
    ['anthropic', 401, { error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` } }, /did not accept the API key/],
    ['anthropic', 401, { error: { message: 'CORS requests are not allowed for this Organization' } }, /does not allow requests from a browser/],
    ['anthropic', 400, { error: { message: 'Your credit balance is too low to access the Anthropic API.' } }, /no credit left/],
    ['anthropic', 429, { error: { message: 'Limit', details: { error_code: 'enforced_spend_limit_reached' } } }, /spending limit/],
    ['openai', 401, { error: { code: 'invalid_api_key', message: `Incorrect API key provided: ${KEY}` } }, /did not accept the API key/],
    ['openai', 429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }, /no credit left/],
    ['openai', 404, { error: { code: 'model_not_found', message: 'The model does not exist' } }, /no model called gone/],
    ['xai', 400, { code: 'invalid', error: `Incorrect API key provided: ${KEY}` }, /did not accept the API key/],
    ['xai', 403, { error: 'No permission' }, /not allowed to use gone/],
    ['google', 400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }, /did not accept the API key/],
  ];
  for (const [provider, status, body, words] of cases) {
    it(`${provider} ${status}: ${words.source}`, async () => {
      const sent = pretend([status, body]);
      const error = await failure(askHosted(provider, 'gone', KEY, job, never()));
      assert.equal(sent.length, 1, 'does not keep trying');
      assert.equal(error.failure, 'unavailable');
      assert.match(error.message, words);
      // Spectators see the message, so it may never repeat what the provider said.
      assert.ok(!error.message.includes(KEY));
      assert.ok(error.aside);
    });
  }
});

describe('listing what a key can use', () => {
  it('keeps chat models, newest first', async () => {
    pretend([200, { data: [{ id: 'gpt-6-astra', created: 30 }, { id: 'gpt-image-3', created: 40 }, { id: 'text-embedding-3', created: 5 }, { id: 'gpt-7-mini', created: 50 }] }]);
    assert.deepEqual(await listModels('openai', KEY), ['gpt-7-mini', 'gpt-6-astra']);
    pretend([200, { data: [{ id: 'claude-opus-5-6' }, { id: 'claude-haiku-5-5' }] }]);
    assert.deepEqual(await listModels('anthropic', KEY), ['claude-opus-5-6', 'claude-haiku-5-5']);
    pretend([200, { models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] }] }]);
    assert.deepEqual(await listModels('google', KEY), ['gemini-3.8-flash']);
  });

  it('explains a bad key without sending anything that is not a key', async () => {
    const sent = pretend([401, { error: { message: 'bad' } }]);
    assert.match((await failure(listModels('xai', 'two words'))).message, /does not look like an API key/);
    assert.equal(sent.length, 0);
    assert.match((await failure(listModels('xai', KEY))).message, /did not accept/);
    pretend('offline');
    assert.match((await failure(listModels('xai', KEY))).message, /could not be reached/);
  });
});
