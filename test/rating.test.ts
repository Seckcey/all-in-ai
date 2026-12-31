import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import { COURSE, ROBOTS } from '../shared/ladder.ts';
import type { MatchSettings, PlayerId } from '../shared/protocol.ts';
import { DEALS_FOR_RATING, MARGIN_FOR_PLACE, PRACTICE, rate, type Meeting } from '../shared/rating.ts';
import { solve } from '../shared/matrix.ts';
import { counts, leaderboard, type MatchForLeaderboard } from '../server/match/leaderboard.ts';
import { finalWith, settings } from './helpers.ts';

const GPT = 'openai/gpt-6.3-astra', OPUS = 'anthropic/claude-opus-4-5', GROK = 'xai/grok-4', GEMINI = 'google/gemini-3-pro';
/** So many deals that average out at `mean` big blinds per 100 hands, each of them `off` above or below it. */
const deals = (mean: number, n: number, off = 800): number[] => Array.from({ length: n }, (_, i) => (mean + (n % 2 && i === n - 1 ? 0 : i % 2 ? off : -off)) / 100);
const climb = (player: PlayerId, steps: number[], n = 25): Meeting[] => ROBOTS.map((r, i) => ({ a: player, b: r.id, deals: deals(steps[i], n) }));
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const of = (board: ReturnType<typeof rate>, player: PlayerId) => board.find((r) => r.player === player)!;

describe('a rating', () => {
  it('has a scale that fits the robots there are now', () => {
    assert.equal(PRACTICE.course, COURSE, 'the robots changed, so the practice games have to be played again');
    for (const table of [PRACTICE.robots, PRACTICE.harder]) {
      assert.deepEqual(Object.keys(table).sort(), ROBOTS.map((r) => r.id).sort());
      near(Object.values(table).reduce((a, b) => a + b, 0), 0);
    }
  });

  it('is the plain average of the six steps after a climb', () => {
    const steps = [500, 300, 40, -20, -150, -190], [r] = rate(climb(GPT, steps));
    near(r.rating, steps.reduce((a, b) => a + b, 0) / 6);
    assert.deepEqual(r.places, [1, 1]);
    // Nothing is left to chance about style, so only the cards make up the margin.
    const alone = rate(climb(GPT, steps), { ...PRACTICE, style: 5000 })[0];
    near(alone.margin, r.margin, 0.01);
    assert.ok(r.margin > 80 && r.margin < 170, String(r.margin));
    const reckless = rate(ROBOTS.map((r) => ({ a: GPT, b: r.id, deals: deals(-200, 25, 2300) })))[0];
    assert.ok(reckless.places && reckless.margin < MARGIN_FOR_PLACE, `one climb is enough for a place, whoever climbs: ${reckless.margin}`);
  });

  it('gets surer with more deals, and less sure when they differ more', () => {
    const margin = (n: number, off = 800) => rate(ROBOTS.map((r) => ({ a: GPT, b: r.id, deals: deals(50, n, off) })))[0].margin;
    assert.ok(margin(50) < margin(25) * 0.8 && margin(25) < margin(10) * 0.8);
    assert.ok(margin(25, 2000) > margin(25, 800) * 1.4);
  });

  it('can come from a battle, straight or through others, and is less sure then', () => {
    const board = rate([...climb(GPT, [500, 300, 40, -20, -150, -190]), { a: OPUS, b: GPT, deals: deals(100, 40) }, { a: GROK, b: OPUS, deals: deals(-60, 40) }]);
    near(of(board, OPUS).rating, of(board, GPT).rating + 100);
    near(of(board, GROK).rating, of(board, OPUS).rating - 60);
    assert.ok(of(board, GPT).margin < of(board, OPUS).margin && of(board, OPUS).margin < of(board, GROK).margin);
    const [met] = rate([{ a: GPT, b: 'baseline', deals: deals(-30, 1000) }]);
    near(met.rating, PRACTICE.harder.baseline - 30);
    assert.ok(met.margin > 1.96 * PRACTICE.style * 0.9, 'a thousand deals against one style say little about the others');
  });

  it('reads the same whoever sat on which side', () => {
    const one = rate([...climb(GPT, [500, 300, 40, -20, -150, -190]), { a: OPUS, b: GPT, deals: deals(100, 40) }]);
    const other = rate([...climb(GPT, [500, 300, 40, -20, -150, -190]).map(({ a, b, deals: d }) => ({ a: b, b: a, deals: d.map((x) => -x) })), { a: GPT, b: OPUS, deals: deals(100, 40).map((x) => -x) }]);
    assert.deepEqual(one.map((r) => r.player), other.map((r) => r.player));
    one.forEach((r, i) => { near(r.rating, other[i].rating); near(r.margin, other[i].margin); });
  });

  it('gives places only as sure as they are', () => {
    const apart = rate([...climb(GPT, Array(6).fill(400)), ...climb(OPUS, Array(6).fill(0)), ...climb(GROK, Array(6).fill(-30))]);
    assert.deepEqual(apart.map((r) => [r.player, r.places]), [[GPT, [1, 1]], [OPUS, [2, 3]], [GROK, [2, 3]]]);
  });

  it('is surer about the order of two who had the same cards, and as sure as before about each of them', () => {
    // Both get the same ups and downs from the cards, and the second one always gets a little less out of them.
    const steps = (player: PlayerId, less: number, set?: string): Meeting[] => ROBOTS.map((r, i) => ({ a: player, b: r.id, deals: deals(300, 25, 1500).map((x, d) => x - less - (d % 3) / 2), ...(set && { cards: Array.from({ length: 25 }, (_, d) => `${set} ${i} ${d}`) }) }));
    const own = rate([...steps(GPT, 0, 'one'), ...steps(OPUS, 1, 'two')]), same = rate([...steps(GPT, 0, 'one'), ...steps(OPUS, 1, 'one')]), unsaid = rate([...steps(GPT, 0), ...steps(OPUS, 1)]);
    assert.deepEqual(own.map((r) => [r.player, r.places]), [[GPT, [1, 2]], [OPUS, [1, 2]]]);
    assert.deepEqual(same.map((r) => [r.player, r.places]), [[GPT, [1, 1]], [OPUS, [2, 2]]]);
    assert.deepEqual(unsaid, own, 'cards that nobody can tell apart are not taken for the same');
    same.forEach((r, i) => { near(r.rating, own[i].rating); near(r.margin, own[i].margin); });
    // Half of the cards in common is worth something, but less.
    const half = rate([...steps(GPT, 0, 'one'), ...steps(OPUS, 0.6, 'one').map((m) => ({ ...m, cards: m.cards!.map((c, d) => (d < 12 ? c : `other ${c}`)) }))]);
    assert.deepEqual([half[0].places, rate([...steps(GPT, 0, 'one'), ...steps(OPUS, 0.6, 'one')])[0].places], [[1, 2], [1, 1]]);
    // The same cards against each other's opposite numbers in a battle are nothing of the kind.
    const met = (cards?: string[]) => rate([...steps(GPT, 0, 'one'), { a: OPUS, b: GPT, deals: deals(100, 25), cards }]);
    assert.deepEqual(met(Array.from({ length: 25 }, (_, d) => `one 0 ${d}`)), met());
  });

  it('keeps a lucky start off the top', () => {
    const board = rate([...climb(GPT, Array(6).fill(100)), { a: OPUS, b: 'baseline', deals: deals(900, 10) }]);
    assert.deepEqual(board.map((r) => [r.player, r.places]), [[GPT, [1, 1]], [OPUS, null]]);
    assert.ok(of(board, OPUS).rating > of(board, GPT).rating && of(board, OPUS).margin > MARGIN_FOR_PLACE);
  });

  it('is only for players who have played enough and are linked to the robots', () => {
    const few = { a: GPT, b: 'baseline', deals: deals(0, DEALS_FOR_RATING - 1) };
    assert.deepEqual(rate([]), []);
    assert.deepEqual(rate([few]), []);
    assert.deepEqual(rate([{ a: GPT, b: OPUS, deals: deals(100, 200) }]), []);
    // Somebody without a rating is no bridge to anybody else either.
    assert.deepEqual(rate([few, { a: 'baseline', b: GROK, deals: deals(0, 20) }, { a: GEMINI, b: OPUS, deals: deals(50, 20) }]).map((r) => r.player), [GROK]);
  });

  it('solves its equations', () => {
    const M = [[4, 1, 0.5], [1, 3, -1], [0.5, -1, 5]], X = [[1, -2], [0.5, 3], [2, 0]];
    solve(M, M.map((row) => [0, 1].map((c) => row.reduce((sum, m, k) => sum + m * X[k][c], 0)))).forEach((row, i) => row.forEach((x, c) => near(x, X[i][c])));
  });
});

const match = (over: Partial<MatchSettings>, nets: number[], fouls = 0): MatchForLeaderboard => ({ settings: settings(over), results: nets.map((net, deal) => ({ deal, net })), tally: { A: { fouls }, B: { fouls: 0 } } });
const step = (id: string, player: PlayerId, i: number, nets: number[], set?: number) => match({ players: { A: player, B: ROBOTS[i].id }, ladder: { id, step: i + 1, steps: 6, course: COURSE, ...(set && { set }), cards: 'x' } }, nets);

test('the leaderboard only counts one and the same game', () => {
  const players = { A: GPT, B: 'baseline' }, ladder = { id: 'x', step: 1, steps: 6, course: COURSE, cards: 'x' };
  assert.ok(counts(settings({ players })) && counts(settings({ players, ladder })));
  for (const other of [{ mode: 'tells' }, { stack: 100 }, { guess: true }, finalWith(200), { players: { A: GPT, B: 'cardsharp' } }, { ladder: { ...ladder, course: COURSE + 1 } }] as Partial<MatchSettings>[]) {
    assert.equal(counts(settings({ players, ...other })), false, JSON.stringify(other));
  }
});

test('the leaderboard is fed by both modes', () => {
  const six = (id: string, player: PlayerId, mean: number, set?: number) => ROBOTS.map((_, i) => step(id, player, i, deals(mean, 25), set));
  const first = [...six('one', GPT, 200), match({ players: { A: GPT, B: OPUS } }, deals(150, 40), 2), match({ players: { A: OPUS, B: 'baseline' }, mode: 'tells' }, deals(0, 40), 5)];
  const { players, waiting } = leaderboard([...first, match({ players: { A: GEMINI, B: GROK } }, deals(0, 12)), match({ players: { A: 'qwen2.5:1.5b', B: GPT } }, deals(0, 4))]);
  assert.deepEqual(players.map((p) => [p.player, p.deals, p.climbs, p.battles, p.fouls, Math.round(p.rating)]), [[GPT, 194, 1, 2, 2, 200], [OPUS, 40, 0, 1, 0, 50]]);
  assert.deepEqual(waiting, [
    { player: GEMINI, deals: 12, climbs: 0, battles: 1, fouls: 0, why: 'unlinked' }, { player: GROK, deals: 12, climbs: 0, battles: 1, fouls: 0, why: 'unlinked' }, { player: 'qwen2.5:1.5b', deals: 4, climbs: 0, battles: 1, fouls: 0, why: 'few' },
  ]);

  // Two climbs that come out nearly the same share the first place, and the site hears what it would take to change that.
  const [tie, ...others] = leaderboard([...six('one', GPT, 200), ...six('two', OPUS, 180)]).ties;
  assert.deepEqual([others.length, tie.place, tie.players], [0, 1, [GPT, OPUS]]);
  assert.ok(tie.climbs && tie.climbs > 1 && tie.chances.every((c) => c === Number(c.toFixed(3))), JSON.stringify(tie));

  // The same cards once more say more about the player, but not as much as new cards would.
  const again = leaderboard([...first, ...six('two', GPT, 200)]).players.find((p) => p.player === GPT)!, before = players.find((p) => p.player === GPT)!;
  assert.deepEqual([again.climbs, again.deals], [2, 340]);
  near(again.margin, leaderboard(first).players.find((p) => p.player === GPT)!.margin);
  near(again.rating, before.rating, 0.5);

  // An extra climb with new cards counts in full. That is what it is for.
  const alone = (...climbs: MatchForLeaderboard[][]) => leaderboard(climbs.flat()).players[0], one = alone(six('one', GPT, 200)), two = alone(six('one', GPT, 200), six('two', GPT, 100, 2));
  assert.deepEqual([two.climbs, two.deals], [2, 300]);
  near(two.rating, 150, 0.5);
  assert.ok(two.margin < one.margin * 0.8, `${two.margin} after ${one.margin}`);
  assert.ok(alone(six('one', GPT, 200), six('two', GPT, 100, 2), six('three', GPT, 150, 3)).margin < two.margin * 0.9);
  // Climbs that do not say which set they had are climbs with the first, and a set that is taken again is still the same set.
  assert.deepEqual(alone(six('one', GPT, 200), six('two', GPT, 100, 1)), alone(six('one', GPT, 200, 1), six('two', GPT, 100, 1)));
  near(alone(six('one', GPT, 200), six('two', GPT, 100, 2), six('three', GPT, 100, 2)).margin, two.margin);
});
