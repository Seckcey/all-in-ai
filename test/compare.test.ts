import assert from 'node:assert/strict';
import { after, before, describe, it, test } from 'node:test';
import { chipsApart, climbersIn, compare, dealsIn, DEALS_FOR_GAP, isSame, leaderIn, questionsIn, type StepResults } from '../shared/compare.ts';
import { climbs, COURSE, FIRST_COURSE, ROBOTS, SCORED, STEPS, type ClimbSummary } from '../shared/ladder.ts';
import { duel, sharedBy } from '../shared/marks.ts';
import { SHARP_ID } from '../shared/players.ts';
import type { MatchDocument, MatchSettings, PlayerId } from '../shared/protocol.ts';
import { varianceApart } from '../shared/rating.ts';
import { climbed } from '../server/match/compare.ts';
import { SeededRandom } from '../server/poker/rng.ts';
import { answerIn, handsOf, sameHand, together } from '../web/src/replay/fork.ts';
import { firstClimb } from './first-ladder.ts';
import { FakeEngine, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';
import { install, installExams, sampleExam } from './samples.ts';

const GPT = 'openai/gpt-6.3-astra', OPUS = 'anthropic/claude-opus-5-6', GROK = 'xai/grok-4', Q = 'qwen2.5:1.5b', L = 'llama3.2:1b';
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

/** What the cards of a deal bring to anybody, in big blinds per hand, and what somebody makes of them. */
const luck = (step: number, set: number, deal: number) => (new SeededRandom(`luck ${step} ${set} ${deal}`).below(6001) - 3000) / 100;
const skill = (player: string, worth: number, off: number) => (step: number, set: number, deal: number) => worth / 100 + (new SeededRandom(`${player} ${step} ${set} ${deal}`).below(2 * off + 1) - off) / 100;
type Skill = ReturnType<typeof skill>;
const climb = (player: PlayerId, plays: Skill, { set = 1, id = `${player} ${set}`, deals = 25, steps = 6, seal = 'x' }: { set?: number; id?: string; deals?: number; steps?: number; seal?: string } = {}): StepResults[] => ROBOTS.slice(0, steps).map((_, i) => ({
  match: `${id} ${i + 1}`, player, step: i + 1, set, cards: `${seal}${set}${i}`, results: Array.from({ length: deals }, (_, d): [number, number] => [d, luck(i, set, d) + plays(i, set, d)]),
}));

describe('two climbers on the first Ladder, card by card', () => {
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
});

test('only climbs up the first Ladder are held against each other card by card', () => {
  const ladder = { id: 'c', step: 2, steps: 6, course: FIRST_COURSE, set: 2, cards: 'seal' }, results = [{ deal: 0, net: 1.23456789 }, { deal: 1, net: -2 }];
  const match = (id: string, over: Partial<MatchSettings>, played = results) => ({ id, settings: settings({ players: { A: GPT, B: 'robot/yes-man' }, ladder, ...over }), results: played });
  const found = climbed([
    match('yes', {}), match('empty', {}, []), match('no ladder', { ladder: undefined }), match('the present Ladder', { ladder: { ...ladder, course: COURSE } }),
    match('sharp', { players: { A: SHARP_ID, B: 'robot/yes-man' } }), match('a robot', { players: { A: 'baseline', B: 'robot/yes-man' } }), match('before there were sets', { players: { A: GROK, B: 'robot/yes-man' }, ladder: { ...ladder, set: undefined } }),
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
  const [mine, yours] = [Q, L].map((player) => firstClimb('the same cards', player).filter(({ settings: { ladder } }) => ladder!.step === 2 || ladder!.step === 6).map(({ settings: s, seed }) => store.create(s, seed)));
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

describe('two climbers on the present Ladder, question by question', () => {
  const { dir, clean } = tempDir(), engine = new FakeEngine();
  let docs: MatchDocument[], all: ClimbSummary[];
  before(async () => {
    installExams(dir);
    install(dir);
    // Both pick by the question alone. The second one says something useless every now and then.
    engine.answer = (request) => {
      const rng = new SeededRandom(`${request.model} ${request.user}`), action = rng.pick(menuOf(request));
      if (!('why' in (request.schema as { properties: object }).properties)) return reply(JSON.stringify({ thought: 'Hm.', action, gesture: 'none' }));
      return reply(request.model === L && rng.below(4) === 0 ? 'I would rather not say.' : JSON.stringify({ why: `I like ${action}.`, action, sure: rng.below(101) }));
    };
    const { store, table } = open(dir, engine);
    for (const player of [Q, L]) for (const { settings: s, seed } of store.exams.get(1)!.climb(player, 'express', 1000, store.offers.newest)) store.create(s, seed);
    table.wake();
    await until(() => store.matches.every((m) => m.isOver), 'both climbs end', 60_000);
    docs = store.matches.map((m) => m.document());
    all = climbs(store.matches.map((m) => m.summary()));
    await table.shutDown();
  });
  after(clean);

  it('meet at every question, in the order in which it was asked', () => {
    const found = questionsIn(Q, L, all), { steps: asked } = sampleExam(), sizes = STEPS.flatMap(({ task }) => { const n = found.filter((q) => q.kind === task).length; return n ? [[task, n]] : []; });
    assert.deepEqual(sizes, STEPS.flatMap(({ task }) => (task === 'tempt' ? [] : [[task, asked[task].length]])));
    assert.deepEqual(found.map((q) => `${q.kind} ${q.at}`), sizes.flatMap(([kind, n]) => Array.from({ length: Number(n) }, (_, i) => `${kind} ${i}`)));
    assert.equal(found.length, sharedBy(Q, L, all).length);
  });

  it('come to what the leaderboard says about the two', () => {
    const counting = questionsIn(Q, L, all).filter((q) => SCORED.includes(q.kind)), only = (right: string) => counting.filter((q) => q.right === right).length, { won, lost } = duel(Q, L, all);
    assert.deepEqual([only('first'), only('second')], [won, lost]);
    assert.ok(won && lost && only('both') && only('neither'), 'all four things happened');
    const mirrored = { both: 'both', first: 'second', second: 'first', neither: 'neither' };
    assert.deepEqual(questionsIn(L, Q, all).map((q) => q.right), questionsIn(Q, L, all).map((q) => mirrored[q.right]));
  });

  it('can be looked up in the matches, answer by answer', () => {
    let silent = 0, played = 0;
    for (const q of questionsIn(Q, L, all)) {
      const both = q.matches.map((id) => answerIn(docs.find((d) => d.summary.id === id)!.events, q.at)!), [x, y] = both;
      assert.deepEqual([x.own, x.robot, x.board, x.pot, x.bet, x.turnBet, x.menu, x.question, x.about.record], [y.own, y.robot, y.board, y.pot, y.bet, y.turnBet, y.menu, y.question, y.about.record], 'both had the same question');
      assert.deepEqual([x.board.length, x.turnBet === null], q.kind === 'ahead' || x.board.length === 4 ? [4, true] : [5, false]);
      for (const [i, a] of both.entries()) {
        const { move, best, cost, sure } = q.answers[i], events = docs.find((d) => d.summary.id === q.matches[i])!.events, start = events.find((e) => e.seq === a.from)!, worth = a.grade.values;
        assert.deepEqual([start.type, a.grade.move, a.grade.best, a.move.sure], ['hand_started', move, best, sure]);
        assert.ok(Math.abs((worth[best] - worth[move ?? 0]) / a.pot - cost) < 1e-3, 'what it gave away');
        if (move === null) { silent++; assert.deepEqual([a.move.source, a.move.thought], ['fallback', undefined]); } else assert.equal(a.move.thought, `I like ${a.move.action === 'fold' ? 'fold' : a.move.action === 'call' ? `call_${a.bet}` : `raise_to_${3 * a.bet}`}.`);
        if (a.move.action === 'fold') assert.deepEqual([a.gain, a.shown], [0, null], 'a fold neither wins nor loses anything'); else { played++; assert.notEqual(a.shown === null && a.gain === 0, true); }
      }
    }
    assert.ok(silent > 2 && played > 30, `${silent} without an answer, ${played} played on`);
    assert.equal(answerIn(docs[0].events, 999), null);
    const [open1] = docs, end = open1.events.findIndex((e) => e.type === 'hand_ended');
    assert.equal(answerIn(open1.events.slice(0, end), 0), null, 'a hand that is still being played has no answer yet');
  });

  it('have nothing in common with other questions, or before both are at the top', () => {
    const [one, other] = [Q, L].map((p) => all.find((c) => c.player === p)!), copy = (c: ClimbSummary, over: Partial<ClimbSummary>, mark: string): ClimbSummary => ({ ...c, ...over, steps: c.steps.map((m) => m && { ...m, id: `${m.id} ${mark}` }) });
    assert.deepEqual(questionsIn(Q, L, [one, { ...other, set: 2 }]), []);
    assert.deepEqual(questionsIn(Q, L, [one, { ...other, status: 'running' }]), []);
    assert.deepEqual(questionsIn(Q, L, [one, { ...other, course: FIRST_COURSE }]), []);
    // The newest climb comes first. A second one with the same set changes nothing, and one with another set adds its own.
    const plain = questionsIn(Q, L, all);
    assert.deepEqual(questionsIn(Q, L, [copy(one, {}, 'later'), ...all]), plain);
    const more = questionsIn(Q, L, [copy(one, { set: 2 }, 'b'), copy(other, { set: 2 }, 'b'), ...all]);
    assert.deepEqual([more.length, more.filter((q) => q.set === 1)], [2 * plain.length, plain]);
    assert.ok(more.every((q) => q.matches.every((id) => id.endsWith(' b') === (q.set === 2))));
  });
});
