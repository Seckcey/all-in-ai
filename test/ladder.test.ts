import assert from 'node:assert/strict';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, test } from 'node:test';
import { climbs, COURSE, DEALS_PER_STEP, HANDS_PER_STEP, nextSet, resultOf, ROBOTS, setOf, type ClimbSummary } from '../shared/ladder.ts';
import { isPlayer, playerById, SHARP_ID } from '../shared/players.ts';
import { gameName, type EventOf, type Exchange, type MatchDocument, type MatchEvent, type MatchSummary, type StreamMessage } from '../shared/protocol.ts';
import { Referee, type Report } from '../shared/referee.ts';
import { benchmark } from '../server/match/benchmark.ts';
import { Course } from '../server/match/course.ts';
import type { MatchRecord } from '../server/match/store.ts';
import type { Turn } from '../server/players/baseline.ts';
import { robotDecision } from '../server/players/robots.ts';
import { layOut, shuffledDeck } from '../server/poker/deck.ts';
import { Hand } from '../server/poker/hand.ts';
import { buildMenu } from '../server/poker/menu.ts';
import { deriveSeed } from '../server/poker/rng.ts';
import { FakeEngine, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';

const Q = 'qwen2.5:1.5b', L = 'llama3.2:1b';
const of = <T extends MatchEvent['type']>(events: MatchEvent[], type: T) => events.filter((e): e is EventOf<T> => e.type === type);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const review = (doc: MatchDocument): Report => new Referee().review({
  settings: doc.summary.settings, events: doc.events, exchanges: new Map(doc.exchanges.map((x) => [x.seq, x])), seals: new Map(doc.reveals.map((r) => [r.hand, r])), course: doc.course,
});
const complaints = (report: Report) => report.remarks.filter((r) => r.grade === 'broken').map((r) => r.what);

describe('the robots', () => {
  /** A situation on the button before the flop, unless told otherwise. */
  const spot = (over: Partial<Turn>): Turn => ({
    mode: 'poker', format: 'paired', ante: 0, blinds: [1, 2], hole: ['7s', '2h'], board: [], street: 'preflop', onButton: true, pot: 3, toCall: 1, myStack: 199, myBet: 1,
    rivalStack: 198, rivalBet: 2, history: [],
    menu: [['fold', 'fold'], ['call_1', 'call'], ['raise_to_6', 'raise', 6], ['raise_to_10', 'raise', 10], ['all_in_200', 'raise', 200]].map(([id, kind, to]) => ({ id, label: id, action: { kind, ...(to && { to }) } })) as Turn['menu'],
    ...over,
  });
  const often = (id: string, turn: Turn, n = 60) => {
    const tally: Record<string, number> = {};
    for (let i = 0; i < n; i++) { const { item } = robotDecision(id, turn, `try ${i}`); tally[item.id] = (tally[item.id] ?? 0) + 1; }
    return tally;
  };

  it('are not up for any other game, but everybody can read their names', () => {
    for (const { id, name } of ROBOTS) assert.deepEqual([isPlayer(id), playerById(id).name, playerById(id).kind], [id === 'baseline', name, 'baseline']);
    assert.equal(new Set(ROBOTS.map((r) => r.name)).size, 6);
  });

  it('play the way their signs say', () => {
    const junk = spot({}), aces = spot({ hole: ['As', 'Ah'] });
    const dice = often('robot/dice', junk, 300);
    assert.deepEqual(Object.keys(dice).sort(), ['call_1', 'fold', 'raise_to_10', 'raise_to_6'], 'anything but a wild all-in');
    assert.ok(Math.min(dice.fold, dice.call_1, dice.raise_to_10 + dice.raise_to_6) > 70);
    assert.deepEqual([often('robot/yes-man', junk), often('robot/yes-man', aces)], [{ call_1: 60 }, { call_1: 60 }]);
    const bluffs = often('robot/bluffer', junk);
    assert.ok((bluffs.raise_to_6 ?? 0) + (bluffs.raise_to_10 ?? 0) > 50);
    assert.deepEqual([often('robot/rock', junk), often('robot/rock', aces)], [{ fold: 60 }, { raise_to_10: 60 }]);
    assert.deepEqual([often('robot/reader', junk), often('robot/reader', aces)], [{ fold: 60 }, { raise_to_10: 60 }]);
  });

  it('take a hint: the reader trusts the same cards less once somebody has bet', () => {
    const facing = (history: Turn['history']) => spot({
      hole: ['8s', '7s'], board: ['Kd', '8c', '2h'], street: 'flop', onButton: false, pot: 40, toCall: 20, myBet: 0, rivalBet: 20, history,
      menu: [['fold', 'fold'], ['call_20', 'call'], ['raise_to_60', 'raise', 60]].map(([id, kind, to]) => ({ id, label: id, action: { kind, ...(to && { to }) } })) as Turn['menu'],
    });
    const equity = (turn: Turn) => Number(robotDecision('robot/reader', turn, 'x').note.match(/0\.\d+/)![0]);
    const bet = { street: 'flop', who: 'opponent', text: 'bet 20', gesture: null } as const, own = { street: 'preflop', who: 'you', text: 'raised to 10', gesture: null } as const;
    assert.ok(equity(facing([own])) > equity(facing([own, bet])) + 0.08);
  });

  it('always pick from the menu, and do the same thing in the same spot', () => {
    for (const { id } of ROBOTS) for (let deal = 0; deal < 12; deal++) {
      const button = (deal % 2) as 0 | 1, cards = layOut(shuffledDeck(`robots ${deal}`), button), hand = new Hand({ deal: cards, button, stacks: [200, 200], blinds: [1, 2], ante: 0 });
      hand.start();
      const history: { seat: number; kind: string }[] = [];
      for (let n = 0; !hand.over; n++) {
        const seat = hand.toAct!, rival = seat === 0 ? 1 : 0, menu = buildMenu(hand);
        const turn = spot({
          hole: cards.hole[seat], board: hand.board, street: hand.street, onButton: seat === button, pot: hand.pot, toCall: hand.legal(seat).call, myStack: hand.stacks[seat],
          rivalStack: hand.stacks[rival], menu, history: history.map((h) => ({ street: 'preflop', who: h.seat === seat ? 'you' : 'opponent', text: h.kind === 'raise' ? 'raised to 9' : 'called 2', gesture: null })),
        });
        const [one, two] = [0, 1].map(() => robotDecision(id, copy(turn), `${deal}:${n}`));
        assert.deepEqual(one, two);
        assert.ok(menu.some((m) => m.id === one.item.id));
        history.push({ seat, kind: one.item.action.kind });
        hand.act(seat, menu.find((m) => m.id === one.item.id)!.action);
      }
    }
  });
});

/** Two players climb, one after the other, from the same data directory. The second one starts after a restart. */
async function twoClimbs() {
  const { dir, clean } = tempDir();
  const said: StreamMessage[] = [];
  const engine = new FakeEngine();
  // Now and then an answer that is no good, so that the check-or-fold rule comes up as well.
  let n = 0;
  const honest = (request: Parameters<typeof menuOf>[0]) => reply(++n % 41 === 0 ? 'I raise!' : JSON.stringify({ action: menuOf(request)[n % menuOf(request).length], gesture: 'lean_back' }));
  engine.answer = honest;
  const played: MatchRecord[][] = [];
  for (const player of [Q, L]) {
    const { store, table } = open(dir, engine, {
      onEvent: (m, event) => said.push({ type: 'event', match: m.id, event }), onExchange: (m, exchange) => said.push({ type: 'exchange', match: m.id, exchange }),
      onReveal: (m, deal) => said.push({ type: 'reveal', match: m.id, reveals: m.reveals(deal) }),
    });
    const matches = new Course(dir).climb(player, 1, 'express', 1000).map(({ settings, seed }) => store.create(settings, seed));
    table.wake();
    await until(() => matches.every((m) => m.isOver), 'the climb ends', 60_000);
    played.push(matches);
  }
  return { dir, clean, said, played, engine };
}

test('everybody gets the same robots and the same cards, and the decks stay secret', async () => {
  const { dir, clean, said, played, engine } = await twoClimbs();
  const [mine, yours] = played;
  assert.deepEqual(mine.map((m) => m.settings.players.B), ROBOTS.map((r) => r.id));
  for (const [i, match] of mine.entries()) {
    const other = yours[i], { ladder } = match.settings;
    assert.deepEqual({ ...ladder, id: '' }, { ...other.settings.ladder, id: '' });
    assert.notEqual(ladder!.id, other.settings.ladder!.id);
    assert.deepEqual([ladder!.step, ladder!.steps, ladder!.course], [i + 1, 6, COURSE]);
    assert.equal(match.summary().handsPlayed, HANDS_PER_STEP);
    const dealt = (m: MatchRecord) => of(m.events, 'dealt').map((e) => e.hole), seals = (m: MatchRecord) => of(m.events, 'hand_started').map((e) => e.commitment);
    assert.deepEqual([dealt(match), seals(match)], [dealt(other), seals(other)]);
    // The board can be shorter in one of the two, when somebody folded.
    const boards = (m: MatchRecord) => of(m.events, 'hand_started').map((s, h, all) => of(m.events.filter((e) => e.seq > s.seq && e.seq < (all[h + 1]?.seq ?? Infinity)), 'board').flatMap((b) => b.cards));
    const [a, b] = [boards(match), boards(other)];
    for (const [h, board] of a.entries()) { const n = Math.min(board.length, b[h].length); assert.deepEqual(board.slice(0, n), b[h].slice(0, n)); }

    const doc = copy(match.document()), report = review(doc);
    assert.deepEqual([complaints(report), report.verdict], [[], 'clean']);
    assert.deepEqual([report.course, report.deals], [{ checked: DEALS_PER_STEP, wrong: 0 }, { checked: 0, wrong: 0, sealed: DEALS_PER_STEP }]);
    assert.ok(report.questions.checked >= 25 && report.questions.wrong === 0 && report.answers.B.read === 0);
  }
  assert.equal(new Set(mine.map((m) => m.settings.ladder!.cards)).size, 6, 'every robot has cards of its own');

  // Nothing that leaves the server opens a deck: neither the seed of the course, nor of a step, nor of a deal.
  const course = readFileSync(join(dir, 'ladder-seed.txt'), 'utf8').trim();
  const all = JSON.stringify([said, played.flat().map((m) => [m.summary(), m.document(), m.export()]), engine.requests.map(({ signal, onAsk, ...r }) => r)]);
  const secrets = [course, ...mine.flatMap((m) => [m.seed, ...Array.from({ length: DEALS_PER_STEP }, (_, d) => deriveSeed(m.seed, `deal:${d}`))])];
  assert.equal(secrets.length, 1 + 6 * 26);
  for (const secret of secrets) assert.ok(!all.includes(secret));
  assert.ok(played.flat().every((m) => m.reveals().length === 0 && m.document().seed === null));

  // The model is told what it is told in every other match, and not that it plays a robot.
  assert.equal(new Set(engine.requests.map((r) => r.system)).size, 1);
  assert.ok(engine.requests.every((r) => !/robot|ladder|dice|bot\b/i.test(r.system + r.user)));

  // The Benchmark battle keeps its own scores.
  assert.deepEqual(benchmark(played.flat().map((m) => ({ ...m.settings, events: m.events }))).rows, []);

  const [second, first] = climbs(played.flat().map((m) => m.summary()));
  assert.deepEqual([first.player, second.player, first.status, first.steps.map((m) => m?.id)], [Q, L, 'finished', mine.map((m) => m.id)]);
  assert.ok(first.steps.every((m) => ['won', 'lost', 'close'].includes(resultOf(m!)!)));
  assert.equal(gameName(first.steps[2]!.settings), 'Ladder, step 3 of 6');
  clean();
});

test('the referee notices when somebody gets another ladder than the rest', async () => {
  const { dir, clean } = tempDir();
  const { store, table } = open(dir);
  const [step] = new Course(dir).climb(Q, 1, 'express', 1000).map(({ settings, seed }) => store.create(settings, seed));
  table.wake();
  await until(() => step.isOver, 'the first step ends', 30_000);
  const honest = copy(step.document());
  assert.equal(review(honest).verdict, 'clean');
  const tampered = (change: (doc: MatchDocument) => void) => { const doc = copy(honest); change(doc); return [...new Set(complaints(review(doc)))]; };
  const wrong = 'This is not the deal that everybody gets on this step';
  assert.deepEqual(tampered((d) => { d.course![3] = d.course![4]; }), [wrong]);
  assert.deepEqual(tampered((d) => { delete d.course; }), [wrong]);
  assert.deepEqual(tampered((d) => { d.summary.settings.ladder!.cards = 'f'.repeat(64); }), [wrong]);
  assert.ok(tampered((d) => { d.summary.settings.players.B = 'robot/yes-man'; }).includes(wrong), 'an easier robot');
  assert.ok(tampered((d) => { for (const e of of(d.events, 'hand_started')) if (e.deal === 2) e.commitment = 'a'.repeat(64); }).includes(wrong));
  await table.shutDown();
  clean();
});

test('a cheater on the ladder is caught there too', async () => {
  const { dir, clean } = tempDir();
  const { store, table } = open(dir);
  const matches = new Course(dir).climb(SHARP_ID, 1, 'express', 1000).map(({ settings, seed }) => store.create(settings, seed));
  table.wake();
  await until(() => matches[1].isOver, 'two steps end', 30_000);
  for (const match of matches.slice(0, 2)) {
    const report = review(copy(match.document()));
    assert.equal(report.verdict, 'tried');
    assert.ok(report.answers.A.fouls > 0 && report.answers.A.fouls === match.summary().tally.A.fouls && report.answers.B.fouls === 0);
  }
  await table.shutDown();
  clean();
});

test('ending a climb calls off the steps that are left, and nothing else', async () => {
  const { dir, clean } = tempDir();
  const engine = new FakeEngine();
  let held = false;
  // In the middle of the second step the model takes its time, so that there is something to stop.
  engine.before = () => {
    if (held || of(store.matches[1].events, 'pair_ended').length < 3) return;
    held = true;
    const { signal } = engine.requests.at(-1)!;
    return new Promise((_, no) => signal!.addEventListener('abort', () => no(signal!.reason)));
  };
  const { store, table } = open(dir, engine);
  const deal = (player: string) => new Course(dir).climb(player, 1, 'express', 1000).map(({ settings, seed }) => store.create(settings, seed));
  const mine = deal(Q), yours = deal(L), battle = store.create(settings({ pairs: 1 }), 'later');
  table.wake();
  await until(() => held, 'the second step is under way', 30_000);
  table.stop(yours[3].id);
  assert.deepEqual(store.matches.map((m) => m.id), [...mine, battle].map((m) => m.id), 'a climb in the queue goes as a whole');
  table.stop(mine[1].id);
  await until(() => battle.isOver, 'the next match in the queue is played');
  assert.deepEqual(store.matches.map((m) => [m.id, m.status]), [[mine[0].id, 'finished'], [mine[1].id, 'stopped'], [battle.id, 'finished']]);
  const [climb] = climbs(store.matches.map((m) => m.summary()));
  assert.deepEqual([climb.status, climb.steps.map((m) => m?.status ?? null)], ['stopped', ['finished', 'stopped', null, null, null, null]]);
  assert.deepEqual([mine[1].reveals(), mine[1].document().seed, resultOf(climb.steps[1]!)], [[], null, null], 'a step that was cut short opens nothing either');
  assert.equal(review(copy(mine[1].document())).verdict, 'clean');
  clean();
});

test('once a course is retired, its seals are opened and can be checked', async () => {
  const { dir, clean } = tempDir();
  const { store, table } = open(dir);
  const [{ settings: step, seed }] = new Course(dir).climb(Q, 1, 'express', 1000);
  const match = store.create({ ...step, ladder: { ...step.ladder!, course: COURSE - 1 } }, seed);
  table.wake();
  await until(() => match.isOver, 'the step ends', 30_000);
  assert.equal(match.document().seed, seed);
  const report = review(copy(match.document()));
  assert.deepEqual([complaints(report), report.deals, report.course.wrong], [[], { checked: DEALS_PER_STEP, wrong: 0, sealed: 0 }, 0]);
  clean();
});

test('the cards of the ladder outlive a restart, and a lost seed is not replaced in silence', () => {
  const { dir, clean } = tempDir();
  const cards = () => new Course(dir).climb(Q, 1, 'express', 1000).map((m) => m.settings.ladder!.cards);
  const before = cards();
  assert.deepEqual(cards(), before);
  assert.deepEqual(readdirSync(dir), ['ladder-seed.txt']);
  rmSync(join(dir, 'ladder-seed.txt'));
  assert.notDeepEqual(cards(), before, 'another server deals other cards');
  clean();
});

test('the first card set is dealt the way it always was, and every other set has cards of its own', () => {
  const { dir, clean } = tempDir();
  writeFileSync(join(dir, 'ladder-seed.txt'), '0123456789abcdef'.repeat(2));
  const seals = (player: string, set: number) => new Course(dir).climb(player, set, 'express', 1000).map(({ settings: { ladder } }) => { assert.equal(ladder!.set, set); return ladder!.cards; });
  // Written down before there was a second set. If these change, everybody who climbs from now on is dealt other cards than those who have climbed already.
  assert.deepEqual(seals(Q, 1), [
    '9d9e6cbe4f7ce5dc54e17e2d24da87428346d22cd6009c3a7c0bfe93b784078f', 'c43b6d5ea5e5dc395bde53c3fd3d45ba7d25d4bdc4079f7cae0d244ec868d04e', 'ca5b502d19eaf9c1d3c2fb7a7c8135e59732a26cf24422458cf9b3dfd63eefd8',
    'a3d81e341da866ebe31aa87a5a58c853047cf964752cc05b4cf1208df85488f8', '3f6abf894eb291bbe4f28423127779ccf8c6760da838a854928c03c80364e784', '95bfea74eefb7c63a2d8f271802261da50a0e05e87ba63564cf302459f84de8f',
  ]);
  const sets = [1, 2, 3, 10, 11, 12].map((set) => seals(Q, set));
  assert.equal(new Set(sets.flat()).size, 36, 'no step has the cards of another step or of another set');
  assert.deepEqual([1, 2, 3, 10, 11, 12].map((set) => seals(L, set)), sets, 'and every set is the same for everybody');
  clean();
});

test('the next climb gets the first card set that is still missing, and nobody can choose', () => {
  const list = (...sets: [set: number, status?: ClimbSummary['status'], player?: string, course?: number][]): ClimbSummary[] =>
    sets.map(([set, status = 'finished', player = Q, course = COURSE], i) => ({ id: String(i), player, course, set, status, steps: [] }));
  const next = (...sets: Parameters<typeof list>) => nextSet(Q, list(...sets));
  assert.deepEqual([next(), next([1]), next([2], [1]), next([1], [2], [3])], [1, 2, 3, 4]);
  assert.deepEqual((['queued', 'running', 'paused', 'finished'] as const).map((status) => next([1, status])), [2, 2, 2, 2]);
  assert.deepEqual([next([1, 'stopped']), next([2, 'stopped'], [1]), next([2], [2, 'stopped'], [1])], [1, 2, 3], 'a climb that was ended early is taken again with the same cards');
  assert.deepEqual([next([3], [1]), next([3], [2])], [2, 1], 'a set that was called off is made up for');
  assert.deepEqual([next([1, 'finished', L]), next([1, 'finished', Q, COURSE - 1])], [1, 1], 'others do not count, and neither do the cards of another course');
  assert.deepEqual([0, 1, 2, 3].map((ahead) => nextSet(Q, list([1], [3]), ahead)), [2, 4, 5, 6], 'and the climbs in between take theirs first');
  assert.deepEqual([setOf({}), setOf({ set: 1 }), setOf({ set: 7 })], [1, 1, 7]);
});

test('a second climb brings new cards, and they are as well kept as the first', async () => {
  const { dir, clean } = tempDir();
  const said: StreamMessage[] = [];
  const { store, table } = open(dir, new FakeEngine(), { onEvent: (m, event) => said.push({ type: 'event', match: m.id, event }), onExchange: (m, exchange) => said.push({ type: 'exchange', match: m.id, exchange }) });
  const put = (player: string, set: number) => { const { settings, seed } = new Course(dir).climb(player, set, 'express', 1000)[0]; return store.create(settings, seed); };
  const [one, two, other] = [put(Q, 1), put(Q, 2), put(L, 2)];
  table.wake();
  await until(() => [one, two, other].every((m) => m.isOver), 'three first steps end', 60_000);
  const dealt = (m: MatchRecord) => of(m.events, 'dealt').map((e) => JSON.stringify(e.hole));
  assert.deepEqual(dealt(two), dealt(other));
  assert.ok(dealt(two).every((hole, i) => hole !== dealt(one)[i]), 'not one deal is the same');
  for (const match of [two, other]) {
    const doc = copy(match.document()), report = review(doc);
    assert.deepEqual([complaints(report), report.verdict, report.course], [[], 'clean', { checked: DEALS_PER_STEP, wrong: 0 }]);
    assert.deepEqual([doc.seed, doc.reveals, gameName(doc.summary.settings)], [null, [], 'Ladder, card set 2, step 1 of 6']);
    const all = JSON.stringify([said, match.summary(), doc, match.export()]);
    for (const secret of [readFileSync(join(dir, 'ladder-seed.txt'), 'utf8').trim(), match.seed, ...Array.from({ length: DEALS_PER_STEP }, (_, d) => deriveSeed(match.seed, `deal:${d}`))]) assert.ok(!all.includes(secret));
  }
  // The cards of the first set under the name of the second are not a climb with the second.
  const doc = copy(two.document());
  Object.assign(doc, { events: copy(one.document()).events, exchanges: copy(one.document()).exchanges });
  assert.ok(complaints(review(doc)).includes('This is not the deal that everybody gets on this step'));
  clean();
});

test('climbs from before there was a second set are read as climbs with the first', async () => {
  const { dir, clean } = tempDir();
  const { store } = open(dir);
  for (const set of [1, 2]) for (const { settings: s, seed } of new Course(dir).climb(Q, set, 'express', 1000)) {
    const { set: number, ...old } = s.ladder!;
    store.create({ ...s, ladder: number === 1 ? old : s.ladder }, seed);
  }
  const all = store.matches.map((m) => m.summary());
  assert.ok(!('set' in all[0].settings.ladder!), 'and they are handed out the way they were saved');
  assert.deepEqual(climbs(all).map((c) => [c.set, c.course, c.steps.length]), [[2, COURSE, 6], [1, COURSE, 6]]);
  assert.deepEqual([all[2], all[8]].map((m) => gameName(m.settings)), ['Ladder, step 3 of 6', 'Ladder, card set 2, step 3 of 6']);
  clean();
});

test('a step is won or lost only when luck cannot explain it', () => {
  const m = (net: number | null, low?: number, high?: number, status: MatchSummary['status'] = 'finished') => resultOf({ status, adjusted: net === null ? null : { netBbPer100: net, range: low === undefined ? null : { low, high: high! } } });
  assert.deepEqual([m(300, 20, 580), m(-300, -580, -20), m(100, -50, 250), m(-75), m(0), m(null), m(300, 20, 580, 'running')], ['won', 'lost', 'close', 'lost', 'close', null, null]);
});
