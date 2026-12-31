import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROBOTS } from '../shared/ladder.ts';
import type { PlayerId } from '../shared/protocol.ts';
import { measure, SURE, type Meeting } from '../shared/rating.ts';
import { chancesToSettle, climbsToSettle, MOST_CLIMBS } from '../shared/ties.ts';
import { chanceFrom } from '../web/src/art/hills.ts';

const [A, B, C, D, E] = ['openai/gpt-6.3-astra', 'anthropic/claude-opus-4-5', 'xai/grok-4', 'google/gemini-3-pro', 'llama3.2:1b'];
const deals = (mean: number, n: number, off = 800): number[] => Array.from({ length: n }, (_, i) => (mean + (n % 2 && i === n - 1 ? 0 : i % 2 ? off : -off)) / 100);
const climb = (player: PlayerId, mean: number, n = 25, off?: number): Meeting[] => ROBOTS.map((r) => ({ a: player, b: r.id, deals: deals(mean, n, off) }));
const near = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** Two whose ratings are each off by `se`, and by `climb` after a single climb. */
const pair = (gap: number, se: number, one = se) => chancesToSettle([gap, 0], [[se ** 2, 0], [0, se ** 2]], [[one ** 2, 0], [0, one ** 2]], SURE);

describe('ties', () => {
  it('put those on one place whom luck could still have put in this order', () => {
    const { players, ties } = measure([...climb(A, 400), ...climb(B, 20), ...climb(C, 0), ...climb(D, -400)]);
    assert.deepEqual(players.map((p) => [p.player, p.places![0], p.tied]), [[A, 1, []], [B, 2, [C]], [C, 2, [B]], [D, 4, []]]);
    assert.deepEqual(ties.map((t) => [t.place, t.players]), [[2, [B, C]]]);
    assert.deepEqual(measure([]), { players: [], ties: [] });
    assert.deepEqual(measure(climb(A, 400)).ties, [], 'nobody is tied alone');
  });

  it('do not pretend that everybody ties with everybody', () => {
    // The first and the last can be told apart, but neither of them from the one in between.
    const { players, ties } = measure([...climb(A, 130), ...climb(B, 0), ...climb(C, -130)]);
    assert.deepEqual(players.map((p) => [p.player, p.places, p.tied]), [[A, [1, 2], [B]], [B, [1, 3], [A, C]], [C, [2, 3], [B]]]);
    assert.deepEqual(ties.map((t) => [t.place, t.players]), [[1, [A, B]]]);
  });

  it('leave out whoever has no place yet', () => {
    const { players, ties } = measure([...climb(A, 100), { a: B, b: 'baseline', deals: deals(100, 10) }]);
    assert.deepEqual(players.map((p) => [p.player, p.places, p.tied]), [[A, [1, 1], []], [B, null, []]]);
    assert.deepEqual(ties, []);
  });

  it('never leave one name on top that somebody else could still take the place of', () => {
    const chance = chanceFrom(5), luck = () => (chance() + chance() + chance() - 1.5) * 2;
    let alone = 0, shared = 0;
    for (let board = 0; board < 120; board++) {
      const cards = Array.from({ length: 6 * 60 }, luck);
      const { players, ties } = measure([A, B, C, D, E].flatMap((player) => {
        const skill = luck() * 150, alike = chance(), n = 10 + Math.floor(chance() * 50), from = Math.floor(chance() * (60 - n));
        return ROBOTS.map((r, i): Meeting => ({ a: player, b: r.id, cards: Array.from({ length: n }, (_, d) => `${i} ${from + d}`), deals: Array.from({ length: n }, (_, d) => skill / 100 + 12 * (alike * cards[i * 60 + from + d] + (1 - alike) * luck())) }));
      }));
      const top = players.filter((p) => p.places?.[0] === 1), placed = players.filter((p) => p.places);
      assert.equal(top.length > 1, ties.some((t) => t.place === 1));
      if (top.length === 1) { alone++; assert.deepEqual(top[0].tied, []); } else shared++;
      for (const p of placed) for (const id of p.tied) assert.ok(placed.find((q) => q.player === id)!.tied.includes(p.player), 'a tie is one for both');
      placed.slice(1).forEach((p, i) => { const above = placed[i]; assert.ok(above.places![0] < p.places![0] || (above.places![0] === p.places![0] && above.rating >= p.rating), 'the better place comes first, then the better rating'); });
      for (const t of ties) assert.ok(t.players.length > 1 && t.chances.length === MOST_CLIMBS && t.chances.every((c) => c >= 0 && c <= 1));
    }
    assert.ok(alone > 12 && shared > 12, `${alone} and ${shared}`);
  });
});

describe('the climbs a tie still needs', () => {
  it('are worked out right for two', () => {
    // After n more climbs the gap is known better, and it has moved by what was unknown before. The bell curve says how often it is clear by then.
    const below = (z: number) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), tail = (Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI)) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z > 0 ? 1 - tail : tail; };
    for (const gap of [0, 90, 200]) {
      const chances = pair(gap, 70), now = 2 * 70 ** 2;
      for (const n of [1, 3, 9, 20]) {
        const then = now / (1 + n), moves = Math.sqrt(now - then), reach = SURE * Math.sqrt(then);
        near(chances[n - 1], 1 - below((reach - gap) / moves) + below((-reach - gap) / moves), 0.04);
      }
    }
  });

  it('are fewer the further apart two are, and the more a climb says', () => {
    const [level, close, far] = [0, 100, 180].map((gap) => climbsToSettle(pair(gap, 70))!);
    assert.ok(far < close && close < level, `${far}, ${close}, ${level}`);
    assert.ok(climbsToSettle(pair(100, 70, 35))! < close);
  });

  it('are not named when they are more than anybody would play', () => {
    assert.equal(climbsToSettle([0.1, 0.5, 0.7]), 2);
    assert.equal(climbsToSettle([0.1, 0.2, 0.49]), null);
    assert.equal(climbsToSettle(pair(0, 10, 100)), null);
  });

  it('are the same every time, whoever was asked about before', () => {
    const before = pair(60, 70), four = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => (i === j ? 4900 : 1000)));
    chancesToSettle([5, 4, 3, 2], four, four, SURE);
    assert.deepEqual(pair(60, 70), before);
    const meetings = [...climb(A, 20), ...climb(B, 0)];
    assert.deepEqual(measure(meetings).ties, measure(meetings).ties);
  });

  it('can be worked out for two who always did the same', () => {
    const same = (player: PlayerId): Meeting[] => ROBOTS.map((r, i) => ({ a: player, b: r.id, deals: deals(50, 25, 1500), cards: Array.from({ length: 25 }, (_, d) => `${i} ${d}`) }));
    const { ties: [tie] } = measure([...same(A), ...same(B), ...same(C)]);
    assert.equal(tie.players.length, 3);
    assert.ok(tie.chances.every((c) => Number.isFinite(c)));
    assert.ok(chancesToSettle([1, 1], [[9, 9], [9, 9]], [[9, 9], [9, 9]], SURE).every((c) => Number.isFinite(c)), 'even if nothing at all is left to luck');
  });
});
