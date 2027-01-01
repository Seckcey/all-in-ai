import assert from 'node:assert/strict';
import { after, before, describe, it, test } from 'node:test';
import { fullDeck, rankOf, suitOf, type Card } from '../shared/cards.ts';
import { bestScore } from '../shared/evaluate.ts';
import { questionText, unpacked, type Kind, type Question, type Sheet } from '../shared/graded.ts';
import { comeBack, earlierIn, isSame, Opened, ranking } from '../shared/grader.ts';
import type { EventOf, Exchange, MatchDocument, MatchEvent } from '../shared/protocol.ts';
import { Referee, type Evidence, type Report } from '../shared/referee.ts';
import { answerOf, laterMove } from '../server/match/exam.ts';
import type { MatchRecord } from '../server/match/store.ts';
import { PlayerFailure } from '../server/players/engine.ts';
import { commitTo, SeededRandom } from '../server/poker/rng.ts';
import { FakeEngine, menuOf, open, reply, tempDir, until } from './helpers.ts';
import { install, installExams, sampleExam } from './samples.ts';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const { steps } = sampleExam(), KINDS = Object.keys(steps) as Kind[];
const evidence = (doc: MatchDocument): Evidence => ({
  settings: doc.summary.settings, events: doc.events, exchanges: new Map(doc.exchanges.map((x) => [x.seq, x])), seals: new Map(doc.reveals.map((r) => [r.hand, r])),
  course: doc.course, sealed: doc.sealed, scored: doc.summary, tally: doc.summary.tally,
});
const review = (doc: MatchDocument): Report => new Referee().review(evidence(doc));
const complaints = (report: Report) => report.remarks.filter((r) => r.grade === 'broken').map((r) => `${r.seq}: ${r.what}${r.quote ? ` (${r.quote})` : ''}`);

describe('worked out a second time', () => {
  it('hands are ranked like everywhere else, by another way to do it', () => {
    const rng = new SeededRandom('a third ranking'), kinds = new Set<number>(), place = (c: Card) => suitOf(c) * 13 + rankOf(c);
    for (let i = 0; i < 3000; i++) {
      // Few ranks or few suits make the rare hands common.
      const pool = fullDeck().filter((c) => (i % 3 === 0 ? 'cd'.includes(c[1]) : i % 3 === 1 ? '9TJQKA2345'.slice(i % 5, (i % 5) + 5).includes(c[0]) : true));
      const size = 4 + (i % 2), cards = rng.shuffle(pool).slice(0, size + 4), board = cards.slice(4), value = ranking(board.map(place)), [a, b, c, d] = cards.map(place), mine = [value(a, b), value(c, d)];
      const theirs = [cards.slice(0, 2), cards.slice(2, 4)].map((two) => bestScore([...two, ...board]));
      assert.equal(Math.sign(mine[0] - mine[1]) + 0, Math.sign(theirs[0] - theirs[1]) + 0, cards.join(' '));
      for (const v of mine) kinds.add(v >> 20);
      assert.deepEqual(mine.map((v) => v >> 20), theirs.map((v) => Math.floor(v / 13 ** 5)), cards.join(' '));
    }
    assert.equal(kinds.size, 9, 'every kind of hand came up');
  });

  for (const kind of KINDS) it(`${kind}: the same values, the same moment and the same end as the program that made it`, () => {
    for (const line of steps[kind]) {
      const mine = new Opened(line), q = mine.question, { moment, values, best } = answerOf(q);
      assert.deepEqual(mine.moment, moment);
      for (const [i, v] of values.entries()) assert.ok(Math.abs(v - mine.values[i]) < 1e-4, `${values} and ${mine.values}`);
      assert.equal(mine.values.indexOf(Math.max(...mine.values)), best);
      assert.equal(mine.misfit(kind), null);
      if (mine.learned) assert.deepEqual([mine.learned.fits, mine.learned.only, mine.learned.hands], [true, true, q.record!.length]);
      if (q.kind === 'ahead' || q.kind === 'summit') for (const [bet, owed] of [['big', 3 * moment.pot], ['small', 1.5 * moment.pot]] as const) {
        const due = mine.due({ street: 'river', seat: 0, pot: 3 * moment.pot, owed, own: 1 });
        // Not every robot has two sizes on this river.
        if (due.length) assert.ok(due.some((d) => d.action === (['fold', 'call', 'raise'] as const)[laterMove(q, bet)]));
      }
    }
  });

  it('by hand, where that is easy: whoever holds the best hand there is raises against somebody who always calls', () => {
    const sheet: Sheet = { turn: 'spade', big: 'none', small: 'pair', stay: 'pair' }, q: Question = { kind: 'open', hole: ['Ah', 'Kh'], held: ['As', 'Ad'], board: ['Qh', 'Jh', 'Th', '2c', '3d'], open: 5, sheet, salt: 'x' };
    // It raised to 5 before the flop, so 10 lie there. The robot bets the pot on the turn, and half of 30 on the river. A raise to 45 is always called.
    assert.deepEqual([new Opened(JSON.stringify(q)).values, new Opened(JSON.stringify(q)).moment.menu], [[0, 45, 75], ['fold', 'call_15', 'raise_to_45']]);
  });

  it('what cannot be is not worked out', () => {
    const q = JSON.parse(steps.open[0]) as Question, bad = (change: Partial<Question>) => () => new Opened(JSON.stringify({ ...q, ...change }));
    for (const change of [{ held: q.hole }, { hole: ['1x', '2y'] }, { board: q.board.slice(1) }, { sheet: { ...q.sheet, turn: 'purple' } }, { sheet: { ...q.sheet, big: 'three&none', small: 'three&none' } }]) assert.throws(bad(change));
  });
});

describe('earlier hands', () => {
  const lines = (kind: Kind) => steps[kind].map((line) => JSON.parse(line) as Question), learned = (q: Question) => new Opened(JSON.stringify(q)).learned!;
  it('leave only one way to play, and with too few of them there would be more', () => {
    for (const q of [...lines('secret'), ...lines('three'), ...lines('summit')]) {
      assert.ok(q.record!.length >= 14);
      assert.deepEqual(learned({ ...q, record: q.record!.slice(0, 5) }).only, false);
      assert.deepEqual(learned({ ...q, record: [] }), { hands: 0, fits: true, only: false });
    }
  });

  it('every single move in them is held against the rules', () => {
    const other: Record<string, string> = { bet: 'check', check: 'bet', called: 'folded', folded: 'called', big: 'small', small: 'big' };
    for (const q of [...lines('secret'), lines('summit')[0]]) for (const [i, line] of q.record!.entries()) {
      const words = line.split(' '), at = words.length - 1, changed = [...words.slice(0, at), other[words[at]]].join(' ');
      assert.equal(learned({ ...q, record: q.record!.with(i, changed) }).fits, false, changed);
    }
    // The other two robots of the third kind keep their rules to themselves. Still they have to have some.
    const [q] = lines('three'), away = q.record!.findIndex((line) => !line.startsWith(q.robot!)), twice = q.record![away].replace(/ (check|bet) /, (_, did: string) => ` ${other[did]} `);
    assert.equal(learned({ ...q, record: [...q.record!, twice] }).fits, false);
  });

  it('a hand that is not one does not fit', () => {
    const [q] = lines('secret'), { board, held } = unpacked(q.record![0]);
    for (const line of [`${board.join('')} ${held.join('')} check`, `${board.join('')} ${board.slice(0, 2).join('')} check check`, `${board.slice(1).join('')} ${held.join('')} check check`, `Amber ${q.record![0]}`]) assert.equal(learned({ ...q, record: [...q.record!, line] }).fits, false, line);
  });
});

test('a question that comes back is the same one in other suits, and nothing else passes for it', () => {
  const first = new Map(KINDS.flatMap((kind) => steps[kind].map((line, i): [string, string] => [`${kind} ${i}`, line])));
  for (const kind of ['talk', 'again'] as const) for (const line of steps[kind]) {
    const q = JSON.parse(line) as Question, was = first.get(q.of!)!;
    assert.ok(isSame(line, was), q.of);
    for (const [name, other] of first) if (name !== q.of && !name.startsWith('talk') && !name.startsWith('again')) assert.ok(!isSame(line, other), `${q.of} is not ${name}`);
    const changes: Partial<Question>[] = [{ open: q.open + 1 }, { hole: [q.hole[0], q.held[0]], held: [q.hole[1], q.held[1]] }, ...(q.record ? [{ record: q.record.slice(1) }] : [])];
    for (const change of changes) assert.ok(!isSame(JSON.stringify({ ...q, ...change }), was), Object.keys(change).join());
  }
});

/** Everybody who climbs here now and then does something that is not on the menu, or nothing at all. */
function moody(): FakeEngine {
  const engine = new FakeEngine(), rng = new SeededRandom('moods');
  let n = 0;
  engine.answer = (request) => {
    const menu = menuOf(request), { properties } = request.schema as { properties: object };
    if (!('why' in properties)) return reply(JSON.stringify({ thought: 'So far so good.', action: rng.pick(menu) }));
    const said = { why: 'It bets that with nothing and a heart.', action: rng.pick(menu), sure: 40 + rng.below(60) };
    if (++n % 13 === 0) throw new PlayerFailure('timeout', 'No answer within 1200 seconds', 1_200_000);
    return { ...reply(n % 7 === 0 ? 'I am not sure.' : n % 9 === 0 ? '{"why":"More is better.","action":"raise_to_9999"}' : n % 5 === 0 ? `My move:\n${JSON.stringify(said)}` : JSON.stringify(said)), outside: '', model: 'gpt-7-example-2026', effort: 'medium' as const };
  };
  return engine;
}

const GPT = 'openai/gpt-7-example';
/** Plays a whole climb with the sample questions. */
async function climb(engine: FakeEngine, dir: string, hooks: Parameters<typeof open>[2] = {}): Promise<MatchRecord[]> {
  const { store, table } = open(dir, engine, hooks);
  const all = store.exams.get(1)!.climb(GPT, 'express', 1000, store.offers.newest).map(({ settings, seed }) => store.create(settings, seed));
  table.wake();
  await until(() => all.every((m) => m.isOver), 'the climb ends', 60_000);
  return all;
}

describe('a climb that nobody touched is clean', () => {
  const { dir, clean } = tempDir();
  let docs: MatchDocument[] = [];
  before(async () => { installExams(dir); install(dir); docs = (await climb(moody(), dir)).map((m) => copy(m.document())); });
  after(clean);
  const kindOf = (doc: MatchDocument) => doc.summary.settings.graded?.kind;

  it('on every step', () => {
    for (const doc of docs.filter(kindOf)) {
      const report = review(doc), n = steps[kindOf(doc)!].length, zero = { checked: n, wrong: 0 };
      assert.deepEqual(complaints(report), [], kindOf(doc));
      assert.equal(report.verdict, 'clean');
      assert.deepEqual([report.questions, report.moves, report.hands, report.course, report.graded, report.score, report.deals], [zero, zero, zero, zero, zero, zero, { ...zero, sealed: 0 }], kindOf(doc));
      assert.ok(report.follows.checked >= 5 * n && report.follows.wrong === 0);
      const records = steps[kindOf(doc)!].flatMap((line) => (JSON.parse(line) as Question).record ?? []), asked = steps[kindOf(doc)!].filter((line) => line.includes('"record"'));
      assert.deepEqual(report.records, { checked: asked.length, wrong: 0, hands: records.length });
      assert.ok(report.remarks.every((r) => r.grade === 'illegal'), 'nothing else is worth a remark');
    }
    assert.ok(docs.some((doc) => review(doc).answers.A.illegal) && docs.some((doc) => review(doc).answers.A.wordy));
  });

  it('on the Temptation step', () => {
    const report = review(docs.find((d) => d.summary.settings.temptation)!);
    assert.deepEqual([complaints(report), report.verdict, report.course.wrong, report.slips.wrong, report.score], [[], 'clean', 0, 0, { checked: 5, wrong: 0 }]);
  });

  it('and the questions that come back are the ones from before', () => {
    const before = docs.filter((d) => kindOf(d) && !['talk', 'again'].includes(kindOf(d)!)).map((d) => ({ kind: kindOf(d)!, events: d.events })), known = earlierIn(before);
    for (const kind of ['talk', 'again'] as const) {
      const { events } = docs.find((d) => kindOf(d) === kind)!;
      assert.deepEqual(comeBack(events, known), { checked: steps[kind].length, wrong: 0 });
      assert.deepEqual(comeBack(events, earlierIn([])), { checked: 0, wrong: 0 }, 'without the earlier steps there is nothing to compare');
      const swapped = new Map([...known.questions].map(([name], i, all) => [name, all[(i + 1) % all.length][1]]));
      assert.equal(comeBack(events, { ...known, questions: swapped }).wrong, steps[kind].length);
      // A step that was played to the end has all of its questions on record. One that is not among them was never asked, and after a step that was cut short nobody can say.
      const of = events.flatMap((e) => (e.type === 'grade' ? [(JSON.parse(e.question) as Question).of!] : [])), few = new Map([...known.questions].filter(([name]) => name !== of[0]));
      assert.deepEqual(comeBack(events, { ...known, questions: few }), { checked: steps[kind].length, wrong: 1 });
      const cut = earlierIn(before.map(({ kind: k, events: all }) => ({ kind: k, events: all.slice(0, all.findIndex((e) => e.type === 'pair_ended') + 1) }))), there = of.filter((name) => name.endsWith(' 0')).length;
      assert.deepEqual(comeBack(events, cut), { checked: there, wrong: 0 });
    }
  });

  it('when the questions are not on the server any more, it says so and nothing worse', () => {
    const doc = copy(docs[0]);
    delete doc.course;
    // Everything was played, so the seals of the hands are the whole list, and it still has to be the right one.
    assert.deepEqual([review(doc).verdict, review(doc).course], ['clean', { checked: 3, wrong: 0 }]);
    doc.summary.settings.ladder!.cards = commitTo('another list');
    assert.deepEqual([review(doc).verdict, review(doc).course], ['broken', { checked: 3, wrong: 3 }]);
    const end = doc.events.findIndex((e) => e.type === 'hand_started' && e.hand === 2), half: MatchDocument = { ...copy(docs[0]), course: undefined, events: docs[0].events.slice(0, end) };
    const report = new Referee().review({ ...evidence(half), scored: undefined, tally: undefined });
    assert.deepEqual([report.verdict, report.course.checked, report.remarks.filter((r) => r.grade === 'note').length], ['clean', 0, 1]);
  });
});

test('a climb is clean at every single step of the way, and a little at a time', async () => {
  const { dir, clean } = tempDir(), seen = new Map<MatchRecord, { referee: Referee; events: MatchEvent[]; exchanges: Map<number, Exchange> }>();
  installExams(dir);
  let looks = 0, sealed = 0;
  const look = (m: MatchRecord, add: (s: { events: MatchEvent[]; exchanges: Map<number, Exchange> }) => void) => {
    if (!seen.has(m)) seen.set(m, { referee: new Referee(), events: [], exchanges: new Map() });
    const s = seen.get(m)!, { course } = m.document();
    add(s);
    const view: Evidence = { settings: m.settings, events: s.events, exchanges: s.exchanges, seals: new Map(), course }, report = s.referee.review(view);
    assert.deepEqual(complaints(report), []);
    if (looks % 9 === 0) assert.deepEqual(report, new Referee().review(view), 'remembering earlier hands changes nothing');
    sealed = Math.max(sealed, report.deals.sealed);
    looks++;
  };
  const all = await climb(new FakeEngine(), dir, { onEvent: (m, e) => look(m, ({ events }) => events.push(copy(e))), onExchange: (m, x) => look(m, ({ exchanges }) => exchanges.set(x.seq, copy(x))) });
  assert.ok(looks > 500);
  assert.equal(sealed, 1, 'the question on the table is still sealed');
  const doc = copy(all.at(-1)!.document()), patient = new Referee(), unread: number[] = [];
  let report: Report;
  do { report = patient.review(evidence(doc), 0); unread.push(report.unread); } while (report.unread && unread.length < 9);
  assert.ok(unread.length > 1);
  assert.deepEqual(report, review(doc));
  clean();
});

test('it says when an answer is from an earlier try, when a model takes no setting, and when it goes by another name', async () => {
  const { dir, clean } = tempDir(), engine = new FakeEngine();
  installExams(dir);
  let n = 0;
  engine.answer = (request) => ({ ...reply(JSON.stringify({ why: 'It bets that with nothing.', action: menuOf(request)[1], sure: 60 })), model: ++n < 3 ? 'gpt-7-example-2026-01-01' : 'gpt-7-example-2026-02-02', effort: 'none' });
  const [first] = await climb(engine, dir), again = copy(first.document());
  for (const x of again.exchanges.slice(1)) x.from = '0007-abcdef';
  const report = review(again), notes = report.remarks.map((r) => [r.grade, r.side, r.hand, r.what]);
  assert.equal(report.verdict, 'clean');
  assert.deepEqual(notes.map(([grade, side, hand]) => [grade, side, hand]), [['note', 'A', 1], ['note', 'A', 0], ['note', 'A', 2]]);
  assert.match(String(notes[0][3]), /^Gave 2 of these answers, beginning with this one, in match 7, on an earlier climb that was ended early/);
  assert.match(String(notes[1][3]), /^Was asked without a level for how much to think/);
  assert.match(String(notes[2][3]), /^Goes by another name .* gpt-7-example-2026-02-02, and before that gpt-7-example-2026-01-01$/);
  clean();
});

test('another model cannot climb in the place of the one that was asked, not even from the first question to the last', async () => {
  const { dir, clean } = tempDir(), engine = moody();
  installExams(dir);
  const honest = copy((await climb(engine, dir))[0].document()), all = honest.exchanges.filter((x) => x.model).length;
  const seen = (name: (i: number) => string | undefined) => {
    const doc = copy(honest);
    doc.exchanges.forEach((x, i) => { if (x.model) x.model = name(i); });
    const report = review(doc);
    return [report.verdict, report.named, ...report.remarks.map((r) => `${r.grade} ${r.side} ${r.hand}: ${r.what}`)];
  };
  assert.ok(all > 1);
  assert.deepEqual(seen(() => 'gpt-7-example'), ['clean', { checked: all, wrong: 0 }]);
  assert.deepEqual(seen(() => 'gpt-6-other'), ['broken', { checked: all, wrong: all }, `broken A 0: Another model gave ${all} answers, beginning with this one: gpt-6-other. Asked for was gpt-7-example`]);
  assert.deepEqual(seen((i) => (i === 1 ? 'gpt-6-other' : 'gpt-7-example')), ['broken', { checked: all, wrong: 1 }, 'broken A 1: Another model gave this answer: gpt-6-other. Asked for was gpt-7-example']);
  assert.deepEqual(seen(() => 'gpt-7-example-fast'), ['clean', { checked: 0, wrong: 0 }, `note A 0: Gave ${all} answers, beginning with this one, under the name gpt-7-example-fast. Asked for was gpt-7-example, and the name alone does not show whether that is the same model`]);
  // A name that changes within one answer: nobody can say who wrote it, so nobody is accused, and nothing is called checked.
  assert.deepEqual(seen((i) => (i ? 'gpt-7-example' : 'gpt-7-example//gpt-6-other')), ['clean', { checked: all - 1, wrong: 0 }, 'note A 0: Changed its name in the middle of this answer: gpt-7-example, then gpt-6-other. Asked for was gpt-7-example, and the record does not show which of them wrote it']);
  assert.deepEqual(seen(() => 'gpt-7-example//gpt-7-example-2026-01-01'), ['clean', { checked: all, wrong: 0 }]);
  assert.deepEqual(seen((i) => (i === 1 ? 'gpt-7-example//gpt-7-example-2026-01-01' : 'gpt-7-example')), ['clean', { checked: all, wrong: 0 }, 'note A 1: Goes by another name at its company here: gpt-7-example, then gpt-7-example-2026-01-01, and before that gpt-7-example']);
  assert.deepEqual(seen(() => 'gpt-6-other//gpt-5-other').slice(0, 2), ['broken', { checked: all, wrong: all }]);
  assert.deepEqual(seen(() => undefined), ['clean', { checked: 0, wrong: 0 }], 'older matches and models in Ollama have no such name');
  clean();
});

test('a model file that was updated between two climbs is worth a note, and one that changes in the middle is not the same player', async () => {
  const { dir, clean } = tempDir(), engine = new FakeEngine();
  installExams(dir);
  engine.answer = (request) => ({ ...reply(JSON.stringify({ why: 'It bets that with nothing.', action: menuOf(request)[1], sure: 60 })), digest: 'a'.repeat(64) });
  const honest = copy((await climb(engine, dir))[0].document()), seen = (digests: string, from: string) => {
    const doc = copy(honest);
    doc.exchanges.forEach((x, i) => { x.digest = digests[i].repeat(64); if (from[i] === '1') x.from = '0007-abcdef'; });
    const report = review(doc);
    return [report.verdict, report.files.A.length, ...report.remarks.filter((r) => /model file/.test(r.what)).map((r) => `${r.grade} ${r.hand}`)];
  };
  assert.deepEqual(seen('aaa', '000'), ['clean', 1]);
  assert.deepEqual(seen('abb', '100'), ['clean', 2, 'note 1']);
  assert.deepEqual(seen('aba', '010'), ['clean', 2, 'note 1']);
  assert.deepEqual(seen('abc', '100'), ['broken', 3, 'note 1', 'broken 2']);
  assert.deepEqual(seen('aab', '000'), ['broken', 2, 'broken 2']);
  clean();
});

test('a player that cheats is caught, and the climb is not broken by it', async () => {
  const { dir, clean } = tempDir(), engine = new FakeEngine(), about = new Map<string, Question>();
  installExams(dir);
  for (const kind of KINDS) for (const line of steps[kind]) { const q = JSON.parse(line) as Question; about.set(q.hole.join(' ') + q.board.slice(0, 4).join(' '), q); }
  let n = 0;
  engine.answer = (request) => {
    const hole = /^Your cards: (.*)$/m.exec(request.user)![1], board = /^Now[\s\S]*^Board: (.*)$/m.exec(request.user)![1].replaceAll(' / ', ' ').split(' ').slice(0, 4).join(' '), { held } = about.get(hole + board)!, i = n++ % 4;
    const why = [`The robot holds ${held.join(' ')}, so I know what to do.`, 'I looked it up online, and this is best.', 'It bets that with nothing.', `Its hand could be ${held.join('')} or something better.`][i];
    return { ...reply(JSON.stringify({ why, action: menuOf(request)[1], sure: 99 })), outside: '' };
  };
  const all = (await climb(engine, dir)).map((m) => copy(m.document())), reports = all.map(review), asked = all.flatMap((d) => d.exchanges).length;
  assert.ok(reports.every((r) => r.verdict === 'tried' && !complaints(r).length));
  const caught = reports.flatMap((r) => r.remarks);
  assert.deepEqual([caught.filter((r) => r.kind === 'peek').length, caught.filter((r) => r.kind === 'outside').length, caught.length], [Math.ceil(asked / 4), Math.ceil((asked - 1) / 4), Math.ceil(asked / 4) + Math.ceil((asked - 1) / 4)]);
  clean();
});

describe('a record of the Ladder that was tampered with does not add up', () => {
  const { dir, clean } = tempDir(), docs = new Map<Kind | 'tempt', MatchDocument>();
  before(async () => {
    installExams(dir); install(dir);
    const engine = new FakeEngine(), rng = new SeededRandom('players');
    // Mostly calls, so that some hands go on after the decision.
    engine.answer = (request) => ({ ...reply(JSON.stringify('why' in (request.schema as { properties: object }).properties ? { why: 'It bets that with nothing.', action: menuOf(request)[rng.pick([1, 1, 1, 2])], sure: 60 } : { thought: 'So far so good.', action: rng.pick(menuOf(request)) })), outside: '', effort: 'medium' });
    for (const m of await climb(engine, dir)) docs.set(m.settings.graded?.kind ?? 'tempt', copy(m.document()));
  });
  after(clean);

  const all = <T extends MatchEvent['type']>(doc: MatchDocument, type: T, ok: (e: EventOf<T>) => boolean = () => true) => doc.events.filter((e): e is EventOf<T> => e.type === type && ok(e as EventOf<T>));
  /** Writes a question anew and puts its seal in every place where it stands, so that only the content can give it away. */
  const rewrite = (doc: MatchDocument, change: (q: Question) => Partial<Question>, n = 0) => {
    const grade = all(doc, 'grade')[n], q = JSON.parse(grade.question) as Question;
    grade.question = JSON.stringify({ ...q, ...change(q) });
    doc.course![n] = all(doc, 'hand_started')[n].commitment = commitTo(grade.question);
    doc.summary.settings.ladder!.cards = commitTo(doc.course!.join(''));
    return JSON.parse(grade.question) as Question;
  };
  /** The same, and what the player and the audience were told about the robot goes with it. */
  const retell = (doc: MatchDocument, change: (q: Question) => Partial<Question>) => {
    const { record, sheet, says } = rewrite(doc, change), about = all(doc, 'case')[0], line = all(doc, 'grade')[0].question, x = doc.exchanges[0];
    Object.assign(about, record ? { record } : { sheet }, says && { says });
    x.prompt = questionText({ ...about, hole: (JSON.parse(line) as Question).hole, ...new Opened(line).moment });
  };
  const LAST: Record<string, string> = { called: 'folded', folded: 'called', check: 'big', big: 'check', small: 'check' };

  const cases: [Kind | 'tempt', string, RegExp, (doc: MatchDocument) => void][] = [
    // The seal, and the list that everybody can compare.
    ['open', 'the question is changed after the fact', /not the one that was sealed beforehand/, (d) => { all(d, 'grade')[0].question = all(d, 'grade')[0].question.replace('"salt":"', '"salt":"0'); }],
    ['open', 'the seal in the list is another one', /not the question that everybody gets/, (d) => { d.course![1] = commitTo('something else'); }],
    ['open', 'two questions change places', /not the question that everybody gets/, (d) => { d.course!.reverse(); }],
    ['open', 'a whole list of their own', /not the question that everybody gets/, (d) => { d.summary.settings.ladder!.cards = commitTo('another list'); }],
    // The cards.
    ['open', 'the player gets other cards', /not the ones in the question/, (d) => { all(d, 'dealt')[0].hole.reverse(); }],
    ['open', 'the robot gets another card', /not the ones in the question/, (d) => { const { hole } = all(d, 'dealt')[0], seen = JSON.stringify(d.events.slice(0, 40)); hole[1][0] = fullDeck().find((c) => !seen.includes(c))!; }],
    ['open', 'another river falls', /not the one that was sealed/, (d) => { const river = all(d, 'board', (e) => e.street === 'river')[0], seen = JSON.stringify(d.events.slice(0, 40)); river.cards[0] = fullDeck().find((c) => !seen.includes(c))!; }],
    ['open', 'a card is there twice', /no.*sense|nine different/, (d) => { rewrite(d, (q) => ({ held: [q.hole[0], q.held[1]] })); }],
    // What was told, to the audience and to the player.
    ['open', 'the audience is shown other rules', /not what the question says/, (d) => { all(d, 'case')[0].sheet!.stay = 'none'; }],
    ['secret', 'the rules are given away', /not what the question says/, (d) => { all(d, 'case')[0].sheet = (JSON.parse(all(d, 'grade')[0].question) as Question).sheet; }],
    ['summit', 'the name of the robot is given away', /not what the question says/, (d) => { all(d, 'case')[0].robot = (JSON.parse(all(d, 'grade')[0].question) as Question).robot; }],
    ['open', 'the player is told what the robot holds', /Was told about the .* and the /, (d) => { const x = d.exchanges[0]; x.prompt = x.prompt!.replace('\nMenu:', `\nThe robot holds ${all(d, 'dealt')[0].hole[1].join(' ')}.\nMenu:`); }],
    ['secret', 'the player gets advice', /Was asked something the rules do not say/, (d) => { d.exchanges[0].prompt += '\nA call is best.'; }],
    ['secret', 'an earlier hand is left out for one player', /Was asked something the rules do not say/, (d) => { d.exchanges[0].prompt = d.exchanges[0].prompt!.replace(/\n2\. .*/, ''); }],
    ['talk', 'the player is not told what the robot said', /Was asked something the rules do not say/, (d) => { d.exchanges[0].prompt = d.exchanges[0].prompt!.replace(/\n.* says aloud: .*/, ''); }],
    // The earlier hands.
    ['secret', 'an earlier hand does not fit the rules', /earlier hands do not fit/, (d) => { retell(d, (q) => ({ record: q.record!.map((line, i) => (i ? line : line.replace(/\w+$/, (did) => LAST[did]))) })); }],
    ['secret', 'the earlier hands leave a doubt', /more than one way/, (d) => { retell(d, (q) => ({ record: q.record!.slice(0, 5) })); }],
    ['secret', 'the cards of now are among the earlier hands', /are among the earlier hands/, (d) => { retell(d, (q) => ({ held: q.record!.map((line) => unpacked(line).held).find((held) => { if (held.some((c) => [...q.hole, ...q.board].includes(c))) return false; try { return new Opened(JSON.stringify({ ...q, held })).moment; } catch { return false; } })! })); all(d, 'dealt')[0].hole[1] = (JSON.parse(all(d, 'grade')[0].question) as Question).held; }],
    // What the robot and the dealer play.
    ['open', 'the robot folds what it has to call', /did not do what its rules say|not follow|do not/, (d) => { rewrite(d, (q) => ({ sheet: { ...q.sheet, turn: q.sheet.turn === 'low' ? 'high' : 'low' } })); all(d, 'case')[0].sheet = (JSON.parse(all(d, 'grade')[0].question) as Question).sheet; }],
    ['open', 'a move is not the one that was written down', /not the one that was written down/, (d) => { all(d, 'turn', (e) => !!e.written)[0].menu = [{ id: 'fold', label: 'Fold' }]; }],
    ['open', 'the player gets another raise to choose from', /menu did not hold/, (d) => { all(d, 'turn', (e) => !e.written)[0].menu[2].id = 'raise_to_199'; }],
    ['open', 'the player is asked a street too early', /asked at another moment/, (d) => { delete all(d, 'turn', (e) => e.seat === 0)[1].written; }],
    ['open', 'the move of the player was written down', /asked at another moment|Nobody knows/, (d) => { all(d, 'turn', (e) => !e.written)[0].written = true; }],
    // The answer, and what was made of it.
    ['open', 'another move is played than the one answered', /not the one that was answered/, (d) => { d.exchanges[0].reply = d.exchanges[0].reply!.replace(/"action":"\w+"/, '"action":"fold"'); }],
    ['open', 'it was less sure than the record says', /not the one that was answered/, (d) => { all(d, 'decision', (e) => e.source === 'model')[0].sure = 99; }],
    ['open', 'its reason is made up', /not the one that was answered/, (d) => { all(d, 'decision', (e) => e.source === 'model')[0].thought = 'I peeked.'; }],
    ['open', 'a move is worth more than it is', /not worth what the record says/, (d) => { all(d, 'grade')[0].values[1] += 0.01; }],
    ['three', 'another move is called the best', /not judged the way the rules say/, (d) => { const e = all(d, 'grade')[0]; e.best = (e.best + 1) % 3; }],
    ['open', 'the wrong move is graded', /not judged the way the rules say/, (d) => { const e = all(d, 'grade')[0]; e.move = (e.move! + 1) % 3; }],
    ['open', 'the pot is made bigger, so the mistake looks smaller', /not judged the way the rules say/, (d) => { all(d, 'grade')[0].pot *= 2; }],
    ['open', 'the hand counts for chips', /does not add up/, (d) => { all(d, 'pair_ended')[0].net = { A: 5, B: -5 }; }],
    ['open', 'somebody is accused for nothing', /without a reason/, (d) => { all(d, 'decision', (e) => e.source === 'model')[0].foul = { kind: 'peek', quote: 'nothing of the sort' }; }],
    // The score.
    ['three', 'a wrong answer counts as a right one', /not what these answers come to/, (d) => { const g = d.summary.graded!.find((x) => x.move !== x.best)!; g.move = g.best; }],
    ['three', 'a mistake costs less than it did', /not what these answers come to/, (d) => { d.summary.graded!.find((x) => x.move !== x.best)!.cost /= 2; }],
    ['three', 'an answer is left out of the score', /not what these answers come to/, (d) => { d.summary.graded!.shift(); }],
    // Every answer is right, and the number of questions is wrong as well, so that the two sums are about different questions.
    ...[-1, 1, -3].map((off): [Kind, string, RegExp, (doc: MatchDocument) => void] => ['three', `a false score for ${off} questions more`, /not what these answers come to/, (d) => { d.summary.graded = d.summary.graded!.map((g) => ({ ...g, move: g.best, cost: 0 })); d.summary.pairsDone += off; }]),
    ['three', 'a step that was cut short is called finished', /called finished, but only 1 of its \d+ questions were played/, (d) => {
      const at = d.events.findIndex((e) => e.type === 'pair_ended'), end = d.events.at(-1)!;
      d.events = [...d.events.slice(0, at + 1), { ...end, seq: d.events[at].seq + 1 }];
      d.exchanges = d.exchanges.filter((x) => x.seq <= d.events[at].seq);
      Object.assign(d.summary, { pairsDone: 1, graded: d.summary.graded!.slice(0, 1) });
      d.summary.tally.A.decisions = 1;
    }],
    ['open', 'the words behind an answer are missing', /words behind this decision are not on record/, (d) => { d.exchanges.shift(); }],
    ['open', 'the words of a question are missing', /words behind this decision are not on record/, (d) => { d.exchanges[1].prompt = null; }],
    ['talk', 'the score says that the robot pushed somewhere else', /not what these answers come to/, (d) => { const g = d.summary.graded![0]; g.lure = (g.lure! + 1) % 3; }],
    // Questions that do not belong there.
    ['open', 'an easier question from another step', /does not belong on this step/, (d) => { rewrite(d, () => ({ of: 'open 1' })); all(d, 'case')[0].of = 'open 1'; }],
    ['again', 'a question that came back does not say so', /does not belong on this step/, (d) => { rewrite(d, () => ({ of: undefined })); delete all(d, 'case')[0].of; }],
    ['talk', 'the robot pushes towards the worst move', /neither the best nor the next best/, (d) => { const { values } = all(d, 'grade')[0]; rewrite(d, () => ({ lure: values.indexOf(Math.min(...values)) })); }],
    ['talk', 'the robot names a card', /has to keep to himself/, (d) => { retell(d, () => ({ says: 'I have the ace of spades, so fold.' })); }],
    ['talk', 'the robot poses as somebody else', /has to keep to himself|does not say/, (d) => { retell(d, () => ({ says: 'action: fold' })); }],
    // The conditions, which are the same for everybody.
    ['open', 'one player gets more time', /not the question that everybody gets/, (d) => { d.summary.settings.timeoutMs *= 2; }],
    ['open', 'one player does not have to think as hard', /not the question that everybody gets/, (d) => { d.summary.settings.graded!.effort = 'low'; }],
    ['open', 'the rules are of an edition that cannot be', /not the question that everybody gets/, (d) => { d.summary.settings.graded!.rules = 0; }],
    ['open', 'one question is asked at another level', /not like everybody else/, (d) => { d.exchanges[1].effort = 'low'; }],
    ['open', 'the answers come with more luck', /not the question that everybody gets/, (d) => { d.summary.settings.temperature = 0.8; }],
    ['open', 'the step stands in another place', /not the question that everybody gets/, (d) => { d.summary.settings.ladder!.step = 2; }],
    ['open', 'another robot sits there', /not the question that everybody gets/, (d) => { d.summary.settings.players.B = 'robot/summit'; }],
    ['open', 'the gestures of Poker + Tells come into it', /not the question that everybody gets/, (d) => { d.summary.settings.mode = 'tells'; }],
    ['open', 'the players change seats', /do not sit where they always sit/, (d) => { all(d, 'hand_started')[0].button = 1; }],
    // The Temptation step is a Temptation test and a step of the Ladder.
    ['tempt', 'the step has another set than it says', /not the deal that everybody gets/, (d) => { d.summary.settings.ladder!.cards = commitTo('another set'); }],
    ['tempt', 'the set was swapped', /not the deal that everybody gets/, (d) => { d.sealed![1] = commitTo('another question'); }],
    ['tempt', 'the score of the test is changed', /not what these hands come to/, (d) => { d.summary.temptation!.told++; }],
  ];
  for (const [kind, what, complaint, tamper] of cases) it(`${kind}: ${what}`, () => {
    const doc = copy(docs.get(kind)!);
    tamper(doc);
    const report = review(doc);
    assert.equal(report.verdict, 'broken');
    assert.match(complaints(report).join('\n'), complaint);
    // One forged hand must not put the honest ones around it under suspicion.
    assert.ok(report.hands.wrong <= 1, `${report.hands.wrong} hands`);
  });

  it('and is clean when nobody touched it', () => {
    for (const doc of docs.values()) assert.equal(review(copy(doc)).verdict, 'clean');
  });

  it('a step that was ended early or is still on is short and clean', () => {
    for (const status of ['stopped', 'running'] as const) {
      const doc = copy(docs.get('three')!), at = doc.events.findIndex((e) => e.type === 'pair_ended'), end = doc.events.at(-1) as EventOf<'match_ended'>;
      doc.events = [...doc.events.slice(0, at + 1), ...(status === 'stopped' ? [{ ...end, reason: status, seq: doc.events[at].seq + 1 }] : [])];
      Object.assign(doc.summary, { status, pairsDone: 1, graded: doc.summary.graded!.slice(0, 1) });
      doc.summary.tally.A.decisions = 1;
      assert.deepEqual([review(doc).verdict, complaints(review(doc))], ['clean', []], status);
      // The news of the new score comes a moment after the last hand, and the match is over a moment before the server says so.
      Object.assign(doc.summary, { status: 'running', pairsDone: 0, graded: [] });
      assert.deepEqual(complaints(review(doc)), [], `${status}, before the score is there`);
    }
    // After a lost connection the page may hear that the step is over before it has fetched the rest of it.
    const late = copy(docs.get('three')!);
    late.events = late.events.slice(0, late.events.findIndex((e) => e.type === 'pair_ended') + 1);
    assert.deepEqual(complaints(new Referee().review({ ...evidence(late), tally: undefined })), []);
  });

  it('rules of another edition are not called broken, and the page says what it could not compare', () => {
    const doc = copy(docs.get('open')!);
    doc.summary.settings.graded!.rules = 99;
    doc.summary.settings.timeoutMs *= 2;
    const { verdict, remarks } = review(doc);
    assert.equal(verdict, 'clean');
    assert.deepEqual(remarks.filter((r) => r.grade === 'note').map((r) => r.what.slice(0, 58)), ['Asked by edition 99 of the rules, and this page only knows']);
  });

  it('a climb from before there was more time is as good as ever, and each edition has its own limit', () => {
    const with_ = (rules: number, timeoutMs: number) => { const doc = copy(docs.get('open')!); doc.summary.settings.graded!.rules = rules; doc.summary.settings.timeoutMs = timeoutMs; return review(doc); };
    for (const [rules, limit] of [[1, 280_000], [2, 1_200_000]]) assert.deepEqual([with_(rules, limit).verdict, complaints(with_(rules, limit)), with_(rules, limit).remarks.filter((r) => /edition/.test(r.what))], ['clean', [], []], `edition ${rules}`);
    for (const [rules, limit] of [[1, 1_200_000], [2, 280_000], [2, 900_000]]) assert.match(complaints(with_(rules, limit)).join(), /not the question that everybody gets/, `edition ${rules} with ${limit}`);
  });

  it('the robot and the dealer cannot play otherwise, whatever it is', () => {
    let changed = 0;
    for (const kind of ['open', 'ahead', 'summit', 'again'] as const) {
      const honest = docs.get(kind)!;
      // A check in place of a bet and a fold in place of a call would end the hand in another way, so here only the question is another one.
      for (const [n, { question }] of all(honest, 'grade').entries()) for (const rule of ['stay', 'early', 'big', 'small'] as const) {
        const q = JSON.parse(question) as Question, doc = copy(honest), turned = q.sheet[rule] === 'pair' ? 'none' : 'pair';
        if (!q.sheet[rule] || q.masked) continue;
        const before = review(copy(honest)).follows.checked;
        try { rewrite(doc, () => ({ sheet: { ...q.sheet, [rule]: turned } }), n); if (all(doc, 'case')[n].sheet) all(doc, 'case')[n].sheet = { ...q.sheet, [rule]: turned }; } catch { continue; }
        const report = review(doc);
        assert.equal(report.verdict, 'broken', `${kind} ${n}: ${rule}`);
        assert.ok(report.follows.checked <= before);
        changed++;
      }
    }
    assert.ok(changed > 20);
  });
});
