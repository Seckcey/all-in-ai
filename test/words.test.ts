import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Timeline, type DecisionEvent } from '../web/src/replay/timeline.ts';
import { FEW, pilePlaces, stackPlaces } from '../web/src/stage/chips.ts';
import { board, count, did, doing, listed, nth, shortName, worth } from '../web/src/words.ts';
import { finalWith, open, settings, tempDir, until } from './helpers.ts';

test('chips are written the way people write them', () => {
  const move = (over: Partial<DecisionEvent>) => ({ type: 'decision', action: 'raise', amount: 1200, to: 12_500, allIn: false, ...over }) as DecisionEvent;
  assert.deepEqual([0, 188, 1000, 12_500].map(count), ['0', '188', '1,000', '12,500']);
  assert.deepEqual([doing(move({})), did(move({ action: 'bet', to: 40 })), did(move({ action: 'call' }))], ['raises to 12,500', 'Bet 40', 'Called 1,200']);
  assert.deepEqual([doing(move({ allIn: true, to: 9999 })), did(move({ allIn: true, action: 'call' }))], ['all-in, 9,999', 'Called all-in, 1,200']);
});

test('two moves that are nearly as good never look the same', () => {
  assert.deepEqual([30.47, 30.04, 0.16, 0.04, -34.6, 28].map(worth), ['+30.5', '+30', '+0.2', '0', '−34.6', '+28']);
});

test('the departure board has room for any number of chips, on phones too', async () => {
  const { dir, clean } = tempDir();
  const { store, table } = open(dir);
  const matches = [10, 1000, 10_000].flatMap((stack) => [finalWith(stack), { pairs: 8, stack }, { pairs: 2, stack, talk: true as const }]).map((over, i) => store.create(settings({ ...over, mode: 'tells' }), `board ${i}`));
  table.wake();
  await until(() => matches.every((m) => m.isOver), 'all of them end', 30_000);
  for (const match of matches) {
    const line = new Timeline(match.events, match.settings.stack);
    assert.deepEqual(new Timeline([], match.settings.stack).latest.stacks, line.beats[0].after.stacks, 'the chips are out before the first hand');
    for (const beat of line.beats) for (const acting of [false, true]) {
      const { now, last } = board(beat, acting, (seat, t) => (t.seats[seat] === 'A' ? 'Gemini 3.8' : 'Llama 3.2'));
      for (const choices of [now, last]) assert.ok(choices.some((c) => c.length <= 24), choices.at(-1));
    }
  }
  clean();
});

test('the chips on the table always add up, in a handful of columns', () => {
  const radius = 0.036, height = 0.0118;
  for (let amount = 0; amount <= 20_000; amount += amount < 1200 ? 1 : 37) for (const loose of amount <= FEW ? [false, true] : [false]) {
    for (const places of [stackPlaces(amount, 1, loose), pilePlaces(amount, 3, loose)]) {
      assert.equal(places.reduce((sum, c) => sum + c.value, 0), amount);
      if (loose) assert.equal(places.length, amount, 'every single chip can be counted');
      const wide = Math.max(0, ...places.map((c) => Math.abs(c.x))), high = Math.max(0, ...places.map((c) => c.y));
      assert.ok(places.length <= 60 && wide < radius * 5.5 && high < height * 17, `${amount}: ${places.length} chips, ${wide.toFixed(3)} wide, ${high.toFixed(3)} high`);
    }
  }
});

test('two relatives leave out the word they share where there is little room', () => {
  const read = (a: string, b: string) => [shortName({ id: 'x', name: a }, b), shortName({ id: 'y', name: b }, a)];
  assert.deepEqual(read('GPT 6.3 Astra', 'GPT 6.2 Sol'), ['6.3 Astra', '6.2 Sol']);
  assert.deepEqual(read('Gemini 3.8 Flash Lite', 'Gemini 3.8 Flash'), ['3.8 Flash Lite', '3.8 Flash']);
  assert.deepEqual(read('GPT 6.3', 'Grok 4.7'), ['GPT 6.3', 'Grok 4.7']);
  assert.deepEqual(read('GPT 5', 'GPT 5 Mini'), ['GPT 5', '5 Mini']);
  assert.deepEqual(read('Opus 4.5', 'Opus 5.6'), ['Opus 4.5', 'Opus 5.6'], 'a number alone is no name');
  assert.equal(shortName({ id: 'baseline', name: 'Baseline bot' }, 'GPT 6.3'), 'Baseline');
});

test('a few names in a row read like a sentence', () => {
  assert.deepEqual([listed([]), listed(['Opus 5.6']), listed([2, 3]), listed(['Haiku 5.5', 'GPT 6.2', '2 others'])], ['', 'Opus 5.6', '2 and 3', 'Haiku 5.5, GPT 6.2 and 2 others']);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 20, 21, 32, 111, 123].map(nth), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '20th', '21st', '32nd', '111th', '123rd']);
});
