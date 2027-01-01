import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { EngineJob } from '../shared/protocol.ts';
import { HOSTED, HOSTED_PROVIDERS, type HostedProvider } from '../shared/players.ts';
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

/** `cut`: the line drops in the middle of a reply. `stuck`: the rest of it never comes. `page`: a web page in place of an answer. */
type Reply = [number, unknown] | 'offline' | 'silent' | 'cut' | 'stuck' | 'page';
/** The beginning of a reply, and then nothing until something goes wrong. */
const half = (wrong: (fail: (reason: unknown) => void) => void) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"content":[')); wrong((reason) => c.error(reason)); } }));

/** Answers each request in turn; the last answer repeats. Nothing leaves this computer. */
function pretend(...answers: (Reply | ((body: any) => Promise<Reply>))[]): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    init.signal!.throwIfAborted();
    sent.push({ url: String(url), init, body: init.body ? JSON.parse(String(init.body)) : null, headers: init.headers as Record<string, string> });
    const turn = answers[Math.min(sent.length, answers.length) - 1], next = typeof turn === 'function' ? await turn(sent.at(-1)!.body) : turn;
    if (next === 'cut') return half((fail) => setTimeout(() => fail(new TypeError('network error')), 5));
    if (next === 'stuck') return half((fail) => init.signal!.addEventListener('abort', () => fail(init.signal!.reason)));
    if (next === 'page') return new Response('<html>Please wait</html>');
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
    // Only the format was turned down, so the model is still asked to think as much as everybody else.
    assert.deepEqual(['text' in sent[1].body, sent[1].body.reasoning], [false, { effort: 'low' }]);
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

  it('and still does when it only had to wait at the door for a moment', async () => {
    const sent = pretend([429, { error: { message: 'Rate limit reached' } }], 'silent');
    await assert.rejects(askHosted('xai', 'slow', KEY, { ...job, timeoutMs: 20_000 }, AbortSignal.timeout(1100)), { name: 'TimeoutError' });
    assert.equal(sent.length, 2);
  });

  it('reports a refusal or an unfinished reply as the model\'s own error', async () => {
    pretend([200, { content: [], stop_reason: 'refusal' }]);
    assert.equal((await failure(askHosted('anthropic', 'shy', KEY, job, never()))).failure, 'model_error');
    pretend([200, { status: 'incomplete', output: [{ type: 'reasoning' }] }]);
    assert.equal((await failure(askHosted('openai', 'rambling', KEY, job, never()))).failure, 'model_error');
    pretend([200, { promptFeedback: { blockReason: 'OTHER' } }]);
    assert.equal((await failure(askHosted('google', 'blocked', KEY, job, never()))).failure, 'model_error');
  });

  it('says that an answer was declined when a filter stopped it, and not that the room ran out', async () => {
    const filtered = (text: string): [number, unknown] => [200, { status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: text ? [{ type: 'message', content: [{ type: 'output_text', text }] }] : [] }];
    for (const text of ['', '{"action":"rai']) {
      pretend(filtered(text));
      assert.equal((await failure(askHosted('openai', 'filtered', KEY, job, never()))).message, 'The model declined to answer', text);
    }
    pretend(filtered(MOVE));
    assert.equal((await askHosted('openai', 'filtered', KEY, job, never())).text, MOVE, 'a whole answer still counts');
  });

  it('xai: knows a question that is turned down from a key or an account that is', async () => {
    for (const error of ['Content violates usage guidelines. Failed check: SAFETY_CHECK_TYPE_BIO', "I'm sorry, I can't help with that request."]) for (const status of [403, 400]) {
      const sent = pretend([status, { code: 'permission-denied', error }]), { failure: kind, message, aside } = await failure(askHosted('xai', 'strict', KEY, job, never()));
      assert.deepEqual([kind, message, aside, sent.length], ['model_error', 'The model declined to answer', error, 1]);
    }
    // Otherwise every question of the climb would go on record as declined.
    for (const [status, error] of [[401, 'Your account was deactivated for violating our usage guidelines.'], [403, 'Your team is blocked for violating our usage guidelines.']] as const) {
      pretend([status, { error }]);
      assert.equal((await failure(askHosted('xai', 'strict', KEY, job, never()))).failure, 'unavailable', error);
    }
  });
});

/** Where each company wants to hear how much a model is to think, and how much it may write, thinking included. */
const EFFORT: Record<HostedProvider, (body: any) => unknown> = {
  anthropic: (b) => b.output_config?.effort, openai: (b) => b.reasoning?.effort, xai: (b) => b.reasoning_effort, google: (b) => b.generationConfig.thinkingConfig?.thinkingLevel,
};
const ROOM: Record<HostedProvider, (body: any) => number> = {
  anthropic: (b) => b.max_tokens, openai: (b) => b.max_output_tokens, xai: (b) => b.max_completion_tokens, google: (b) => b.generationConfig.maxOutputTokens,
};
/** The same for the fixed form of the reply. */
const FORM: Record<HostedProvider, (body: any) => boolean> = {
  anthropic: (b) => !!b.output_config?.format, openai: (b) => !!b.text, xai: (b) => !!b.response_format, google: (b) => 'responseJsonSchema' in b.generationConfig,
};

describe('asking for as much thinking as the Ladder wants', () => {
  const ANSWER = '{"why":"It bets that with nothing.","action":"call_18","sure":70}';
  const question = { ...job, effort: 'medium', schema: { properties: { why: { type: 'string', maxLength: 240 }, action: { type: 'string', enum: ['fold', 'call_18', 'raise_to_54'] }, sure: { type: 'integer', minimum: 0, maximum: 100 } } } } as typeof job;
  const no = (message: string): [number, unknown] => [400, { error: { message } }];
  /** How each of them says that a model does not take the setting. */
  const NO_EFFORT: Record<HostedProvider, string> = {
    anthropic: 'This model does not support the effort parameter.', openai: "Unsupported parameter: 'reasoning.effort' is not supported with this model.",
    xai: 'Model grok-x does not support parameter reasoningEffort.', google: 'Thinking level is not supported for this model.',
  };
  const NO_FORM: Record<HostedProvider, string> = {
    anthropic: 'output_config.format: Extra inputs are not permitted', openai: "Invalid parameter: 'text.format' of type 'json_schema' is not supported with this model.",
    xai: 'response_format is not supported by this model', google: 'JSON mode with a response schema is not enabled for this model',
  };

  const TOO_LONG: Record<HostedProvider, string> = {
    anthropic: 'max_tokens: 32768 > 8192, which is the maximum allowed number of output tokens for this model', openai: 'max_output_tokens is too large: 32768. This model supports at most 16384.',
    xai: 'max_completion_tokens is above the limit of this model', google: 'maxOutputTokens is 32768 but the supported range is from 1 to 8193',
  };

  for (const provider of HOSTED_PROVIDERS) {
    it(`${provider}: hears it in its own words, with room to think, and the answer says so`, async () => {
      const sent = pretend([200, { ...said(ANSWER)[provider] as object, model: 'model-m-2026', modelVersion: 'model-m-2026' }]);
      const answer = await askHosted(provider, 'model-m', KEY, question, never()), [{ body }] = sent;
      assert.deepEqual([answer.text, answer.effort, answer.model, EFFORT[provider](body), ROOM[provider](body)], [ANSWER, 'medium', 'model-m-2026', 'medium', 32_768]);
      const whole = JSON.stringify(body);
      assert.ok(whole.includes('"required":["why","action","sure"]') && whole.indexOf('"why"') < whole.indexOf('"sure"') && whole.includes('"sure":{"type":"integer"'), whole);
      assert.ok(!/maxLength|minimum|maximum|raise_to_54|gesture/.test(whole), 'no limits that a company might not take, and no menu that changes every time');
      // Everything else is asked with little thinking, as before.
      assert.equal((await askHosted(provider, 'model-m', KEY, job, never())).effort, 'low');
      assert.deepEqual([EFFORT[provider](sent[1].body), ROOM[provider](sent[1].body)], ['low', 8192]);
    });

    it(`${provider}: is asked without it only when the company turns it down, and then the answer says that as well`, async () => {
      const sent = pretend(no(NO_EFFORT[provider]), [200, said(ANSWER)[provider]]);
      const [first, second] = [await askHosted(provider, 'model-n', KEY, question, never()), await askHosted(provider, 'model-n', KEY, question, never())];
      assert.deepEqual([first.effort, second.effort, sent.length], ['none', 'none', 3], 'it is only found out once');
      assert.deepEqual(sent.map((s) => [EFFORT[provider](s.body), FORM[provider](s.body)]), [['medium', true], [undefined, true], [undefined, true]]);
      assert.deepEqual(sent.map((s) => ROOM[provider](s.body)), [32_768, 32_768, 32_768], 'it may well think all the same, and must not run into a wall');
    });

    it(`${provider}: gets less room only when the company says that it is too much, and goes on thinking`, async () => {
      const sent = pretend(no(TOO_LONG[provider]), [200, said(ANSWER)[provider]]);
      assert.deepEqual([(await askHosted(provider, 'model-r', KEY, question, never())).effort, (await askHosted(provider, 'model-r', KEY, question, never())).effort], ['medium', 'medium']);
      assert.deepEqual(sent.map((s) => [EFFORT[provider](s.body), FORM[provider](s.body), ROOM[provider](s.body)]), [['medium', true, 32_768], ['medium', true, 8192], ['medium', true, 8192]]);
      // Neither the setting nor that much room, whatever comes first.
      for (const [i, order] of [[NO_EFFORT, TOO_LONG], [TOO_LONG, NO_EFFORT]].entries()) {
        const both = pretend(...order.map((words) => no(words[provider])), [200, said(ANSWER)[provider]]);
        assert.equal((await askHosted(provider, `model-s${i}`, KEY, question, never())).effort, 'none');
        assert.deepEqual([both.length, EFFORT[provider](both[2].body), FORM[provider](both[2].body), ROOM[provider](both[2].body)], [3, undefined, true, 8192]);
      }
    });

    it(`${provider}: one question that is turned down changes nothing for the ones after it`, async () => {
      const ask = () => askHosted(provider, 'model-q', KEY, question, never()), fine: [number, unknown] = [200, said(ANSWER)[provider]];
      pretend(fine);
      assert.equal((await ask()).effort, 'medium');
      // The company does not like the words. That is no answer, like any other refusal. The advice behind the link is about reasoning, and has nothing to do with the setting.
      for (const error of [
        { code: 'invalid_prompt', message: 'Invalid prompt. For more information, see https://example.com/guides/reasoning#advice-on-prompting' },
        { message: 'Your prompt was flagged as potentially violating our usage policy.' }, { message: 'Output blocked by content filtering policy' },
      ]) {
        const sent = pretend([400, { error }]), { failure: kind, message, aside } = await failure(ask());
        assert.deepEqual([kind, message, aside, sent.length], ['model_error', 'The model declined to answer', error.message, 1]);
      }
      // Nobody knows what the company does not like, but it has taken the very same settings before. Then the table waits, and nothing goes on record.
      for (const words of ['Bad request.', 'Rejected for safety reasons.', '']) {
        const sent = pretend(no(words)), { failure: kind, message } = await failure(ask());
        assert.deepEqual([kind, message, sent.length], ['unavailable', `${HOSTED[provider].company} turned down a question for model-q.`, 1]);
      }
      const sent = pretend(fine), { effort } = await ask(), [{ body }] = sent;
      assert.deepEqual([effort, EFFORT[provider](body), FORM[provider](body), ROOM[provider](body)], ['medium', 'medium', true, 32_768]);
    });

    it(`${provider}: an odd one among the first questions changes nothing for the ones after it either`, async () => {
      const ask = (model: string, user: string) => askHosted(provider, model, KEY, { ...question, user }, never()), fine: [number, unknown] = [200, said(ANSWER)[provider]];
      // It takes no thinking to turn a question down, so that comes back before the others are answered.
      const slowly = async () => { await new Promise((resolve) => setTimeout(resolve, 40)); return fine; }, odd = (body: unknown) => JSON.stringify(body).includes('The odd one');
      const full = (sent: Sent[]) => sent.map(({ body }) => [EFFORT[provider](body), FORM[provider](body), ROOM[provider](body)]);
      pretend(async (body) => (odd(body) ? no('Bad request.') : slowly()));
      const [first, second, third] = await Promise.all([ask('model-x', 'One.'), failure(ask('model-x', 'The odd one.')), ask('model-x', 'Two.')]);
      assert.deepEqual([first.effort, third.effort], ['medium', 'medium']);
      assert.match(second.message, /does not accept poker questions/);
      let sent = pretend(fine);
      assert.equal((await ask('model-x', 'Three.')).effort, 'medium');
      assert.deepEqual(full(sent), [['medium', true, 32_768]]);
      // The same when it is accepted without the level in the end: then only that one was asked without it.
      let refusals = 0;
      pretend(async (body) => (odd(body) ? refusals++ ? fine : no('Bad request.') : slowly()));
      assert.deepEqual((await Promise.all([ask('model-y', 'One.'), ask('model-y', 'The odd one.')])).map((a) => a.effort), ['medium', 'none']);
      sent = pretend(fine);
      assert.equal((await ask('model-y', 'Two.')).effort, 'medium');
      assert.deepEqual(full(sent), [['medium', true, 32_768]]);
      // A refusal without a reason may pass, even if it hits the very first questions. So the next one is asked in full again.
      pretend(no('Bad request.'), no('Bad request.'), no('Bad request.'), fine);
      assert.deepEqual((await Promise.all(['One.', 'Two.', 'Three.'].map((user) => ask('model-w', user)))).map((a) => a.effort), ['none', 'none', 'none']);
      sent = pretend(fine);
      assert.equal((await ask('model-w', 'Four.')).effort, 'medium');
      assert.deepEqual(full(sent), [['medium', true, 32_768]]);
    });

    it(`${provider}: a reply that breaks off says nothing about the level`, async () => {
      const ask = (signal = never()) => askHosted(provider, 'model-z', KEY, question, signal), fine: [number, unknown] = [200, said(ANSWER)[provider]];
      const all = [pretend('stuck')];
      await assert.rejects(ask(AbortSignal.timeout(60)), { name: 'TimeoutError' }, 'the time ran out while the reply was coming in');
      all.push(pretend('cut', fine));
      assert.deepEqual([(await ask()).effort, (await ask()).effort], ['medium', 'medium']);
      // And later on, when the model is known to take the level, it is not a question that was turned down.
      all.push(pretend('stuck'));
      await assert.rejects(ask(AbortSignal.timeout(60)), { name: 'TimeoutError' });
      all.push(pretend(provider === 'xai' ? 'page' : 'cut', fine));
      assert.equal((await ask()).effort, 'medium');
      assert.deepEqual(all.map((sent) => sent.length), [1, 3, 1, 2]);
      for (const { body } of all.flat()) assert.deepEqual([EFFORT[provider](body), FORM[provider](body), ROOM[provider](body)], ['medium', true, 32_768]);
    });

    it(`${provider}: goes on thinking when it was busy, and when only the form is turned down`, async () => {
      const sent = pretend([503, { error: { message: 'Try again later' } }], no(NO_FORM[provider]), [200, said(ANSWER)[provider]]);
      assert.equal((await askHosted(provider, 'model-o', KEY, question, never())).effort, 'medium');
      assert.deepEqual(sent.map((s) => [EFFORT[provider](s.body), FORM[provider](s.body)]), [['medium', true], ['medium', true], ['medium', false]]);
    });
  }

  it('tells the models of Anthropic to think, because some only do when they are told to', async () => {
    const thinking = (sent: Sent[]) => sent.map((s) => [s.body.thinking, s.body.output_config?.effort]);
    const sent = pretend([200, said(ANSWER).anthropic]);
    await askHosted('anthropic', 'model-t', KEY, question, never());
    await askHosted('anthropic', 'model-t', KEY, job, never());
    assert.deepEqual(thinking(sent), [[{ type: 'adaptive' }, 'medium'], [undefined, 'low']], 'and with little thinking nothing changes, so that results can still be compared');
    // An older one that cannot do that is asked without either, and the answer says so.
    const old = pretend(no('adaptive thinking is not supported on this model'), [200, said(ANSWER).anthropic]);
    assert.equal((await askHosted('anthropic', 'model-v', KEY, question, never())).effort, 'none');
    assert.deepEqual(thinking(old), [[{ type: 'adaptive' }, 'medium'], [undefined, undefined]]);
  });

  it('can still find out that a model does not take a form that it has never seen before', async () => {
    const sent = pretend([200, said(MOVE).openai]);
    await askHosted('openai', 'model-w', KEY, job, never());
    const other = pretend(no(NO_FORM.openai), [200, said(MOVE).openai]);
    assert.equal((await askHosted('openai', 'model-w', KEY, { ...job, schema: { properties: { action: {}, elephant: { type: 'string' } } } } as typeof job, never())).effort, 'low');
    assert.deepEqual([...sent, ...other].map((s) => FORM.openai(s.body)), [true, true, false]);
  });

  it('small models on the PC have no such setting, and where everybody else is asked for a level the answer says so', async () => {
    const sent = pretend([200, { message: { content: ANSWER } }]);
    assert.deepEqual([(await askOllama(question, never())).effort, 'effort' in await askOllama(job, never()), 'effort' in await askOllama({ ...question, kind: 'warm' } as unknown as EngineJob, never())], ['none', false, false]);
    assert.ok(!/effort|medium|think/.test(JSON.stringify(sent[0].body)));
  });

  it('can do without either, but not without both being turned down', async () => {
    const sent = pretend(no(NO_FORM.openai), no(NO_EFFORT.openai), [200, said(ANSWER).openai]);
    assert.equal((await askHosted('openai', 'bare-bones', KEY, question, never())).effort, 'none');
    assert.deepEqual(sent.map((s) => [EFFORT.openai(s.body), FORM.openai(s.body)]), [['medium', true], ['medium', false], [undefined, false]]);
    pretend(no('No.'), no('No.'), no('No.'));
    assert.match((await failure(askHosted('openai', 'hopeless', KEY, question, never()))).message, /does not accept poker questions/);
  });

  /** An answer that stopped because there was no room left, in every company's words. */
  const cut = (text: string): Record<HostedProvider, unknown> => ({
    anthropic: { content: [{ type: 'text', text }], stop_reason: 'max_tokens' },
    openai: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'message', content: [{ type: 'output_text', text }] }] },
    xai: { choices: [{ message: { content: text }, finish_reason: 'length' }] },
    google: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'MAX_TOKENS' }] },
  });
  for (const provider of HOSTED_PROVIDERS) it(`${provider}: half an answer is no answer, and a whole one still counts when the room ran out right after it`, async () => {
    for (const text of ['', '{"why":"It bets that with noth', '{"why":"It has nothing.","action":"call_18"', 'Let me see. The robot']) {
      pretend([200, cut(text)[provider]]);
      const error = await failure(askHosted(provider, 'model-c', KEY, question, never()));
      assert.deepEqual([error.failure, error.message], ['model_error', 'The model ran out of room before it answered'], text);
    }
    pretend([200, cut(ANSWER)[provider]]);
    assert.equal((await askHosted(provider, 'model-c', KEY, question, never())).text, ANSWER);
  });

  it('counts the thinking that xAI only has in its total', async () => {
    const count = async (usage: object) => { pretend([200, { ...said(ANSWER).xai as object, usage }]); const { promptTokens, replyTokens } = await askHosted('xai', 'model-u', KEY, question, never()); return [promptTokens, replyTokens]; };
    assert.deepEqual(await count({ prompt_tokens: 900, completion_tokens: 40, total_tokens: 3140, completion_tokens_details: { reasoning_tokens: 2200 } }), [900, 2240]);
    assert.deepEqual(await count({ prompt_tokens: 900, completion_tokens: 2240, total_tokens: 3140 }), [900, 2240], 'and not twice, should they ever put it into the other one');
    assert.deepEqual([await count({ prompt_tokens: 900, completion_tokens: 40 }), await count({})], [[900, 40], [0, 0]]);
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
