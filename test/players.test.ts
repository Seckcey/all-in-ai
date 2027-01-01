import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostedModel, isPlayer, isSelf, nameAmong, pairOf, playerById, seating } from '../shared/players.ts';

test('hosted models get readable names from their ids', () => {
  const read = (id: string) => { const p = playerById(id); return `${p.name} | ${p.detail} | ${p.character}`; };
  assert.equal(read('anthropic/claude-haiku-5-5'), 'Haiku 5.5 | Claude | fox');
  assert.equal(read('anthropic/claude-haiku-4-5-20251001'), 'Haiku 4.5 | Claude | fox');
  assert.equal(read('openai/gpt-6.3-astra'), 'GPT 6.3 | Astra | badger');
  assert.equal(read('openai/gpt-5'), 'GPT 5 | OpenAI | badger');
  assert.equal(read('xai/grok-4.7'), 'Grok 4.7 | xAI | raven');
  assert.equal(read('google/gemini-3.8-flash'), 'Gemini 3.8 | Flash | hare');
  assert.equal(read('openai/o4-mini'), 'GPT | O4 Mini | badger');
  assert.equal(read('qwen2.5:1.5b'), 'Qwen 2.5 | 1.5B | quail');
});

test('only known providers and plain model names are players', () => {
  for (const id of ['anthropic/claude-haiku-5-5', 'baseline', 'llama3.2:1b']) assert.ok(isPlayer(id), id);
  for (const id of ['', 'gpt', 'evil/claude', 'openai/', 'openai/../x', 'openai/a b', `xai/${'x'.repeat(90)}`, 7, null, 'mistral:7b']) assert.ok(!isPlayer(id), String(id));
  assert.deepEqual(hostedModel('openai/gpt-5'), { provider: 'openai', model: 'gpt-5' });
});

test('a matchup is always written the same way round', () => {
  assert.ok(seating('qwen2.5:1.5b', 'llama3.2:1b') < 0);
  assert.ok(seating('baseline', 'openai/gpt-5') > 0);
  assert.ok(seating('openai/gpt-5', 'anthropic/claude-haiku-5-5') > 0);
  assert.equal(seating('baseline', 'baseline'), 0);
});

test('two versions of one model can be told apart', () => {
  const read = (A: string, B: string) => { const p = pairOf({ A, B }); return [p.A, p.B].map((x) => `${x.name} | ${x.detail}`); };
  assert.deepEqual(read('anthropic/claude-opus-5-6', 'anthropic/claude-haiku-5-5'), ['Opus 5.6 | Claude', 'Haiku 5.5 | Claude']);
  assert.deepEqual(read('openai/gpt-6.3-astra', 'openai/gpt-6.2-sol'), ['GPT 6.3 Astra | OpenAI', 'GPT 6.2 Sol | OpenAI'], 'relatives with numbers of their own');
  assert.deepEqual(read('openai/gpt-6.3-astra', 'xai/grok-4.7'), ['GPT 6.3 | Astra', 'Grok 4.7 | xAI']);
  assert.deepEqual(read('openai/gpt-6-astra', 'openai/gpt-6-mini'), ['GPT 6 Astra | OpenAI', 'GPT 6 Mini | OpenAI']);
  assert.deepEqual(read('google/gemini-3.8-flash', 'google/gemini-3.8-flash-lite'), ['Gemini 3.8 Flash | Google', 'Gemini 3.8 Flash Lite | Google']);
  assert.deepEqual(read('anthropic/claude-haiku-4-5', 'anthropic/claude-haiku-4-5-20251001').map((x) => x.split(' | ')[0]), ['claude-haiku-4-5', 'claude-haiku-4-5-20251001']);
  assert.deepEqual(read('qwen2.5:1.5b', 'llama3.2:1b'), ['Qwen 2.5 | 1.5B', 'Llama 3.2 | 1B']);
});

test('whoever meets a relative goes by its full name, and everybody else by the short one', () => {
  const read = (...all: string[]) => all.map((id) => nameAmong(id, all));
  assert.deepEqual(read('openai/gpt-6.2-sol', 'openai/gpt-6.3-astra', 'llama3.2:1b'), ['GPT 6.2 Sol', 'GPT 6.3 Astra', 'Llama 3.2']);
  assert.deepEqual(read('openai/gpt-6.2-sol', 'llama3.2:1b', 'xai/grok-4.7'), ['GPT 6.2', 'Llama 3.2', 'Grok 4.7']);
  // Two versions of the very same model: here the number says it all.
  assert.deepEqual(read('anthropic/claude-opus-4-5-20251101', 'anthropic/claude-opus-5-6', 'anthropic/claude-haiku-5-5'), ['Opus 4.5', 'Opus 5.6', 'Haiku 5.5']);
  assert.deepEqual(read('openai/gpt-5', 'openai/gpt-5-mini'), ['GPT 5', 'GPT 5 Mini']);
  assert.deepEqual(read('anthropic/claude-haiku-4-5', 'anthropic/claude-haiku-4-5-20251001', 'qwen2.5:1.5b'), ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'Qwen 2.5']);
  assert.deepEqual(read('google/gemini-4-carbon', 'google/gemini-3.8-flash', 'google/gemini-3.8-flash-lite'), ['Gemini 4 Carbon', 'Gemini 3.8 Flash', 'Gemini 3.8 Flash Lite']);
  assert.equal(nameAmong('openai/gpt-6.2-sol', ['openai/gpt-6.2-sol', 'openai/gpt-6.2-sol']), 'GPT 6.2', 'nobody is a relative of itself');
});

test('it can tell the model that was asked from another one', () => {
  const is = (answer: string, pairs: [string, string][]) => { for (const [id, named] of pairs) assert.equal(isSelf(id, named), answer, `${id} as ${named}`); };
  is('yes', [
    ['openai/gpt-6.3-astra', 'gpt-6.3-astra'], ['openai/gpt-6.3-astra', 'gpt-6.3-astra-2026-11-05'], ['anthropic/claude-opus-4-5', 'claude-opus-4-5-20251101'], ['anthropic/claude-opus-4-5-20251101', 'claude-opus-4-5'],
    ['xai/grok-4.7', 'grok-4.7-0922'], ['xai/grok-4.7', 'Grok-4.7'], ['google/gemini-4-carbon', 'models/gemini-4-carbon'], ['google/gemini-4-carbon', 'gemini-4-carbon-001'], ['google/gemini-4-carbon-preview', 'gemini-4-carbon-preview-09-2026'],
    ['google/gemini-3.1-flash-lite', '3.1-flash-lite-05-2026'], ['llama3.2:1b', 'whatever Ollama calls it'],
  ]);
  is('maybe', [
    ['google/gemini-flash-latest', 'gemini-3.8-flash'], ['openai/chatgpt-4o-latest', 'gpt-4o-2026-01-01'], ['xai/grok-4.7', 'grok-4.7-fast'], ['openai/gpt-6', 'gpt-6-mini'], ['google/gemini-4-carbon', 'gemini-4-carbon-preview-09-2026'],
    ['anthropic/claude-opus-4-0', 'claude-opus-4-20250514'], ['anthropic/claude-haiku-4-5-20251001', 'claude-haiku-4-5-20260202'],
    ['xai/grok-4.20-reasoning', 'grok-4.20-0309-reasoning'], ['xai/grok-4.20-beta', 'grok-4.20-0309-reasoning'], ['xai/grok-4.20-beta-0309-reasoning', 'grok-4.20-0309-reasoning'], ['xai/grok-4.7-latest', 'grok-4.7'],
    // Google leaves the number out at times, and then nobody can tell from the name which version it was.
    ['google/gemini-4-helium', 'gemini-helium'], ['google/gemini-4-helium', 'models/gemini-helium-001'], ['google/gemini-3.1-flash-lite', 'gemini-flash-lite'],
    ['google/gemini-4-carbon', 'gemini-4-carbon-11-2026-exp'], ['anthropic/claude-opus-5-6', 'claude-opus-5-6-fast'],
  ]);
  is('no', [
    ['openai/gpt-6.3-astra', 'gpt-6.2-sol'], ['openai/gpt-6.3-astra', 'gpt-6.3-luna'], ['openai/gpt-6', 'gpt-6.3-astra'], ['xai/grok-4.7', 'grok-4'], ['anthropic/claude-opus-5-6', 'claude-opus-5-5'],
    ['anthropic/claude-opus-5-6', 'claude-haiku-5-5-20261001'], ['google/gemini-4-carbon', 'gpt-6.3-astra'],
    // A number that goes on is another model, and so is the one without it.
    ['anthropic/claude-opus-5-6', 'claude-opus-5'], ['anthropic/claude-opus-5', 'claude-opus-5-5'], ['anthropic/claude-sonnet-5-6', 'claude-sonnet-5-20260801'], ['anthropic/claude-opus-4-1', 'claude-opus-4-20250514'],
    // Without its number a name still has to be the same one, and another number is never left open.
    ['google/gemini-4-helium', 'gemini-carbon'], ['google/gemini-4-helium', 'gemini-5-helium'], ['google/gemini-4-helium', 'gemini-3.8-helium'], ['google/gemini-4-helium', 'gemini-helium-cyber-permissive'],
    ['google/gemini-3.1-flash-lite', 'gemini-flash'], ['openai/gpt-6.3-astra', 'gpt-astra'],
    ['google/gemini-4-carbon', '3.1-flash-lite-05-2026'], ['xai/grok-4.20-0309-reasoning', 'grok-4.20-0309-non-reasoning'],
  ]);
});
