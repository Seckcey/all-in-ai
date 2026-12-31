import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import { cardsOf, chipsApart, climbersIn, compare, dealsIn, DEALS_FOR_GAP, isSame, leaderIn, type StepResults } from '../shared/compare.ts';
import { COURSE, ROBOTS } from '../shared/ladder.ts';
import { SHARP_ID } from '../shared/players.ts';
import type { MatchSettings, PlayerId } from '../shared/protocol.ts';
import { varianceApart } from '../shared/rating.ts';
import { climbed } from '../server/match/compare.ts';
import { Course } from '../server/match/course.ts';
import { leaderboard, type MatchForLeaderboard } from '../server/match/leaderboard.ts';
import { SeededRandom } from '../server/poker/rng.ts';
import { handsOf, sameHand, together } from '../web/src/replay/fork.ts';
import { FakeEngine, finalWith, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';

const GPT = 'openai/gpt-6.3-astra', OPUS = 'anthropic/claude-opus-5-6', GROK = 'xai/grok-4', Q = 'qwen2.5:1.5b', L = 'llama3.2:1b';
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

/** What the cards of a deal bring to anybody, in big blinds per hand, and what somebody makes of them. */
const luck = (step: number, set: number, deal: number) => (new SeededRandom(`luck ${step} ${set} ${deal}`).below(6001) - 3000) / 100;
const skill = (player: string, worth: number, off: number) => (step: number, set: number, deal: number) => worth / 100 + (new SeededRandom(`${player} ${step} ${set} ${deal}`).below(2 * off + 1) - off) / 100;
type Skill = ReturnType<typeof skill>;
const climb = (player: PlayerId, plays: Skill, { set = 1, id = `${player} ${set}`, deals = 25, steps = 6, seal = 'x' }: { set?: number; id?: string; deals?: number; steps?: number; seal?: string } = {}): StepResults[] => ROBOTS.slice(0, steps).map((_, i) => ({
  match: `${id} ${i + 1}`, player, step: i + 1, set, cards: `${seal}${set}${i}`, results: Array.from({ length: deals }, (_, d): [number, number] => [d, luck(i, set, d) + plays(i, set, d)]),
}));
/** The same climbs, the way the leaderboard gets them. */
const asMatches = (steps: readonly StepResults[]): MatchForLeaderboard[] => steps.map((s) => ({
  settings: settings({ players: { A: s.player, B: ROBOTS[s.step - 1].id }, ladder: { id: s.match.slice(0, -2), step: s.step, steps: 6, course: COURSE, set: s.set, cards: s.cards } }),
  results: s.results.map(([deal, net]) => ({ deal, net })), tally: { A: { fouls: 0 }, B: { fouls: 0 } },
}));

describe('two climbers, card by card', () => {
  const good = skill('good', 300, 400), fair = skill('fair', 100, 400);

  it('have the luck they shared taken out', () => {
    const { gap, apart, over, robots } = compare([...climb(GPT, good), ...climb(OPUS, fair)], GPT, OPUS);
    assert.deepEqual([over, robots.map((r) => r.deals.length)], [6, Array(6).fill(25)]);
    near(gap!.lead, 200, 60);
    assert.ok(gap!.margin < apart! / 2, `${gap!.margin} instead of ${apart}`);
    assert.deepEqual([leaderIn(gap), Math.abs(gap!.lead) > apart!], [0, false], 'with cards of their own nobody could have told');
  });

  it('read the same whoever is asked about first', () => {
    const steps = [...climb(GPT, good), ...climb(OPUS, fair)], one = compare(steps, GPT, OPUS), other = compare(steps, OPUS, GPT);
    near(one.gap!.lead, -other.gap!.lead);
    near(one.gap!.margin, other.gap!.margin);
    assert.deepEqual([leaderIn(one.gap), leaderIn(other.gap)], [0, 1]);
    assert.deepEqual(dealsIn(one).map((d) => [...d.nets].reverse()), dealsIn(other).map((d) => d.nets));
    assert.deepEqual(dealsIn(one)[30].matches, [`${GPT} 1 2`, `${OPUS} 1 2`]);
  });

  it('are only held against each other where the cards were the same', () => {
    const steps = [...climb(GPT, good), ...climb(GPT, good, { set: 2 }), ...climb(OPUS, fair, { set: 2 }), ...climb(OPUS, fair, { set: 3 })], found = compare(steps, GPT, OPUS);
    assert.deepEqual([dealsIn(found).length, new Set(dealsIn(found).map((d) => d.set))], [150, new Set([2])]);
    // The same set of a course with other cards goes by another seal.
    const other = compare([...climb(GPT, good), ...climb(OPUS, fair, { seal: 'y' })], GPT, OPUS);
    assert.deepEqual([dealsIn(other), other.over, other.gap, other.apart], [[], 0, null, null]);
    assert.notEqual(cardsOf({ cards: 'x' }, 3), cardsOf({ cards: 'x', set: 2 }, 3));
    assert.equal(cardsOf({ cards: 'x' }, 3), cardsOf({ cards: 'x', set: 1 }, 3), 'climbs from before there were sets had the first one');
  });

  it('count a robot once there are enough deals against it', () => {
    const under = climb(OPUS, fair, { steps: 3 }).map((s) => (s.step === 3 ? { ...s, results: s.results.slice(0, DEALS_FOR_GAP - 1) } : s));
    const found = compare([...climb(GPT, good), ...under], GPT, OPUS);
    assert.deepEqual([found.over, found.robots.map((r) => r.gap !== null), found.robots.map((r) => r.deals.length)], [2, [true, true, false, false, false, false], [25, 25, 9, 0, 0, 0]]);
    near(found.gap!.lead, (found.robots[0].gap!.lead + found.robots[1].gap!.lead) / 2);
    near(found.gap!.margin, Math.hypot(found.robots[0].gap!.margin, found.robots[1].gap!.margin) / 2);
    assert.equal(compare([...climb(GPT, good), ...under.slice(2)], GPT, OPUS).gap, null);
  });

  it('get the average of a deal they had more than once', () => {
    const plain = (worth: number): Skill => () => worth / 100;
    const [d] = dealsIn(compare([...climb(GPT, plain(100), { id: 'early', deals: 5, steps: 1 }), ...climb(GPT, plain(300), { id: 'again' }), ...climb(OPUS, plain(50))], GPT, OPUS));
    assert.deepEqual([d.looks, d.matches], [[2, 1], ['again 1', `${OPUS} 1 1`]]);
    near(d.nets[0] - d.nets[1], 1.5);
    near(chipsApart(d), 6);
  });

  it('are never told apart for certain just because they did the same', () => {
    const twins = compare([...climb(GPT, good), ...climb(OPUS, good)], GPT, OPUS);
    assert.ok(dealsIn(twins).every(isSame));
    assert.deepEqual([twins.gap!.lead, leaderIn(twins.gap)], [0, null]);
    assert.ok(twins.gap!.margin > 15 && twins.gap!.margin < 60, String(twins.gap!.margin));
    // One deal in all of a step is no proof either, however much it brought.
    assert.ok(varianceApart([90, ...Array(24).fill(0)]) > varianceApart(Array(25).fill(0)));
    assert.equal(leaderIn(compare([...climb(GPT, (i, s, d) => good(i, s, d) + (d === 7 && i === 2 ? 90 : 0)), ...climb(OPUS, good)], GPT, OPUS).gap), null);
  });

  it('come out the way the leaderboard puts them', () => {
    let sure = 0;
    for (let n = 0; n < 24; n++) {
      const steps = [...climb(GPT, skill(`one ${n}`, 200 + n * 8, 700)), ...climb(OPUS, skill(`two ${n}`, 200, 700))], { gap } = compare(steps, GPT, OPUS), { players } = leaderboard(asMatches(steps));
      const [p, q] = [GPT, OPUS].map((id) => players.find((x) => x.player === id)!), leader = leaderIn(gap);
      near(gap!.lead, p.rating - q.rating);
      assert.deepEqual([p.places, q.places], leader === null ? [[1, 2], [1, 2]] : leader ? [[2, 2], [1, 1]] : [[1, 1], [2, 2]]);
      if (leader !== null) sure++;
    }
    assert.ok(sure > 4 && sure < 24, `${sure} of 24 pairs were told apart`);
  });
});

test('only climbs that count are held against each other', () => {
  const ladder = { id: 'c', step: 2, steps: 6, course: COURSE, set: 2, cards: 'seal' }, results = [{ deal: 0, net: 1.23456789 }, { deal: 1, net: -2 }];
  const match = (id: string, over: Partial<MatchSettings>, played = results) => ({ id, settings: settings({ players: { A: GPT, B: 'robot/yes-man' }, ladder, ...over }), results: played });
  const found = climbed([
    match('yes', {}), match('empty', {}, []), match('no ladder', { ladder: undefined }), match('older robots', { ladder: { ...ladder, course: COURSE + 1 } }), match('questions', { guess: true }),
    match('final', finalWith(200)), match('sharp', { players: { A: SHARP_ID, B: 'robot/yes-man' } }), match('a robot', { players: { A: 'baseline', B: 'robot/yes-man' } }), match('before there were sets', { players: { A: GROK, B: 'robot/yes-man' }, ladder: { ...ladder, set: undefined } }),
  ]);
  assert.deepEqual(found, [
    { match: 'yes', player: GPT, step: 2, set: 2, cards: 'seal', results: [[0, 1.23457], [1, -2]] },
    { match: 'before there were sets', player: GROK, step: 2, set: 1, cards: 'seal', results: [[0, 1.23457], [1, -2]] },
  ]);
  assert.deepEqual(climbersIn(found), [GPT, GROK]);
});

test('two climbs part at a move of a climber, and never at one of the robot', async () => {
  const { dir, clean } = tempDir(), engine = new FakeEngine();
  // Both pick by the situation alone, but now and then the second one has a mind of its own.
  engine.answer = (request) => {
    const own = request.model === L && new SeededRandom(`mood ${request.user}`).below(5) === 0;
    return reply(JSON.stringify({ thought: 'Hm.', action: new SeededRandom(`${own ? 'own' : 'both'} ${request.user}`).pick(menuOf(request)), gesture: 'none' }));
  };
  const { store, table } = open(dir, engine);
  // The Yes-man and the Reader: one who never thinks, and one who looks at everything that happened before.
  const [mine, yours] = [Q, L].map((player) => new Course(dir).climb(player, 1, 'express', 1000).filter(({ settings: { ladder } }) => ladder!.step === 2 || ladder!.step === 6).map(({ settings: s, seed }) => store.create(s, seed)));
  table.wake();
  await until(() => [...mine, ...yours].every((m) => m.isOver), 'all four steps end', 60_000);
  let same = 0, parted = 0;
  for (const [i, match] of mine.entries()) {
    const { deals } = compare(climbed([match, yours[i]].map((m) => ({ id: m.id, settings: m.settings, results: m.results() }))), Q, L).robots[match.settings.ladder!.step - 1];
    assert.equal(deals.length, 25);
    for (const d of deals) {
      const [a, b] = [match, yours[i]].map((m) => handsOf(m.events, m.settings.stack, d.deal));
      assert.deepEqual([a.map((h) => h.leg), b.map((h) => h.leg)], [[0, 1], [0, 1]]);
      assert.deepEqual([a[0].own, a[0].robot], [a[1].robot, a[1].own], 'the swapped hand has the cards the other way round');
      for (const leg of [0, 1]) {
        const [x, y] = [a[leg], b[leg]], at = together(x, y);
        assert.deepEqual([x.own, x.robot, match.events[x.from].type], [y.own, y.robot, 'hand_started']);
        if (sameHand(x, y)) { same++; assert.equal(x.net, y.net); continue; }
        parted++;
        assert.ok([x, y].every(({ steps }) => { const s = steps[at]; return s.type === 'move' && s.own; }), 'whatever differs began with a move of one of the two');
      }
      if (a.every((h, leg) => sameHand(h, b[leg]))) assert.ok(isSame(d), 'two who did the same got the same');
    }
  }
  assert.ok(same > 10 && parted > 10, `${same} hands alike, ${parted} not`);
  await table.shutDown();
  clean();
});
