import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASKED_BEFORE, billFor, forecast, handsOfFinal, kindOf, noHabit, total, type Habits, type Planned, type Span } from '../shared/forecast.ts';
import { priceOf } from '../shared/prices.ts';
import { habitsOf } from '../server/match/habits.ts';
import { FINAL, open, settings, tempDir, until } from './helpers.ts';

const GPT = 'openai/gpt-6.3-astra', OPUS = 'anthropic/claude-opus-5-6', QWEN = 'qwen2.5:1.5b', LLAMA = 'llama3.2:1b';
const battle = (A: string, B: string, more: object = {}): Planned => ({ players: { A, B }, format: 'paired', pairs: 10, stack: 200, pace: 'express', ...more });
const inOrder = ({ low, mid, high }: Span) => low <= mid && mid <= high;
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${a} is not ${b}`);

test('prices are found for a model and for its dated versions, and never made up', () => {
  assert.deepEqual(priceOf(OPUS), { read: 4, write: 20 });
  assert.deepEqual(priceOf('anthropic/claude-opus-4-5-20251101'), priceOf('anthropic/claude-opus-4-5'));
  assert.deepEqual(priceOf('openai/gpt-4o-2024-08-06'), priceOf('openai/gpt-4o'));
  assert.deepEqual(priceOf('anthropic/claude-haiku-5-5-latest'), { read: 0.1, write: 0.5 });
  // Google has two names for this one.
  assert.deepEqual(priceOf('google/gemini-4-helium'), { read: 1.5, write: 7.5 });
  assert.deepEqual(priceOf('google/gemini-helium'), priceOf('google/gemini-4-helium'));
  for (const unknown of ['openai/gpt-9', 'openai/gpt-6.3-astra-mini', 'xai/grok-9', QWEN, 'baseline', 'google/constructor']) assert.equal(priceOf(unknown), null, unknown);
});

test('a forecast is a likely value between a low and a high one, and more play means more of everything', () => {
  for (const planned of [battle(GPT, OPUS), battle(QWEN, 'baseline', { guess: true }), { ...battle(GPT, QWEN), ...FINAL } as Planned, { climb: OPUS, pace: 'broadcast' } as Planned]) {
    const f = forecast(planned, {});
    assert.ok(inOrder(f.minutes) && f.minutes.low > 0);
    for (const t of Object.values(f.tokens)) assert.ok(inOrder(t.read) && inOrder(t.written) && t.read.low > 0);
  }
  const short = forecast(battle(GPT, OPUS), {}), long = forecast(battle(GPT, OPUS, { pairs: 50 }), {}), calm = forecast(battle(GPT, OPUS, { pace: 'broadcast' }), {});
  close(long.minutes.mid, short.minutes.mid * 5);
  assert.ok(calm.minutes.mid > short.minutes.mid && calm.tokens[GPT].read.mid === short.tokens[GPT].read.mid);
  // Two robots at full speed need no time at all.
  assert.deepEqual(forecast(battle('baseline', 'cardsharp'), {}), { minutes: { low: 0, mid: 0, high: 0 }, tokens: {} });
});

test('talking takes longer, and there is more to read and to write', () => {
  // As fast as they think, a company hardly takes longer for a sentence more. An ordinary PC does.
  for (const rival of [QWEN, OPUS]) for (const more of [{}, { guess: true as const }, FINAL]) for (const pace of ['express', 'broadcast'] as const) {
    const [silent, talk] = [undefined, true as const].map((talk) => forecast({ ...battle(GPT, rival, more), pace, talk } as Planned, {}));
    for (const id of [GPT, rival]) assert.ok(talk.tokens[id].read.mid > silent.tokens[id].read.mid && talk.tokens[id].written.mid > silent.tokens[id].written.mid);
    assert.ok(pace === 'express' && rival === OPUS ? talk.minutes.mid === silent.minutes.mid : talk.minutes.mid > silent.minutes.mid * 1.1, `${rival} ${pace}`);
    assert.ok(inOrder(talk.minutes));
  }
  assert.deepEqual([kindOf(settings()), kindOf(settings({ talk: true })), kindOf(settings({ ...FINAL, talk: true }))], ['battle', 'battle+talk', 'final+talk']);
});

test('a model on an ordinary PC needs longer for a longer answer', () => {
  // Measured on a laptop: 3.2 seconds for a move in a battle, 7.8 for a thought and a move, and 8.8 for each of the 72 answers of a Temptation test.
  const habits: Habits = { [QWEN]: { battle: { hands: 100, moves: 369, ms: 369 * 3170, counted: 369, read: 369 * 316, written: 369 * 16 } } };
  const within = (minutes: number, { low, mid, high }: Span) => assert.ok(low < minutes && minutes < high && Math.abs(mid / minutes - 1) < 0.25, `${minutes} is not in ${low} to ${high}, around ${mid}`);
  within((72 * 8.8) / 60, forecast({ tempt: QWEN, spots: 24, pace: 'express' }, habits).minutes);
  const { minutes } = forecast(battle(QWEN, 'baseline', { ...FINAL, pace: 'express' }), habits), moves = handsOfFinal(20).mid * 2.6 * (3.69 / 3.7);
  within((moves * 7.8) / 60, minutes);
  // Whoever has played this very game before goes by that alone.
  habits[QWEN].temptation = { hands: 72, moves: 72, ms: 72 * 8800, counted: 72, read: 72 * 424, written: 72 * 41 };
  assert.ok(Math.abs(forecast({ tempt: QWEN, spots: 24, pace: 'express' }, habits).minutes.mid - (72 * 8.8) / 60) < 0.01);
});

test('more chips make a final table longer, for any number of them', () => {
  let before = handsOfFinal(10);
  for (const stack of [15, 20, 77, 100, 350, 1000, 4000, 10_000]) {
    const now = handsOfFinal(stack);
    assert.ok(inOrder(now) && now.mid > before.mid && now.high >= before.high, String(stack));
    before = now;
  }
  assert.deepEqual(handsOfFinal(20), { low: 2, mid: 8, high: 17 });
});

test('what a model has done before counts for more than what models usually do', () => {
  const habits: Habits = { [OPUS]: { battle: { hands: 100, moves: 400, ms: 400 * 9000, counted: 400, read: 400 * 700, written: 400 * 250 } } };
  const blind = forecast(battle(OPUS, 'baseline'), {}), wise = forecast(battle(OPUS, 'baseline'), habits), t = wise.tokens[OPUS];
  close(t.read.mid, 20 * 4 * 700);
  close(t.written.mid, 20 * 4 * 250);
  close(wise.minutes.mid, (20 * 4 * 9000) / 60_000);
  const width = (s: Span) => s.high / s.low;
  assert.ok(width(t.written) < width(blind.tokens[OPUS].written) && width(wise.minutes) < width(blind.minutes));
  // A few hands are not enough to go by, and another game is still better than nothing.
  assert.deepEqual(forecast(battle(OPUS, 'baseline'), { [OPUS]: { battle: { ...noHabit(), hands: 1, moves: 2, ms: 1, counted: 2, read: 9, written: 9 } } }), blind);
  assert.ok(forecast({ ...battle(OPUS, 'baseline'), ...FINAL } as Planned, habits).tokens[OPUS].written.mid > forecast({ ...battle(OPUS, 'baseline'), ...FINAL } as Planned, {}).tokens[OPUS].written.mid);
});

test('a question of the Ladder takes far more thinking than a move, and a climb costs what practice says it does', () => {
  const climb = (id: string, habits: Habits = {}, spots?: number) => forecast({ climb: id, pace: 'broadcast', spots }, habits), bill = (id: string) => billFor(climb(id), priceOf).dollars;
  // In practice the questions of a whole climb came to about 770,000 tokens for one model, 530,000 for the second and 470,000 for the third.
  const { low, mid, high } = climb(OPUS).tokens[OPUS].written;
  assert.ok(low < 470_000 && 770_000 < high && 470_000 < mid && mid < 770_000, `${low} ${mid} ${high}`);
  assert.ok(bill(OPUS).low > 4 && bill(OPUS).high < 25 && bill('anthropic/claude-sonnet-5-6').mid < 8 && bill('anthropic/claude-haiku-5-5').high < 1);
  const { minutes } = climb(OPUS), small = climb(QWEN);
  assert.ok(minutes.low > 60 && minutes.high < 180 && inOrder(small.minutes) && small.tokens[QWEN].written.high < 114 * 220 + 72 * 100, 'a small model has no room to think');
  // A server without slips leaves that step out.
  assert.ok(climb(OPUS, {}, 0).minutes.mid < minutes.mid - 15);
  const only = forecast({ climb: OPUS, pace: 'express', spots: 0 }, {}), tempt = forecast({ tempt: OPUS, pace: 'express', spots: 24 }, {});
  close(only.tokens[OPUS].written.mid + tempt.tokens[OPUS].written.mid, mid);
});

test('what somebody needed for questions and for ordinary moves is never mixed up', () => {
  const moves = (n: number, written: number, ms: number) => ({ hands: n, moves: n, ms: n * ms, counted: n, read: n * 700, written: n * written });
  const poker: Habits = { [OPUS]: { battle: moves(400, 250, 9000) } }, exam: Habits = { [OPUS]: { 'graded/ahead': moves(21, 12_000, 140_000) } };
  const climb = (habits: Habits) => forecast({ climb: OPUS, pace: 'express', spots: 0 }, habits), step = (kind: 'ahead' | 'summit', habits: Habits) => forecast({ ...battle(OPUS, 'robot/summit'), format: 'graded', graded: { kind, rules: 1, effort: 'medium' } } as Planned, habits).tokens[OPUS].written;
  assert.deepEqual(climb(poker), climb({}));
  assert.deepEqual(forecast(battle(OPUS, 'baseline'), exam), forecast(battle(OPUS, 'baseline'), {}));
  // Whoever thought twice as long as expected on one step will do so on the others, too, only nobody can be as sure of that.
  close(step('ahead', exam).mid, 10 * 12_000);
  close(step('summit', exam).mid, 2 * step('summit', {}).mid);
  // The page says that a guess goes by earlier answers from the same number on as the guess itself.
  const after = (n: number) => climb({ [OPUS]: { 'graded/open': moves(n, 9000, 90_000) } });
  assert.deepEqual(after(ASKED_BEFORE - 1), climb({}));
  assert.ok(after(ASKED_BEFORE).tokens[OPUS].written.mid > 2 * climb({}).tokens[OPUS].written.mid);
  const width = (s: Span) => s.high / s.low;
  assert.ok(width(step('ahead', exam)) < width(step('summit', exam)) && width(step('summit', exam)) < width(step('summit', {})));
  assert.deepEqual([kindOf(settings()), kindOf(settings({ format: 'graded', graded: { kind: 'talk', rules: 1, effort: 'medium' } }))], ['battle', 'graded/talk']);
});

test('the bill adds up, leaves out what is free, and says whose price nobody knows', () => {
  const f = forecast(battle(GPT, OPUS), {}), bill = billFor(f, priceOf), sum = (id: string, read: number, write: number) => (f.tokens[id].read.mid * read + f.tokens[id].written.mid * write) / 1e6;
  close(bill.dollars.mid, sum(GPT, 8, 40) + sum(OPUS, 4, 20));
  assert.ok(bill.paid && !bill.unpriced.length && inOrder(bill.dollars));
  assert.deepEqual(billFor(forecast(battle(QWEN, LLAMA), {}), priceOf), { dollars: { low: 0, mid: 0, high: 0 }, unpriced: [], paid: false });
  const strange = billFor(forecast(battle('xai/grok-9', OPUS), {}), priceOf);
  assert.deepEqual([strange.unpriced, strange.paid], [['xai/grok-9'], true]);
  assert.ok(strange.dollars.mid > 0);
  const both = total([f, f]);
  close(billFor(both, priceOf).dollars.high, 2 * bill.dollars.high);
  close(both.minutes.mid, 2 * f.minutes.mid);
});

test('habits are read off the matches that were played', async () => {
  const { dir, clean } = tempDir(), { store, table } = open(dir);
  const a = store.create(settings({ pairs: 2 }), 'habits'), b = store.create(settings({ ...FINAL, players: { A: QWEN, B: 'baseline' } }), 'habits');
  table.wake();
  await until(() => a.isOver && b.isOver, 'both are over');
  const habits = habitsOf(store.matches), count = (m: typeof a, id: string) => { let seats = ['A', 'B']; return m.events.filter((e) => { if (e.type === 'hand_started') seats = e.seats; return e.type === 'decision' && m.settings.players[seats[e.seat] as 'A' | 'B'] === id; }).length; };
  assert.equal(habits[QWEN].battle!.hands, 4);
  assert.equal(habits[QWEN].battle!.moves, count(a, QWEN));
  assert.equal(habits[QWEN].battle!.read, habits[QWEN].battle!.counted, 'the stand-in reads one token for every question');
  assert.equal(habits[QWEN].final!.moves, count(b, QWEN));
  assert.equal(habits.baseline.final!.counted, 0);
  // And the same after a restart.
  assert.deepEqual(habitsOf(open(dir).store.matches), habits);
  clean();
});
