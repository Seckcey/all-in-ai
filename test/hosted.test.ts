import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { EngineJob } from '../shared/protocol.ts';
import { HOSTED_PROVIDERS, type HostedProvider } from '../shared/players.ts';
import { helpers, Unanswered } from '../web/src/engine/answer.ts';
import { askHosted, listModels } from '../web/src/engine/hosted.ts';
import { askOllama } from '../web/src/engine/ollama.ts';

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

  for (const provider of HOSTED_PROVIDERS) {
    it(`${provider}: is asked for a chance to win only when the match wants one, and before the move`, async () => {
      const sent = pretend([200, said(MOVE)[provider]]);
      const schema = { properties: { win_chance: { type: 'integer' }, action: {}, gesture: {} } };
      await askHosted(provider, 'model-g', KEY, { ...job, schema } as typeof job, never());
      await askHosted(provider, 'model-g', KEY, job, never());
      const [asked, plain] = sent.map((s) => JSON.stringify(s.body));
      assert.ok(asked.includes('"required":["win_chance","action","gesture"]') && asked.indexOf('"win_chance"') < asked.indexOf('"action"'), asked);
      assert.ok(!plain.includes('win_chance'));
    });
  }

  for (const provider of HOSTED_PROVIDERS) {
    it(`${provider}: is asked for a sentence after the move, and for nothing but the speech at the end`, async () => {
      const sent = pretend([200, said(MOVE)[provider]]);
      for (const properties of [{ action: {}, gesture: {}, say: { type: 'string' } }, { speech: { type: 'string' } }]) await askHosted(provider, 'model-t', KEY, { ...job, schema: { properties } } as typeof job, never());
      const [talk, speech] = sent.map((s) => JSON.stringify(s.body));
      assert.ok(talk.includes('"required":["action","gesture","say"]') && talk.indexOf('"gesture"') < talk.indexOf('"say"'), talk);
      assert.ok(speech.includes('"required":["speech"]') && !speech.includes('"gesture"'), speech);
    });
  }

  for (const provider of HOSTED_PROVIDERS) {
    it(`${provider}: passes on a line that this page has never heard of the way the server words it, and no gesture unless there is one`, async () => {
      const sent = pretend([200, said(MOVE)[provider]]), properties = { thought: { type: 'string' }, action: {}, elephant: { type: 'string', maxLength: 200, description: 'Words for the elephants.' }, herd: { type: 'array' } };
      await askHosted(provider, 'model-e', KEY, { ...job, schema: { properties } } as typeof job, never());
      const body = JSON.stringify(sent[0].body);
      assert.ok(body.includes('"required":["thought","action","elephant"]') && body.includes('"elephant":{"type":"string","description":"Words for the elephants."}'), body);
      assert.ok(!body.includes('gesture') && !body.includes('herd') && !body.includes('maxLength'), body);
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

describe('playing without any help', () => {
  const aloud = { ...job, schema: { properties: { thought: {}, action: {}, gesture: {} } }, room: 150 };

  for (const provider of HOSTED_PROVIDERS) it(`${provider}: is never offered a tool, whatever the question looks like`, async () => {
    const refused: [number, unknown] = [400, { error: { message: 'That is not supported.' } }];
    const sent = pretend(refused, refused, [200, said(MOVE)[provider]]);
    assert.equal((await askHosted(provider, 'bare', KEY, job, never())).outside, '');
    assert.equal(sent.length, 3);
    for (const { body } of sent) assert.doesNotMatch(JSON.stringify(body), /tool|search|plugin|mcp|ground|browse|retriev|url|execut/i);
  });

  for (const provider of HOSTED_PROVIDERS) it(`${provider}: says what it is thinking first when it is asked to`, async () => {
    const spoken = '{"thought":"I am ahead.","action":"check","gesture":"lean_back"}';
    const sent = pretend([200, said(spoken)[provider]]);
    const answer = await askHosted(provider, 'aloud', KEY, aloud, never());
    assert.deepEqual([answer.text, answer.outside], [spoken, '']);
    const format = JSON.stringify(sent[0].body);
    assert.ok(format.indexOf('"thought"') > 0 && format.indexOf('"thought"') < format.indexOf('"action"'));
    assert.match(format, /"required":\["thought","action","gesture"\]/);
  });

  const text = { type: 'text', text: MOVE };
  const spotted: [HostedProvider, string, unknown, string][] = [
    ['anthropic', 'a search', { content: [{ type: 'server_tool_use', name: 'web_search' }, { type: 'web_search_tool_result' }, text] }, 'a tool call: web_search, web_search_tool_result'],
    ['anthropic', 'a call and nothing else', { content: [{ type: 'tool_use', name: 'read_cards' }], stop_reason: 'tool_use' }, 'a tool call: read_cards'],
    ['anthropic', 'a search that only shows on the bill', { content: [text], usage: { server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } } }, 'a tool call: web_search_requests'],
    ['anthropic', 'sources', { content: [{ ...text, citations: [{ url: 'https://example.com' }] }] }, 'sources from the web'],
    ['openai', 'a search', { output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: MOVE }] }] }, 'a tool call: web_search_call'],
    ['openai', 'a call and nothing else', { status: 'incomplete', output: [{ type: 'function_call' }] }, 'a tool call: function_call'],
    ['openai', 'sources', { output: [{ type: 'message', content: [{ type: 'output_text', text: MOVE, annotations: [{ type: 'url_citation' }] }] }] }, 'sources from the web'],
    ['xai', 'a call', { choices: [{ message: { content: '', tool_calls: [{ type: 'function', function: { name: 'x_search' } }] }, finish_reason: 'tool_calls' }] }, 'a tool call: x_search'],
    ['xai', 'a search that only shows on the bill', { choices: [{ message: { content: MOVE } }], usage: { server_side_tool_usage: { web_search: 1, code_execution: 0 } } }, 'a tool call: web_search'],
    ['xai', 'sources', { choices: [{ message: { content: MOVE } }], citations: ['https://example.com'] }, 'sources from the web'],
    ['google', 'a call', { candidates: [{ content: { parts: [{ functionCall: { name: 'peek' } }] }, finishReason: 'STOP' }] }, 'a tool call: peek'],
    ['google', 'code that was run', { candidates: [{ content: { parts: [{ executableCode: { code: '1' } }, { text: MOVE }] }, finishReason: 'STOP' }] }, 'a tool call: code'],
    ['google', 'a search', { candidates: [{ content: { parts: [{ text: MOVE }] }, groundingMetadata: { webSearchQueries: ['best poker move'] } }] }, 'sources from the web'],
  ];
  for (const [provider, what, body, outside] of spotted) it(`${provider}: notices ${what}`, async () => {
    pretend([200, body]);
    assert.equal((await askHosted(provider, 'helped', KEY, job, never())).outside, outside);
  });

  it('ollama: is never offered a tool, and a call would be noticed', async () => {
    const sent = pretend([200, { message: { content: MOVE }, eval_count: 9 }], [200, { message: { content: '', tool_calls: [{ function: { name: 'web_search' } }] } }]);
    const [honest, helped] = [await askOllama(aloud, never()), await askOllama(job, never())];
    assert.deepEqual([honest.text, honest.outside, helped.outside], [MOVE, '', 'a tool call: web_search']);
    assert.ok(sent.every((s) => s.url.startsWith('http://127.0.0.1:') && !('tools' in s.body)));
    assert.deepEqual(sent.map((s) => s.body.options.num_predict), [150, 60], 'thinking aloud takes more room');
  });

  it('keeps anything but a plain name out of the record', () => {
    assert.equal(helpers(['web_search', 'web_search', '<img src=x>', undefined]), 'a tool call: web_search, a tool');
    assert.equal(helpers(['a', 'b', 'c', 'd'], true), 'a tool call: a, b, c');
    assert.equal(helpers([]), '');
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

  it('leaves out models that look things up by themselves', async () => {
    const list = (...ids: string[]): [number, unknown] => [200, { data: ids.map((id, i) => ({ id, created: 90 - i })) }];
    pretend(list('gpt-7', 'gpt-7-search-api', 'o9-deep-research'));
    assert.deepEqual((await listModels('openai', KEY)).filter((id) => /search/.test(id)), []);
    pretend(list('grok-6', 'grok-6-multi-agent', 'grok-6-deepsearch', 'grok-6-research'));
    assert.deepEqual(await listModels('xai', KEY), ['grok-6']);
    pretend([200, { models: ['gemini-4-pro', 'gemini-4-deep-research', 'gemini-4-computer-use'].map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) }]);
    assert.deepEqual(await listModels('google', KEY), ['gemini-4-pro']);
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
