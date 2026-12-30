import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MatchEvent, Mode, Side } from '../shared/protocol.ts';
import { benchmark, MIN_PAIRS_FOR_RANGE, quantile, score, tCritical } from '../server/match/benchmark.ts';

/** A match reduced to its pair results, in chips won by side A over both legs. */
function pairsOnly(mode: Mode, players: Record<Side, string>, nets: number[], unfinished = false, stack = 200) {
  const events: MatchEvent[] = [];
  const add = (e: object) => events.push({ seq: events.length, t: 0, ...e } as MatchEvent);
  nets.forEach((net, deal) => {
    for (const leg of [0, 1] as const) {
      add({ type: 'hand_started', hand: deal * 2 + leg, deal, leg, button: 0, seats: leg ? ['B', 'A'] : ['A', 'B'], stacks: [stack, stack], commitment: '' });
      add({ type: 'decision', seat: leg, action: 'check', amount: 0, to: 0, allIn: false, gesture: 'tap_felt', source: 'model', latencyMs: 100 + deal });
      add({ type: 'hand_ended', net: [0, 0], stacks: [stack, stack] });
    }
    add({ type: 'pair_ended', deal, net: { A: net, B: -net } });
  });
  if (unfinished) {
    add({ type: 'hand_started', hand: 98, deal: 49, leg: 0, button: 0, seats: ['A', 'B'], stacks: [200, 200], commitment: '' });
    add({ type: 'decision', seat: 0, action: 'check', amount: 0, to: 0, allIn: false, gesture: 'tap_felt', source: 'model', latencyMs: 9999 });
    add({ type: 'hand_ended', net: [200, -200], stacks: [400, 0] });
  }
  return { mode, format: 'paired' as const, players, stack, events };
}

test('net big blinds per 100 hands', () => {
  // +8 chips over a pair is 4 big blinds in 2 hands, or 200 bb/100.
  assert.equal(score([8 / 2 / 2]).net, 200);
  assert.equal(score([]).net, null);
});

test('the range appears only with enough pairs, and matches a worked example', () => {
  assert.equal(score(Array.from({ length: MIN_PAIRS_FOR_RANGE - 1 }, (_, i) => i)).range, null);
  assert.equal(score(new Array(20).fill(1)).range, null, 'no spread, nothing to say');
  // 1..10: mean 5.5, sd 3.02765, se 0.957427, t(9) 2.262 → 5.5 ± 2.16570
  const { net, range } = score([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(net, 550);
  assert.ok(Math.abs(range!.low - 333.43) < 0.01 && Math.abs(range!.high - 766.57) < 0.01, JSON.stringify(range));
});

test('critical values between table rows', () => {
  for (const [df, t] of [[1, 12.706], [9, 2.262], [30, 2.042], [50, 2.009], [80, 1.99], [100, 1.984], [500, 1.965]]) {
    assert.ok(Math.abs(tCritical(df) - t) < 0.0015, `t(${df}) = ${tCritical(df)}`);
  }
});

const Q = 'qwen2.5:1.5b';
const L = 'llama3.2:1b';

test('modes are never mixed, sides are lined up, and unfinished pairs do not count', () => {
  const { rows } = benchmark([
    pairsOnly('poker', { A: Q, B: L }, [4, 8], true),
    pairsOnly('poker', { A: L, B: Q }, [-12]), // the llama lost 12 from side A, so the quail won 12
    pairsOnly('tells', { A: Q, B: L }, [-40]),
    pairsOnly('poker', { A: 'baseline', B: L }, [20]),
    pairsOnly('poker', { A: 'baseline', B: Q }, [], true),
    pairsOnly('poker', { A: 'baseline', B: 'cardsharp' }, [30, 30]), // a demonstration, not a result
  ]);
  assert.deepEqual(rows.map((r) => [r.mode, r.players.A, r.players.B, r.pairs, r.hands, r.netBbPer100]), [
    ['poker', Q, L, 3, 6, 200],
    ['poker', L, 'baseline', 1, 2, -500],
    ['tells', Q, L, 1, 2, -1000],
  ]);
  assert.equal(rows[0].matches, 2);
  assert.deepEqual(rows[0].pairResults, [1, 2, 3]);
  assert.deepEqual([rows[0].tally.A.decisions, rows[0].tally.B.decisions], [4, 2], 'only decisions from completed pairs');
  assert.equal(rows[0].tally.B.medianMs, 100);
});

test('deep and short stacks are scored apart, with the standard number of chips first', () => {
  const { rows } = benchmark([
    pairsOnly('poker', { A: Q, B: L }, [40], false, 1000),
    pairsOnly('poker', { A: Q, B: 'baseline' }, [4]),
    pairsOnly('poker', { A: Q, B: L }, [-2, 6], false, 50),
    pairsOnly('poker', { A: L, B: Q }, [16], false, 50),
    pairsOnly('poker', { A: Q, B: L }, [12]),
    pairsOnly('tells', { A: Q, B: L }, [4], false, 50),
  ]);
  assert.deepEqual(rows.map((r) => [r.mode, r.stack, r.players.B, r.matches, r.pairs, r.netBbPer100]), [
    ['poker', 200, L, 1, 1, 300], ['poker', 200, 'baseline', 1, 1, 100],
    ['poker', 50, L, 2, 3, -100], ['poker', 1000, L, 1, 1, 1000], ['tells', 50, L, 1, 1, 100],
  ]);
});

test('quantiles interpolate', () => {
  assert.equal(quantile([10, 20, 30, 40], 0.5), 25);
  assert.equal(quantile([], 0.5), null);
});
