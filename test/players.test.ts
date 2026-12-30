import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostedModel, isPlayer, pairOf, playerById, seating } from '../shared/players.ts';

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
  assert.deepEqual(read('openai/gpt-6-astra', 'openai/gpt-6-mini'), ['GPT 6 Astra | OpenAI', 'GPT 6 Mini | OpenAI']);
  assert.deepEqual(read('google/gemini-3.8-flash', 'google/gemini-3.8-flash-lite'), ['Gemini 3.8 Flash | Google', 'Gemini 3.8 Flash Lite | Google']);
  assert.deepEqual(read('anthropic/claude-haiku-4-5', 'anthropic/claude-haiku-4-5-20251001').map((x) => x.split(' | ')[0]), ['claude-haiku-4-5', 'claude-haiku-4-5-20251001']);
  assert.deepEqual(read('qwen2.5:1.5b', 'llama3.2:1b'), ['Qwen 2.5 | 1.5B', 'Llama 3.2 | 1B']);
});
