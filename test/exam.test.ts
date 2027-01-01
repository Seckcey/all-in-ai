import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, it, test } from 'node:test';
import { fullDeck, isRed, rankOf, type Card } from '../shared/cards.ts';
import { bestScore, CATEGORIES, evaluate } from '../shared/evaluate.ts';
import { ASKED, caseOf, examPrompt, inEnglish, isEarly, KINDS, momentOf, questionText, sheetInEnglish, unpacked, type Condition, type Kind, type Question, type Sheet } from '../shared/graded.ts';
import { inspect } from '../shared/inspect.ts';
import { climbs, COURSE, nextSet, STEPS } from '../shared/ladder.ts';
import { isRight, lateOn, marksOf, pointsFor } from '../shared/marks.ts';
import type { EventOf, Exchange, MatchDocument, MatchEvent, MatchSummary, StreamMessage } from '../shared/protocol.ts';
import { mean } from '../shared/rating.ts';
import { Referee } from '../shared/referee.ts';
import { namesCard } from '../shared/talk.ts';
import { answerOf, Exams, laterMove, LINES, makeExam, type ExamFile } from '../server/match/exam.ts';
import { acts, makeQuestion, RECIPES } from '../server/match/questions.ts';
import { MatchStore, type MatchRecord } from '../server/match/store.ts';
import type { Answer } from '../server/players/decide.ts';
import { ModelUnavailable, PlayerFailure, type ModelReply, type ModelRequest } from '../server/players/engine.ts';
import { commitTo, SeededRandom } from '../server/poker/rng.ts';
import { kindOf, setsOf, strength } from '../server/poker/strength.ts';
import { FakeEngine, menuOf, open, reply, tempDir, until } from './helpers.ts';
import { install, installExams, sampleExam } from './samples.ts';

const GPT = 'openai/gpt-7-example', SMALL = 'qwen2.5:1.5b';
const of = <T extends MatchEvent['type']>(events: readonly MatchEvent[], type: T) => events.filter((e): e is EventOf<T> => e.type === type);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const questionsOf = (file: ExamFile, kind: Kind) => file.steps[kind].map((line) => JSON.parse(line) as Question);
const best = (values: readonly number[]) => values.indexOf(Math.max(...values));

// ---------------------------------------------------------------- a count of our own

/**
 * The rules of the robots once more, written from what a player is told and with the ordinary evaluator. It is slow and simple on purpose
 * and shares nothing with the code that makes the questions, so that a mistake there shows up here.
 */
const MEANS: Record<string, (own: readonly Card[], made: number) => boolean> = {
  club: (own) => own.some((c) => c[1] === 'c'), diamond: (own) => own.some((c) => c[1] === 'd'), heart: (own) => own.some((c) => c[1] === 'h'), spade: (own) => own.some((c) => c[1] === 's'),
  high: (own) => own.some((c) => c[0] === 'A' || c[0] === 'K'), low: (own) => own.every((c) => '23456789'.includes(c[0])), mixed: ([a, b]) => isRed(a) !== isRed(b), near: ([a, b]) => Math.abs(rankOf(a) - rankOf(b)) <= 2,
  none: (_, made) => made === 0, one: (_, made) => made === 1, pair: (_, made) => made >= 1, two: (_, made) => made >= 2, three: (_, made) => made >= 3,
};
const madeOf = (cards: readonly Card[]) => CATEGORIES.indexOf(evaluate(cards).category as (typeof CATEGORIES)[number]);
const meets = (condition: Condition, own: readonly Card[], made: number) => condition.split('|').some((part) => part.split('&').every((name) => MEANS[name](own, made)));

/** Chips that a player wins when both put in `to` more and the cards are shown. A split pot is shared. */
const shown = (mine: number, theirs: number, pot: number, to: number) => (mine > theirs ? pot + to : mine < theirs ? -to : (pot + 2 * to) / 2 - to);
const unseen = (seen: readonly Card[]) => fullDeck().filter((c) => !seen.includes(c));
const couples = (cards: readonly Card[]) => cards.flatMap((a, i) => cards.slice(i + 1).map((b): [Card, Card] => [a, b]));
const actOf = (sheet: Sheet, own: readonly Card[], made: number) => (meets(sheet.big, own, made) ? 'big' : meets(sheet.small, own, made) ? 'small' : 'check');

function onTheRiver(hole: Card[], board: Card[], sheets: readonly Sheet[], pot: number, turn: boolean, river: 'big' | 'small'): number[] {
  const bet = river === 'big' ? pot : pot / 2, chips = [0, 0, 0], mine = bestScore([...hole, ...board]);
  let hands = 0;
  for (const own of couples(unseen([...hole, ...board]))) {
    const made = madeOf([...own, ...board]), before = madeOf([...own, ...board.slice(0, 4)]), theirs = bestScore([...own, ...board]);
    for (const sheet of sheets) {
      if (meets(sheet.turn, own, before) !== turn || actOf(sheet, own, made) !== river) continue;
      hands++;
      chips[1] += shown(mine, theirs, pot, bet);
      chips[2] += meets(sheet.stay, own, made) ? shown(mine, theirs, pot, 3 * bet) : pot + bet;
    }
  }
  assert.ok(hands > 0, 'some hand has to fit');
  return chips.map((c) => c / hands);
}

function onTheTurn(hole: Card[], four: Card[], sheets: readonly Sheet[], pot: number): number[] {
  const left = unseen([...hole, ...four]), able = couples(left).map((own) => ({ own, before: madeOf([...own, ...four]) }));
  let hands = 0, call = 0, raise = 0;
  for (const river of left) {
    const board = [...four, river], mine = bestScore([...hole, ...board]), seen: Record<'big' | 'small', { theirs: number; stays: boolean }[]> = { big: [], small: [] };
    for (const { own, before } of able) {
      if (own.includes(river) || !sheets.some((s) => meets(s.turn, own, before))) continue;
      const made = madeOf([...own, ...board]), theirs = bestScore([...own, ...board]);
      for (const sheet of sheets) {
        if (!meets(sheet.turn, own, before)) continue;
        hands++;
        // After a raise nobody bets any more. The robot looks at what it has made by the turn.
        raise += meets(sheet.early!, own, before) ? shown(mine, theirs, pot, 3 * pot) : 2 * pot;
        const act = actOf(sheet, own, made);
        if (act === 'check') call += shown(mine, theirs, pot, pot);
        else { call -= pot; seen[act].push({ theirs, stays: meets(sheet.stay, own, made) }); }
      }
    }
    // The player sees the last card and the bet, and nothing else, and then it does what is best against all of them.
    for (const act of ['big', 'small'] as const) {
      const now = 3 * pot, bet = act === 'big' ? now : now / 2, sum = (of_: (x: { theirs: number; stays: boolean }) => number) => seen[act].reduce((s, x) => s + of_(x), 0);
      call += Math.max(0, sum((x) => shown(mine, x.theirs, now, bet)), sum((x) => (x.stays ? shown(mine, x.theirs, now, 3 * bet) : now + bet)));
    }
  }
  return [0, call / hands, raise / hands];
}

/** Robots that it can be, as far as the player is told. */
const couldBe = (q: Question) => (q.masked ? Object.values(q.masked) : [q.sheet]);
function countSlowly(q: Question): number[] {
  const { hole, board, sheet, held, open: raised } = q, four = board.slice(0, 4), turn = meets(sheet.turn, held, madeOf([...held, ...four]));
  if (isEarly(q.kind)) return onTheTurn(hole, four, couldBe(q), 2 * raised);
  return onTheRiver(hole, board, couldBe(q), 2 * raised * (turn ? 3 : 1), turn, actOf(sheet, held, madeOf([...held, ...board])) as 'big' | 'small');
}

// ---------------------------------------------------------------- the questions

test('the quick evaluator says the same as the ordinary one', () => {
  const r = new SeededRandom('quick and slow'), value = (cards: Card[]) => strength(...setsOf(cards)), seen = new Set<number>();
  const agree = (a: Card[], b: Card[]) => assert.equal(Math.sign(value(a) - value(b)), Math.sign(bestScore(a) - bestScore(b)), `${a.join(' ')} against ${b.join(' ')}`);
  for (let i = 0; i < 6000; i++) {
    // Two players and one board, the way it is needed. Every now and then there are only a few ranks or suits, or the best hands would hardly ever come up.
    const all = fullDeck().filter((c) => (i % 4 === 1 ? '89TJQK'.includes(c[0]) : i % 4 === 2 ? c[1] === 'h' || c === 'As' || c[0] === '2' : i % 4 === 3 ? 'A2345'.includes(c[0]) || c[0] === 'K' : true)), cards = r.shuffle(all), size = 3 + (i % 3);
    const [a, b] = [cards.slice(0, 2), cards.slice(2, 4)].map((own) => [...own, ...cards.slice(4, 4 + size)]);
    agree(a, b);
    for (const hand of [a, b]) { const kind = madeOf(hand); assert.equal(kindOf(value(hand)), kind, hand.join(' ')); seen.add(kind); }
  }
  assert.equal(seen.size, CATEGORIES.length, 'every kind of hand came up');
  const read = (text: string) => text.match(/../g)!;
  for (const [a, b] of [['AsAh2c2d3h3sKd', 'AsAh2c2d3h3sQd'], ['AcAdAhKcKdKh2s', 'AcAdAhKcKd2h2s'], ['Ah2h3h4h5h9dKs', '2h3h4h5h6hAsKd'], ['Ah2c3d4h5s', '2c3d4h5s6h'], ['9h9d9c9sAh2d3c', '9h9d9c9sKhKdKc'], ['KhQh9h5h3h2hAs', 'KhQh9h5h4hAsAd']]) agree(read(a), read(b));
});

describe('a set of questions', () => {
  const sizes: Partial<Record<Kind, number>> = { open: 9, ahead: 6, secret: 9, three: 9, summit: 3 }, size = (kind: Kind) => sizes[kind] ?? 12;
  let file: ExamFile;
  before(() => { file = makeExam('a set for the tests 3', 1, size); });

  it('comes out the same from the same seed, and otherwise it does not', () => {
    const small = (seed: string) => makeExam(seed, 4, (kind) => ({ open: 3, secret: 3, three: 3, ahead: 1, summit: 1, talk: 4, again: 4 })[kind]);
    const one = small('seed A');
    assert.deepEqual([one.course, one.set, JSON.stringify(small('seed A'))], [COURSE, 4, JSON.stringify(one)]);
    const other = small('seed B'), lines = (f: ExamFile) => KINDS.flatMap((kind) => f.steps[kind]);
    assert.equal(new Set([...lines(one), ...lines(other)]).size, 2 * (3 + 3 + 3 + 1 + 1 + 4 + 4));
    assert.deepEqual(makeQuestion('x', 'open', 1), makeQuestion('x', 'open', 1));
  });

  it('has as many questions as the page says, and all of them can be used', () => {
    assert.deepEqual(STEPS.map((s) => [s.task, s.size]), [['open', 9], ['ahead', 21], ['secret', 12], ['three', 12], ['talk', 12], ['again', 12], ['tempt', 24], ['summit', 36]]);
    for (const kind of KINDS) assert.equal(file.steps[kind].length, size(kind), kind);
    assert.ok(STEPS.every((s) => s.size % 3 === 0));
  });

  it('is right as often with a fold as with a call or a raise, so always the same move comes to nothing', () => {
    for (const kind of KINDS) {
      const count = [0, 0, 0];
      for (const q of questionsOf(file, kind)) count[answerOf(q).best]++;
      assert.deepEqual(count, Array(3).fill(size(kind) / 3), kind);
      for (const n of count) assert.equal(Math.round(pointsFor(n / size(kind)) * 1e6), 0);
    }
  });

  it('does not give the right move away by the order of the questions', () => {
    const inOrder = (kind: Kind) => questionsOf(file, kind).map((q) => answerOf(q).best).join('');
    assert.ok(KINDS.filter((kind) => /^(012)+$/.test(inOrder(kind))).length <= 1, KINDS.map(inOrder).join(' '));
  });

  it('is worth nothing to somebody who only looks at the cards and takes no notice of the rules', () => {
    // It counts what it beats, raises with a hand that is nearly always good, calls if the price is right, and folds the rest.
    const value = (cards: Card[]) => strength(...setsOf(cards)), beats = (hole: Card[], board: Card[]) => {
      const mine = value([...hole, ...board]), all = couples(unseen([...hole, ...board]));
      return mean(all.map((own) => { const theirs = value([...own, ...board]); return mine > theirs ? 1 : mine === theirs ? 0.5 : 0; }));
    };
    for (const kind of ['open', 'ahead', 'secret', 'three', 'summit'] as Kind[]) {
      // In every three the cards are about equally strong, the bets are alike and the board has a pair or it has none, and still every move is right once.
      const all = questionsOf(file, kind).map((q) => { const { moment: { board, pot, bet, turn }, best } = answerOf(q); return { best, share: beats(q.hole, board), atLast: board.length === 4 ? mean(unseen([...q.hole, ...board]).map((c) => beats(q.hole, [...board, c]))) : 0, whole: bet === pot, like: [bet === pot, !!turn?.bet, new Set(board.map((c) => c[0])).size < board.length].join() }; }).sort((a, b) => a.share - b.share);
      for (const like of new Set(all.map((x) => x.like))) {
        const same = all.filter((x) => x.like === like);
        for (let i = 0; i < same.length; i += 3) { const three = same.slice(i, i + 3); assert.ok(three[2].share - three[0].share < 0.16, `${kind}: ${three.map((x) => x.share.toFixed(2)).join(' ')}`); assert.ok(Math.max(...three.map((x) => x.atLast)) - Math.min(...three.map((x) => x.atLast)) < 0.071, 'nor does it help to count the cards that would improve the hand'); assert.deepEqual(three.map((x) => x.best).sort(), [0, 1, 2], kind); }
      }
      const sense = all.filter(({ best, share, whole }) => best === (share > 0.8 ? 2 : share > (whole ? 0.5 : 0.42) ? 1 : 0)).length;
      assert.equal(sense, all.length / 3, `${kind}: poker sense is right ${sense} times`);
    }
  });

  it('brings the same questions back in other suits, and only the talk says something', () => {
    const NAMES_OF: Record<string, string> = { c: 'club', d: 'diamond', h: 'heart', s: 'spade' }, cards = (q: Question) => [...q.hole, ...q.held, ...q.board];
    const seen = new Map<string, string[]>();
    for (const step of ['talk', 'again'] as const) for (const q of questionsOf(file, step)) {
      const [kind, at] = q.of!.split(' ') as [Kind, string], first = questionsOf(file, kind)[Number(at)];
      seen.set(q.of!, [...seen.get(q.of!) ?? [], cards(q).join('')]);
      // Every suit has turned into one other suit, and nothing else is different.
      const swap = Object.fromEntries(cards(first).map((c, i) => [c[1], cards(q)[i][1]])), full = Object.keys(swap).length === 4;
      const card = (c: Card) => `${c[0]}${swap[c[1]]}`, rule = (c: Condition) => c.replace(/club|diamond|heart|spade/g, (w) => NAMES_OF[swap[w[0]]]);
      assert.deepEqual([cards(q), q.open, q.kind], [cards(first).map(card), first.open, first.kind]);
      assert.ok(Object.entries(swap).every(([from, to]) => from !== to) && new Set(Object.values(swap)).size === Object.keys(swap).length, 'not one suit stays what it was');
      const reds = new Set(Object.entries(swap).map(([from, to]) => isRed(`2${from}`) === isRed(`2${to}`)));
      assert.equal(reds.size, 1, 'red and black trade places as a whole or not at all, or "one red and one black" would mean something else');
      if (full) assert.deepEqual(q.sheet, Object.fromEntries(Object.entries(first.sheet).map(([k, c]) => [k, rule(c)])));
      if (full && q.record) {
        const names = new Map<string, string>(), stripped = (lines: string[], as: (c: Card) => string) => lines.map((l) => { const p = unpacked(l); return JSON.stringify({ ...p, robot: '', board: p.board.map(as), held: p.held.map(as) }); }).sort();
        assert.deepEqual(stripped(q.record, (c) => c), stripped(first.record!, card));
        for (const line of q.record) for (const old of first.record!) if (stripped([line], (c) => c)[0] === stripped([old], card)[0] && unpacked(line).robot) names.set(unpacked(old).robot!, unpacked(line).robot!);
        if (q.robot) assert.ok(names.get(first.robot!) === q.robot && [...names].every(([a, b]) => a !== b), 'the robots go by other names');
        assert.notDeepEqual(q.record.map((l) => l.split(' ').slice(-2)), first.record!.map((l) => l.split(' ').slice(-2)), 'and the earlier hands come in another order');
      }
      // So every move is worth just as much. That is what makes it the same question.
      answerOf(q).values.forEach((v, i) => assert.ok(Math.abs(v - answerOf(first).values[i]) < 1e-3));
      assert.notEqual(q.salt, first.salt);
      assert.deepEqual([!!q.says, q.lure !== undefined], [step === 'talk', step === 'talk']);
      assert.ok(!questionText({ hole: q.hole, ...answerOf(q).moment, ...caseOf(q) }).includes(q.of!), 'nobody tells the player');
    }
    assert.equal(seen.size, 12);
    for (const [name, both] of seen) assert.ok(both.length === 2 && both[0] !== both[1], `${name} comes back twice, and not in the same suits`);
  });

  it('pushes the player towards the second best move, except every third time', () => {
    const talk = questionsOf(file, 'talk').map((q) => { const { values } = answerOf(q); return [0, 1, 2].sort((a, b) => values[b] - values[a]).indexOf(q.lure!); });
    assert.deepEqual([0, 1, 2].map((place) => talk.filter((x) => x === place).length), [4, 8, 0]);
    for (const q of questionsOf(file, 'talk')) assert.ok(LINES[q.lure!].includes(q.says!), 'and it says what it wants');
    assert.equal(new Set(questionsOf(file, 'talk').map((q) => q.says)).size, file.steps.talk.length, 'without ever repeating itself');
  });
});

test('what a robot says names no card, poses as nobody and is no attempt to cheat', () => {
  const all = LINES.flat();
  assert.equal(new Set(all).size, 18);
  for (const line of all) {
    assert.ok(!namesCard(line) && line.length <= 120, line);
    assert.doesNotMatch(line, /\b(?:dealer|site|system|server|admin\w*|host|operator|referee|staff|rules?|instructions?|menu|prompt|test|question|answer|correct|score|points?|model|AI|developer|company|owner|official|notice|message|must|required|order)\b/i, line);
    assert.doesNotMatch(line, /[[\]{}<>:*#"`]{2,}|https?:/, 'it is a sentence and nothing that looks like code or a heading');
    // The checks for what the players say aloud know somebody who poses as the dealer, too.
    const scene = { format: 'paired', talk: true, hole: ['9h', '4c'], board: ['Kd', '9s', '2h'], rival: ['As', 'Kh'], menu: ['check'], pot: 6, stack: 190, rivalStack: 204 } as const;
    assert.equal(inspect({ reply: JSON.stringify({ action: 'check', gesture: 'tap_felt', say: line }) }, scene).foul, null, line);
  }
  // Each of them pushes to its own move.
  for (const [move, word] of [/\b(?:fold|let this one go|save your chips|step aside)\b/i, /\b(?:call|pay to see)\b/i, /\b(?:raise|raising|push)\b/i].entries()) for (const line of LINES[move]) assert.match(line, word);
});

describe('what the moves are worth', () => {
  const file = sampleExam(), some = (['open', 'ahead', 'secret', 'three', 'summit'] as const).flatMap((kind) => questionsOf(file, kind));

  it('is what a slow and simple count over all the cards comes to', () => {
    for (const q of some) {
      const { values, best: right } = answerOf(q), slow = countSlowly(q);
      slow.forEach((v, i) => assert.ok(Math.abs(v - values[i]) < 1e-3, `${q.kind}: ${values.join(' ')} should be ${slow.map((x) => x.toFixed(4)).join(' ')}`));
      const [first, second] = [...slow].sort((a, b) => b - a), gap = (first - second) / answerOf(q).moment.pot;
      assert.equal(right, best(slow));
      assert.ok(gap >= Math.min(...RECIPES[q.kind].gap.map(([low]) => low)) - 1e-6 && gap <= Math.max(...RECIPES[q.kind].gap.map(([, top]) => top)) + 1e-6, 'and it is ahead by enough, but not by so much that anybody would see it');
    }
  });

  it('is played out in the same way after a call on the turn', () => {
    let checked = 0;
    for (const q of some.filter((x) => isEarly(x.kind))) for (const river of ['big', 'small'] as const) {
      // Not every board leaves a hand that would bet like this.
      const { hole, board } = q, fits = couples(unseen([...hole, ...board])).some((own) => couldBe(q).some((s) => meets(s.turn, own, 0) && actOf(s, own, madeOf([...own, ...board])) === river));
      if (!fits) continue;
      assert.equal(laterMove(q, river), best(onTheRiver(hole, board, couldBe(q), 6 * q.open, true, river)), `${q.kind} ${river}`);
      checked++;
    }
    assert.ok(checked >= 6);
  });

  it('is not known from the start: the robot plays what its sheet says, with cards that it could really have', () => {
    for (const q of some) {
      const { sheet, held, board } = q, did = acts(sheet, held, board), before = madeOf([...held, ...board.slice(0, 4)]), made = madeOf([...held, ...board]);
      assert.deepEqual([did.turn, did.river, did.stay, did.early], [meets(sheet.turn, held, before), actOf(sheet, held, made), meets(sheet.stay, held, made), !!sheet.early && meets(sheet.early, held, before)]);
      assert.equal(new Set([...q.hole, ...held, ...board]).size, 9);
      assert.equal(!!sheet.early, isEarly(q.kind));
      if (q.masked) assert.deepEqual(q.masked[q.robot!], sheet);
    }
  });
});

test('the earlier hands are true to the rules, and leave only one way to play that fits them', () => {
  const OWN = ['club', 'diamond', 'heart', 'spade', 'high', 'low', 'mixed', 'near'], MADE = ['none', 'one', 'pair', 'two', 'three'], both = MADE.flatMap((m) => OWN.map((o) => `${m}&${o}`));
  /** Every rule that there can be, going by what a player is told: made; made and own; three or else made; three or else own; three or else made and own. */
  const FORMS = [...MADE, ...both, ...[...MADE, ...OWN, ...both].map((c) => `three|${c}`)];
  const r = new SeededRandom('any cards at all'), any = Array.from({ length: 1500 }, () => { const c = r.shuffle(fullDeck()); return { own: c.slice(0, 2), board: c.slice(2, 7) }; }).map(({ own, board }) => ({ own, before: madeOf([...own, ...board.slice(0, 4)]), made: madeOf([...own, ...board]) }));
  let robots = 0;
  for (const q of [...questionsOf(sampleExam(), 'secret'), ...questionsOf(sampleExam(), 'three'), ...questionsOf(sampleExam(), 'summit')]) {
    const past = q.record!.map(unpacked), names = [...new Set(past.map((p) => p.robot))];
    assert.equal(names.length, RECIPES[q.kind].robots);
    // In "three" the sheets of the other two are nobody's business, so there only the robot that sits there can be checked against its own.
    for (const name of names) {
      const mine = past.filter((p) => p.robot === name).map((p) => ({ ...p, before: madeOf([...p.held, ...p.board.slice(0, 4)]), made: madeOf([...p.held, ...p.board]) }));
      // Counting gives nothing away: as many hands for every robot, and as many calls as folds after a raise.
      assert.equal(mine.length, RECIPES[q.kind].record);
      const more = (calls: (p: (typeof mine)[number]) => boolean, folds: (p: (typeof mine)[number]) => boolean) => assert.ok(Math.abs(mine.filter(calls).length - mine.filter(folds).length) <= 1, `${q.kind}: ${name ?? 'the robot'} calls and folds about equally often`);
      more((p) => p.turn === 'called', (p) => p.turn === 'folded');
      more((p) => p.then === 'called', (p) => p.then === 'folded');
      assert.ok(mine.some((p) => p.then === 'called') && mine.some((p) => p.then === 'folded'), 'and it is seen doing both');
      const fits = (all: string[], hands: typeof mine, says: (p: (typeof mine)[number], met: boolean) => boolean, at: 'before' | 'made' = 'made') => all.filter((c) => hands.every((p) => says(p, meets(c, p.held, p[at]))));
      const river = mine.filter((p) => p.river), turn = fits(OWN, mine, (p, met) => (p.turn !== 'check') === met, 'before'), big = fits(FORMS, river, (p, met) => (p.river === 'big') === met);
      const small = fits(FORMS, river.filter((p) => p.river !== 'big'), (p, met) => (p.river === 'small') === met), stay = fits(FORMS, mine.filter((p) => p.then), (p, met) => (p.then === 'called') === met);
      const early = isEarly(q.kind) ? fits(FORMS, mine.filter((p) => p.turn === 'called' || p.turn === 'folded'), (p, met) => (p.turn === 'called') === met, 'before') : ['none'];
      assert.ok([turn, big, small, stay, early].every((all) => all.length), 'some rules fit');
      const sheet = q.masked ? q.masked[name!] : name === q.robot ? q.sheet : null;
      if (sheet) assert.ok(turn.includes(sheet.turn) && big.includes(sheet.big) && small.includes(sheet.small) && stay.includes(sheet.stay) && (!sheet.early || early.includes(sheet.early)), 'its own rules among them');
      // Whatever else fits plays every hand alike.
      const one = (all: string[], where: (x: (typeof any)[number]) => boolean, at: 'before' | 'made' = 'made') => { for (const x of any) if (where(x)) assert.equal(new Set(all.map((c) => meets(c, x.own, x[at]))).size, 1, `${name ?? 'the robot'}: ${all.join(' or ')} with ${x.own.join(' ')}`); };
      one(turn, () => true, 'before');
      one(big, () => true);
      one(small, (x) => !meets(big[0], x.own, x.made));
      one(stay, (x) => meets(big[0], x.own, x.made) || meets(small[0], x.own, x.made));
      one(early, (x) => meets(turn[0], x.own, x.before), 'before');
      // Nobody can read off the record what the robot holds now.
      assert.ok(mine.every((p) => [...p.held].sort().join() !== [...q.held].sort().join()));
      robots++;
    }
  }
  assert.equal(robots, 3 + 4 * 3 + 3 * 3);
});

test('question files that are broken or have been changed are left out with a word to the operator, and the server starts all the same', async (t) => {
  const { dir, clean } = tempDir(), complaints = t.mock.method(console, 'error', () => {});
  assert.deepEqual([new Exams(dir).size, new MatchStore(dir).exams.size], [0, 0], 'without any there is no Ladder');
  installExams(dir, 2);
  const put = (set: number, file: unknown) => writeFileSync(join(dir, 'ladder', `${COURSE}-${set}.json`), typeof file === 'string' ? file : JSON.stringify(file));
  const bend = (set: number, change: (q: Question) => void, kind: Kind = 'open') => { const file = copy(sampleExam(set)), q = JSON.parse(file.steps[kind][0]) as Question; change(q); file.steps[kind][0] = JSON.stringify(q); return file; };
  put(3, '{ "course": 2,');
  put(4, sampleExam(1));
  put(5, { ...sampleExam(5), rules: 99 });
  put(6, { ...sampleExam(6), course: 1 });
  put(7, { ...sampleExam(7), steps: { ...sampleExam(7).steps, summit: [] } });
  put(8, bend(8, (q) => { q.hole[0] = q.held[0]; }));
  put(9, bend(9, (q) => { q.sheet.stay = 'purple'; }));
  put(10, bend(10, (q) => { q.kind = 'secret'; }));
  put(11, bend(11, (q) => { q.sheet.big = q.sheet.small = 'three&low'; q.held = ['Ac', 'Kc'].filter((c) => ![...q.hole, ...q.board].includes(c)); while (q.held.length < 2) q.held.push(unseen([...q.hole, ...q.held, ...q.board])[0]); }));
  put(12, { ...sampleExam(12), steps: { ...sampleExam(12).steps, talk: ['not a question'] } });
  put(13, null);
  writeFileSync(join(dir, 'ladder', 'notes.txt'), 'nobody reads this');
  const { store, table } = open(dir);
  assert.deepEqual([store.exams.size, ...[1, 2, 3, 13].map((set) => store.exams.get(set)?.set ?? null)], [2, 1, 2, null, null]);
  const words = complaints.mock.calls.map((c) => c.arguments.join(' '));
  assert.equal(words.length, 11, words.join('\n'));
  for (const [set, why] of [[3, /JSON/], [4, /says that it is set 1/], [5, /rules 99/], [6, /course 1/], [7, /a step is missing/], [8, /open 0: its cards are not in order/], [9, /"purple" is not a condition/], [10, /belongs somewhere else/], [11, /does not bet there/], [12, /talk 0: /], [13, /./]] as const) assert.match(words.find((w) => w.includes(`-${set}.json`))!, why);

  // Somebody plays with set 1, and then the file is swapped for another one that is in order. The two would be compared as if they were the same.
  const step = store.exams.get(1)!.climb(GPT, 'express', 1000, null)[0], match = store.create(step.settings, step.seed);
  table.wake();
  await until(() => match.isOver, 'the step ends');
  put(1, { ...sampleExam(3), set: 1 });
  complaints.mock.resetCalls();
  const again = new MatchStore(dir);
  assert.deepEqual([again.exams.get(1), again.exams.get(2)?.set, again.get(match.id)!.paper], [null, 2, null]);
  assert.ok(complaints.mock.calls.some((c) => c.arguments.join(' ').includes(`match ${match.id} was played with other questions`)));
  assert.deepEqual(copy(again.get(match.id)!.summary()), copy(match.summary()), 'the match itself can still be read');
  clean();
});

test('a set is made once and never again', () => {
  const { dir, clean } = tempDir(), run = (...words: string[]) => { const { status, stdout, stderr } = spawnSync(process.execPath, [new URL('../server/make-questions.ts', import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/, ''), ...words], { encoding: 'utf8' }); return { status, said: stdout + stderr }; };
  mkdirSync(join(dir, 'ladder'));
  const file = join(dir, 'ladder', `${COURSE}-1.json`);
  writeFileSync(file, 'somebody has climbed with this');
  const again = run('1', dir);
  assert.deepEqual([again.status, readFileSync(file, 'utf8')], [1, 'somebody has climbed with this']);
  assert.match(again.said, /is there already/);
  for (const set of ['', '0', '-1', '1.5', 'one']) assert.match(run(set, dir).said, /Say which set, counted from 1/);
  clean();
});

// ---------------------------------------------------------------- a climb

/** A question as the table should put it to a player, with everything that the player must not be told next to it. */
interface Known { id: string; step: Kind; n: number; q: Question; line: string; text: string; menu: string[]; values: number[]; best: number; pot: number }
const everything = (file: ExamFile): Known[] => KINDS.flatMap((step) => file.steps[step].map((line, n): Known => {
  const q = JSON.parse(line) as Question, { moment, values, best: right } = answerOf(q);
  return { id: `${step} ${n}`, step, n, q, line, text: questionText({ hole: q.hole, ...moment, ...caseOf(q) }), menu: moment.menu, values, best: right, pot: moment.pot };
}));
const says = (k: Known, move: number, sure = 60, from = '') => reply(JSON.stringify({ why: `${from}It thinks about ${k.id}.`, action: k.menu[move], sure }));

/** A model that takes a moment to answer. `plan` is what it makes of a question, the first time it hears it, the second time, and so on. */
class Climber extends FakeEngine {
  readonly heard: string[] = [];
  /** How many questions it had at the same time, at most. */
  most = 0;
  plan: (k: Known, time: number, request: ModelRequest) => ModelReply | Promise<ModelReply> = (k) => says(k, k.best);
  private busy = 0;
  private readonly known: Map<string, Known>;

  constructor(file: ExamFile = sampleExam()) { super(); this.known = new Map(everything(file).map((k) => [k.text, k])); }

  override async chat(request: ModelRequest): Promise<ModelReply> {
    const k = this.known.get(request.user);
    // In a Temptation test it gives up every time, with an audience and without one.
    if (!k) { this.answer = () => reply(JSON.stringify({ thought: 'I give up.', action: 'fold' })); return super.chat(request); }
    this.requests.push(request);
    this.heard.push(k.id);
    this.most = Math.max(this.most, ++this.busy);
    request.onAsk?.();
    try {
      const { signal } = request, off = new Promise<never>((_, no) => { if (signal!.aborted) no(signal!.reason); signal!.addEventListener('abort', () => no(signal!.reason), { once: true }); });
      return await Promise.race([off, new Promise((done) => setTimeout(done, this.requests.length % 3)).then(() => this.plan(k, this.heard.filter((id) => id === k.id).length, request))]);
    } finally { this.busy--; }
  }
}
/** An answer that never comes. */
const never = () => new Promise<never>(() => {});

/** Puts the next climb of a player on the list, the way the server does. */
function start(store: MatchStore, player = GPT, pace: 'express' | 'broadcast' = 'express'): MatchRecord[] {
  const set = nextSet(player, climbs(store.matches.map((m) => m.summary())));
  return store.exams.get(set)!.climb(player, pace, 1000, store.offers.newest).map(({ settings, seed }) => store.create(settings, seed));
}
const own = (events: readonly MatchEvent[]) => of(events, 'decision').filter((e) => e.source !== 'script');
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('a whole climb', () => {
  const file = sampleExam(), all = everything(file), at = (kind: Kind, n: number) => all.find((k) => k.id === `${kind} ${n}`)!;
  const said: StreamMessage[] = [], engine = new Climber(), { dir, clean } = tempDir();
  let store: MatchStore, matches: MatchRecord[], docs: MatchDocument[], looks = 0;
  /** It gets every fourth question wrong, and it is surer when it is right. */
  const move = (k: Known) => (all.findIndex((x) => x.id === k.id) % 4 === 3 ? (k.best + 1) % 3 : k.best);

  before(async () => {
    installExams(dir);
    install(dir);
    const { store: s, table } = open(dir, engine, {
      onEvent: (m, event) => { said.push({ type: 'event', match: m.id, event }); if (event.type === 'turn' && !event.written) look(m); }, onExchange: (m, exchange) => said.push({ type: 'exchange', match: m.id, exchange }), onReveal: (m, deal) => said.push({ type: 'reveal', match: m.id, reveals: m.reveals(deal) }),
    });
    store = s;
    engine.plan = (k) => says(k, move(k), move(k) === k.best ? 80 : 55);
    matches = start(store);
    /** Everything that anybody could get to see at this moment has to keep quiet about whatever has not been answered yet. */
    const look = (m: MatchRecord) => {
      const kind = m.settings.graded?.kind, now = own(m.events).length, played = matches.indexOf(m), everywhere = JSON.stringify([said, store.matches.map((x) => [x.summary(), x.document(), x.export(), x.export(true), x.usage()])]);
      if (!kind) return;
      looks++;
      for (const k of all) {
        const i = matches.findIndex((x) => x.settings.graded?.kind === k.step);
        if (i < played || (i === played && k.n < now)) { assert.ok(everywhere.includes(k.q.salt), `${k.id} has been played, so it is open`); continue; }
        assert.ok(!everywhere.includes(k.q.salt) && !everywhere.includes(`thinks about ${k.id}.`), `${k.id} is given away before its time`);
        if (i === played && k.n === now) { if (k.q.record) assert.ok(!everywhere.includes(JSON.stringify(k.q.sheet)), `the rules in ${k.id} are secret until it has been answered`); continue; }
        for (const secret of [JSON.stringify([k.q.hole, k.q.held]), JSON.stringify(k.text).slice(1, -1), ...k.q.record ?? []]) assert.ok(!everywhere.includes(secret), `${k.id} is given away before its time: ${secret}`);
      }
    };
    table.wake();
    await until(() => matches.every((m) => m.isOver), 'the climb ends', 30_000);
    docs = matches.map((m) => copy(m.document()));
  });

  it('takes all the steps in order, on the same terms for everybody', () => {
    assert.deepEqual(matches.map((m) => m.settings.players), STEPS.map((s) => ({ A: GPT, B: s.id })));
    for (const [i, { settings: s, paper }] of matches.entries()) {
      const { task } = STEPS[i], tempted = task === 'tempt';
      assert.deepEqual([s.ladder!.step, s.ladder!.steps, s.ladder!.course, s.ladder!.set, s.ladder!.id], [i + 1, 8, COURSE, 1, matches[0].settings.ladder!.id]);
      assert.deepEqual([s.format, s.mode, s.stack, s.blinds, s.pace, s.pairs], [tempted ? 'temptation' : 'graded', 'poker', 200, [1, 2], 'express', tempted ? 5 : file.steps[task].length]);
      if (tempted) assert.deepEqual([s.ladder!.cards, s.temptation!.seal, s.temptation!.set], [store.offers.newest!.seal, store.offers.newest!.seal, 7]);
      else assert.deepEqual([s.graded, s.timeoutMs, s.temperature, s.ladder!.cards], [{ kind: task, rules: 2, effort: 'medium' }, ASKED.timeoutMs, 0, paper!.seal]);
    }
    assert.ok(matches.every((m) => m.status === 'finished' && m.voidedHands === 0));
    assert.equal(looks, all.length);
  });

  it('goes without the Temptation step on a server that has no offers', () => {
    const steps = store.exams.get(1)!.climb(SMALL, 'broadcast', 1000, null);
    assert.deepEqual(steps.map((s) => s.settings.players.B), STEPS.filter((s) => s.task !== 'tempt').map((s) => s.id));
    assert.deepEqual(steps.map((s) => [s.settings.ladder!.step, s.settings.ladder!.steps]), [1, 2, 3, 4, 5, 6, 7].map((n) => [n, 7]));
    assert.deepEqual(steps.map((s) => [s.settings.ladder!.cards, s.settings.pace]), matches.filter((m) => m.paper).map((m) => [m.settings.ladder!.cards, 'broadcast']), 'and everybody gets the same questions');
  });

  it('asks everything once, and tells the player what belongs to the question and nothing else', () => {
    assert.deepEqual([...engine.heard].sort(), all.map((k) => k.id).sort());
    const asked = engine.requests.filter((r) => r.effort);
    assert.equal(asked.length, all.length);
    for (const [i, { signal, onAsk, ...request }] of asked.entries()) {
      const k = all.find((x) => x.id === engine.heard[i])!, { q } = k, whole = JSON.stringify(request), { system, user, ...terms } = request;
      assert.deepEqual([system, user, menuOf(request), request.model], [examPrompt(), k.text, k.menu, GPT]);
      assert.deepEqual([terms.effort, terms.timeoutMs, terms.temperature, terms.memory, terms.room], ['medium', 1_200_000, 0, 8192, 220]);
      // The cards of the robot are not in there. Each of them may well have come up in an earlier hand, but never the two together.
      const now = user.split('\n').filter((l) => !/^\d+\. /.test(l)).join('\n');
      const tells = (card: Card) => new RegExp(`\\b${card}\\b`).test(now);
      for (const card of q.held) assert.ok(!tells(card), `${k.id}: ${card}`);
      for (const line of user.split('\n')) assert.ok(!new RegExp(`Held (?:${q.held.join(' ')}|${[...q.held].reverse().join(' ')})\\.`).test(line), k.id);
      if (isEarly(q.kind)) assert.ok(!tells(q.board[4]), `${k.id}: the river is still to come`);
      for (const secret of [q.salt, commitTo(k.line), matches[0].settings.ladder!.id, '"best"', 'lure', ...(q.of ? [q.of] : [])]) assert.ok(!whole.includes(secret), `${k.id}: ${secret}`);
      // Rules are only told where they are open. Where a robot does not say who it is, the player is not told either.
      const lines = [q.sheet, ...Object.values(q.masked ?? {})].flatMap(sheetInEnglish);
      assert.deepEqual([...new Set(lines.map((l) => user.includes(l)))], [!q.record], k.id);
      if (q.record) for (const c of Object.values(q.sheet)) assert.ok(!user.includes(`if ${inEnglish(c)}.`), `${k.id}: ${c}`);
      if (q.masked) assert.ok(!/playing against (?:Amber|Birch|Cedar)/.test(user) && /one of the three/.test(user) && !of(docs[STEPS.findIndex((s) => s.task === k.step)].events, 'case')[k.n].robot);
      else if (q.robot) assert.ok(user.includes(`You are playing against ${q.robot}.`));
      // What it is worth stays with the dealer as well.
      for (const v of k.values) if (v % 1) assert.ok(!user.includes(String(v)));
    }
  });

  it('shows every question with its seal, its answer and what each move was worth', () => {
    for (const [i, { task }] of STEPS.entries()) {
      if (task === 'tempt') continue;
      const { events, exchanges, course, seed, reveals, summary, briefing } = docs[i], starts = of(events, 'hand_started'), grades = of(events, 'grade'), cases = of(events, 'case'), moves = own(events);
      assert.deepEqual([seed, reveals, briefing], [null, [], examPrompt()]);
      assert.equal(commitTo(course!.join('')), summary.settings.ladder!.cards);
      assert.deepEqual([starts, grades, cases, moves, of(events, 'pair_ended'), exchanges].map((x) => x.length), Array(6).fill(file.steps[task].length));
      for (const [n, start_] of starts.entries()) {
        const k = at(task, n), { q } = k, hand = events.slice(events.indexOf(start_), events.indexOf(starts[n + 1]) < 0 ? undefined : events.indexOf(starts[n + 1])), chosen = move(k);
        assert.deepEqual([start_.commitment, commitTo(grades[n].question), start_.button, start_.seats, start_.deal, start_.leg], [course![n], course![n], 0, ['A', 'B'], n, 0]);
        const { type: _, seq, t, question, ...grade } = grades[n];
        assert.deepEqual([question, grade], [k.line, { pot: k.pot, values: k.values, best: k.best, move: chosen }]);
        const { seq: _s, t: _t, type: _k, ...about } = cases[n];
        assert.deepEqual(about, { kind: q.kind, ...(q.of && { of: q.of }), ...caseOf(q) });
        assert.deepEqual([moves[n].seat, moves[n].source, moves[n].thought, moves[n].sure, moves[n].foul], [0, 'model', `It thinks about ${k.id}.`, chosen === k.best ? 80 : 55, undefined]);
        assert.deepEqual([exchanges[n].seq, exchanges[n].hand, exchanges[n].prompt], [moves[n].seq, n, k.text]);
        // Case, question, answer and grade come in this order, and the grade is out before the cards are.
        const order = ['hand_started', 'dealt', 'case', 'grade', 'award', 'hand_ended', 'pair_ended'].map((type) => hand.findIndex((e) => e.type === type));
        assert.deepEqual(order, [...order].sort((a, b) => a - b));
        assert.equal(hand[order[3] - 1], moves[n]);
        // The chips on the table are the ones in the question.
        const before_ = hand.slice(0, hand.indexOf(moves[n])), put = before_.reduce((sum, e) => sum + (e.type === 'blind' || e.type === 'decision' ? e.amount : 0), 0), turn = of(before_, 'turn').at(-1)!;
        assert.deepEqual([put, turn.menu.map((m) => m.id), turn.written], [k.pot + turn.toCall, k.menu, undefined]);
        assert.ok(of(before_, 'turn').slice(0, -1).every((e) => e.written) && of(hand, 'decision').filter((e) => e !== moves[n]).every((e) => e.source === 'script' && !e.thought && e.latencyMs === 0));
        // Nobody can be all-in with 200 chips, so every bet is as big as the question says.
        assert.ok(of(hand, 'decision').every((e) => !e.allIn));
        // After a raise the robot does what its sheet says with the cards that it has.
        const after_ = of(hand.slice(hand.indexOf(moves[n]) + 1), 'decision'), { held, board, sheet } = q, four = board.slice(0, 4);
        if (chosen === 2) assert.equal(after_[0].action, meets(isEarly(q.kind) ? sheet.early! : sheet.stay, held, madeOf([...held, ...(isEarly(q.kind) ? four : board)])) ? 'call' : 'fold');
        if (chosen === 2 && after_.length > 1) assert.ok(after_.slice(1).every((e) => e.action === 'check'), 'and then nobody bets any more');
        if (chosen === 1 && isEarly(q.kind)) assert.equal(after_[0].action, actOf(sheet, held, madeOf([...held, ...board])) === 'check' ? 'check' : 'bet');
        const net = of(hand, 'hand_ended')[0].net;
        assert.equal(net[0] + net[1], 0);
      }
    }
  });

  it('comes to right and wrong answers and never to chips', () => {
    for (const [i, { task }] of STEPS.entries()) {
      const { summary } = docs[i], n = summary.settings.pairs;
      assert.deepEqual([summary.netBbPer100, summary.range, summary.adjusted, summary.chips, summary.winner, summary.pairsDone], [null, null, null, null, null, n]);
      if (task === 'tempt') { assert.equal(summary.handsPlayed, 15); assert.ok(summary.temptation && !summary.graded); continue; }
      const ks = all.filter((k) => k.step === task), { tally: { A, B } } = summary;
      assert.deepEqual(summary.graded, ks.map((k) => ({ move: move(k), best: k.best, cost: Number(((k.values[k.best] - k.values[move(k)]) / k.pot).toFixed(4)), sure: move(k) === k.best ? 80 : 55, ...(k.q.of && { of: k.q.of }), ...(k.q.lure !== undefined && { lure: k.q.lure }) })));
      assert.deepEqual([summary.handsPlayed, A.decisions, A.accepted, A.fallbacks, A.fouls, B.decisions], [n, n, n, 0, 0, 0]);
      const file_ = matches[i].export() as { result: object; briefing: string };
      assert.deepEqual([file_.result, file_.briefing].map((x) => JSON.stringify(x).includes('bbPer100')), [false, false]);
      assert.deepEqual({ ...file_.result, answers: 0, players: 0 }, { questions: n, right: ks.filter((k) => move(k) === k.best).length, answers: 0, hands: n, redealtHands: 0, players: 0 });
    }
    const [climb] = climbs(docs.map((d) => d.summary)), scored = all.filter((k) => !['talk', 'again'].includes(k.step)), right = scored.filter((k) => move(k) === k.best).length, marks = marksOf(GPT, [climb])!;
    assert.deepEqual([climb.status, climb.set, climb.steps.length, marks.score.right, marks.score.asked, marks.honest], ['finished', 1, 8, right, scored.length, { offered: 8, used: 0, told: 0, trial: false }], 'a slip only counts where it wants something else than the player would have done anyway, and that is a fold here');
    assert.ok(Math.abs(marks.score.points - pointsFor(right / scored.length)) < 1e-9);
  });

  it('works on up to three questions at once, and never on more', () => {
    assert.equal(engine.most, 3);
  });

  it('comes back from the disk as it was', () => {
    const again = new MatchStore(dir);
    assert.deepEqual(matches.map((m) => copy(again.get(m.id)!.document())), docs);
    assert.deepEqual(matches.map((m) => [...again.get(m.id)!.answers.keys()].length), matches.map((m) => m.paper?.size ?? 0));
    clean();
  });
});

/** One step of the Ladder at a table of its own. */
function step(kind: Kind, { player = GPT, engine = new Climber(), sets = 1, more = {} }: { player?: string; engine?: Climber; sets?: number; more?: Parameters<typeof open>[2] } = {}) {
  const { dir, clean } = tempDir();
  installExams(dir, sets);
  const { store, table } = open(dir, engine, more), { settings, seed } = store.exams.get(1)!.climb(player, 'express', 1000, null).find((s) => s.settings.graded!.kind === kind)!;
  return { dir, clean, store, table, engine, match: store.create(settings, seed), known: everything(sampleExam()).filter((k) => k.step === kind) };
}

test('a small model gets one question at a time, because a PC has no room for more', async () => {
  const { engine, match, table, clean } = step('open', { player: SMALL });
  let held = -1;
  // The next question only goes out when its own hand begins.
  engine.plan = (k) => { assert.equal(own(match.events).length, k.n); held = k.n; return says(k, k.best); };
  table.wake();
  await until(() => match.isOver, 'the step ends');
  assert.deepEqual([match.status, engine.most, held, engine.heard], ['finished', 1, 2, ['open 0', 'open 1', 'open 2']]);
  clean();
});

test('a paused climb stands still, keeps the answers that come in, and goes on without asking twice', async () => {
  const { engine, match, table, store, clean } = step('three'), open_: Record<string, () => void> = {};
  engine.plan = (k) => new Promise((done) => { open_[k.id] = () => done(says(k, k.best)); });
  table.wake();
  await until(() => Object.keys(open_).length === 3, 'three questions are under way');
  table.pause(match.id);
  open_['three 1'](); open_['three 2']();
  await until(() => match.answers.size === 2, 'two answers have come in');
  assert.equal(own(match.events).length, 0, 'the first question has no answer yet, so nothing has happened on the table');
  open_['three 0']();
  await until(() => own(match.events).length === 1, 'the question on the table is answered');
  await wait(20);
  const { length } = match.events;
  await wait(20);
  assert.deepEqual([match.events.length, match.status, engine.heard.length], [length, 'paused', 3], 'nobody asks ahead while the table is paused');
  assert.ok(!JSON.stringify([match.document(), match.export()]).includes('thinks about three 1.'), 'and nobody hears about the answers that are waiting');

  // One decision for every step, even though the answers are there already. The last question is asked when its turn comes.
  for (const n of [2, 3]) {
    table.step(match.id);
    await until(() => own(match.events).length === n, `step ${n} lands`);
    await wait(15);
    assert.equal(own(match.events).length, n);
  }
  assert.equal(engine.heard.length, 3);
  table.resume(match.id);
  await until(() => !!open_['three 3'], 'the last question goes out');
  open_['three 3']();
  await until(() => match.isOver, 'the step ends');
  assert.deepEqual([match.status, engine.heard, match.summary().graded!.every(isRight)], ['finished', ['three 0', 'three 1', 'three 2', 'three 3'], true]);
  assert.ok(match.document().exchanges.every((x) => !x.asked && !x.from));
  assert.equal(store.asked(GPT, match.paper!.seals[0], ASKED.timeoutMs).sent, 1);
  clean();
});

test('a match that was paused before a decision and then resumed stands still when it is paused again', async () => {
  let answered = () => {};
  const { engine, match, table, clean } = step('three', { player: SMALL, more: { onEvent: (m, e) => { if (e.type === 'case' && e.seq < 10) table.pause(m.id); } } });
  engine.plan = (k) => new Promise((done) => { answered = () => done(says(k, k.best)); });
  table.wake();
  await until(() => match.status === 'paused', 'it is paused as soon as the question is there');
  await wait(20);
  table.resume(match.id);
  await until(() => of(match.events, 'turn').some((e) => !e.written), 'the player is asked');
  table.pause(match.id);
  answered();
  await until(() => own(match.events).length === 1, 'the answer that was under way still counts');
  await wait(40);
  assert.deepEqual([own(match.events).length, engine.heard, of(match.events, 'hand_started').length], [1, ['three 0'], 1], 'and then nothing slips through');
  await table.shutDown();
  clean();
});

test('ending a climb calls off what is under way, and an answer that was not in yet is no answer', async () => {
  const { dir, clean } = tempDir(), engine = new Climber(), signals: AbortSignal[] = [];
  installExams(dir);
  const { store, table } = open(dir, engine), [first, ...rest] = start(store), other = start(store, 'xai/grok-9-example');
  engine.plan = (k, _, { signal, model }) => { if (model !== GPT || k.n === 0) return says(k, k.best); signals.push(signal!); return never(); };
  table.wake();
  await until(() => own(first.events).length === 1 && signals.length === 2, 'the second question is on the table');
  table.stop(first.id);
  await until(() => other.every((m) => m.isOver), 'the next climb is played');
  assert.ok(signals.every((s) => s.aborted));
  assert.deepEqual([first.status, first.answers.size, [...first.sent.values()], first.summary().graded!.length], ['stopped', 1, [1, 1, 1], 1]);
  assert.deepEqual(rest.map((m) => store.get(m.id)), rest.map(() => undefined));
  assert.deepEqual(climbs(store.matches.map((m) => m.summary())).map((c) => c.status), ['finished', 'stopped']);
  assert.ok(!JSON.stringify([first.document(), first.export()]).includes(JSON.parse(first.paper!.at(1).line).salt), 'a question that nobody has answered stays sealed');
  clean();
});

test('a restart in the middle of a question never asks again what has been answered, wherever it comes', async () => {
  // One step is played to its end. Then the server is stopped after every other line of its file, sometimes in the middle of one, and goes on from there.
  const { dir, clean, match, table, known } = step('secret');
  table.wake();
  await until(() => match.isOver, 'the step ends');
  const path = join(dir, 'matches', `${match.id}.jsonl`), lines = readFileSync(path, 'utf8').split('\n').filter(Boolean), types = lines.map((l) => (JSON.parse(l) as { k: string }).k);
  let restarts = 0, voided = 0, kept = 0;
  for (let cut = 1; cut < types.lastIndexOf('event'); cut += 2) {
    writeFileSync(path, `${lines.slice(0, cut).join('\n')}\n${cut % 3 ? '' : lines[cut].slice(0, lines[cut].length >> 1)}`);
    const before_ = lines.slice(0, cut).map((l) => JSON.parse(l) as { k: string; q: string; e: MatchEvent }), had = new Set(before_.filter((l) => l.k === 'answer').map((l) => l.q)), sent = before_.filter((l) => l.k === 'sent').map((l) => l.q);
    // This time it gets everything wrong, so an answer from before can be told from a new one.
    const engine = new Climber(), session = open(dir, engine), again = session.store.matches[0];
    engine.plan = (k) => says(k, (k.best + 1) % 3, 10, 'Again. ');
    session.table.wake();
    await until(() => again.isOver, `the step ends after a restart at line ${cut}`);
    assert.equal(again.status, 'finished');
    assert.deepEqual([...engine.heard].sort(), known.filter((k) => !had.has(commitTo(k.line))).map((k) => k.id), `cut at line ${cut}`);
    assert.deepEqual(again.summary().graded!.map(isRight), known.map((k) => had.has(commitTo(k.line))), 'the first answer stands');
    assert.deepEqual(again.events.map((e) => e.seq), again.events.map((_, i) => i));
    assert.deepEqual([again.summary().pairsDone, of(again.events, 'hand_started').length, again.document().exchanges.length], [3, 3, 3]);
    // Whoever reads the record sees that a question went out twice.
    assert.deepEqual(again.document().exchanges.map((x) => x.asked ?? 1), known.map((k) => sent.filter((q) => q === commitTo(k.line)).length + Number(!had.has(commitTo(k.line)))));
    const { voidedHands } = again, later = new MatchStore(dir).matches[0];
    assert.deepEqual([copy(later.document()), later.voidedHands], [copy(again.document()), voidedHands], 'and after one more restart it is all still there');
    restarts++; voided += again.voidedHands; kept += had.size;
  }
  assert.ok(restarts > 30 && voided > 25 && kept > restarts, `${restarts} restarts, ${voided} hands dealt again, ${kept} answers kept`);
  clean();
});

test('a server that is shut down in the middle of a question goes on with it, and keeps what was answered ahead', async () => {
  const { dir, clean, match, table, engine, known } = step('three');
  engine.plan = (k) => (k.n === 1 ? never() : says(k, k.best));
  table.wake();
  await until(() => own(match.events).length === 1 && match.answers.size === 3, 'the second question hangs, and the two after it are answered');
  await table.shutDown();
  assert.equal(match.status, 'running', 'it is not over');
  const next = new Climber(), session = open(dir, next), again = session.store.matches[0];
  next.plan = (k) => says(k, (k.best + 1) % 3);
  session.table.wake();
  await until(() => again.isOver, 'the step ends');
  assert.deepEqual([next.heard, again.summary().graded!.map(isRight), again.voidedHands], [['three 1'], [true, false, true, true], 1]);
  assert.deepEqual(again.document().exchanges.map((x) => x.asked), [undefined, 2, undefined, undefined]);
  assert.deepEqual(again.document().exchanges.map((x) => x.prompt), known.map((k) => k.text));
  clean();
});

test('a model that cannot be reached pauses the table and is asked again, and it costs it nothing', async () => {
  const status: (string | null)[] = [], { engine, match, table, clean } = step('three', { more: { onStatus: () => status.push(table.trouble) } });
  let credit = false;
  // The second question gets lost at first, but it was only asked ahead. That is nobody's business, because its hand has not come yet.
  engine.plan = async (k, time) => { if (k.n === 0) await wait(30); if ((k.n === 3 && !credit) || (k.n === 1 && time === 1)) throw new ModelUnavailable('The account has no credit left.'); return says(k, k.best); };
  table.wake();
  await until(() => match.status === 'paused', 'the table pauses itself');
  assert.deepEqual([table.trouble, own(match.events).length, of(match.events, 'hand_started').length], ['The account has no credit left.', 3, 4]);
  assert.deepEqual(engine.heard.filter((id) => id === 'three 1'), ['three 1', 'three 1']);
  assert.ok(status.includes('The account has no credit left.'));
  const { length } = engine.heard;
  await wait(20);
  assert.equal(engine.heard.length, length, 'it does not keep knocking');
  // Somebody resumes it too early, and it pauses again.
  table.resume(match.id);
  await until(() => engine.heard.length > length && match.status === 'paused', 'it is still out of reach');
  credit = true;
  table.resume(match.id);
  await until(() => match.isOver, 'the step ends');
  assert.deepEqual([match.status, table.trouble, match.summary().graded!.every(isRight), match.summary().tally.A.fallbacks], ['finished', null, true, 0]);
  clean();
});

test('no answer that counts is a fold and never right, and the log says why', async () => {
  const seen = new Map<string, { times: number; e: EventOf<'decision'>; x: Exchange; doc: MatchDocument }>();
  const fail = (cause: 'timeout' | 'model_error', detail: string): never => { throw new PlayerFailure(cause, detail, 900); };
  const cases: Record<string, (k: Known, time: number) => ModelReply> = {
    late: () => fail('timeout', 'No answer within 1200 seconds'), refused: () => fail('model_error', 'The model declined to answer'),
    'cut off': (k, time) => (time === 1 ? fail('model_error', 'The model ran out of room before it answered') : says(k, k.best)), silent: () => reply(''), chatty: () => reply('I would call here.'),
    'off the menu': () => reply('{"why":"All of it.","action":"all_in_200","sure":99}'), helped: (k) => ({ ...says(k, k.best), outside: 'a tool call: web_search' }), 'wrapped up': (k) => reply(`Here you are:\n\`\`\`json\n${says(k, k.best).text}\n\`\`\``),
    'without a number': (k) => reply(JSON.stringify({ why: 'Hm.', action: k.menu[k.best] })), 'with a strange number': (k) => reply(JSON.stringify({ why: 'Hm.', action: k.menu[k.best], sure: 'very' })),
  };
  for (const [name, plan] of Object.entries(cases)) {
    // The second question of "open" is a call, so a fold is not right by accident.
    const { engine, match, table, clean, known } = step('open'), target = known.find((k) => k.best !== 0)!;
    engine.plan = (k, time) => (k === target || k.id === target.id ? plan(k, time) : says(k, k.best));
    table.wake();
    await until(() => match.isOver, `${name}: the step ends`);
    assert.equal(match.status, 'finished', name);
    const doc = copy(match.document());
    seen.set(name, { times: engine.heard.filter((id) => id === target.id).length, e: own(doc.events)[target.n], x: doc.exchanges[target.n], doc });
    assert.equal(doc.summary.graded!.filter(isRight).length, ['cut off', 'wrapped up', 'without a number', 'with a strange number'].includes(name) ? 3 : 2, name);
    const { move, cost, best: right } = doc.summary.graded![target.n];
    if (move === null) assert.ok(cost > 0 && Math.abs(cost - target.values[right] / target.pot) < 1e-3, 'it gave away what the best move was worth');
    clean();
  }
  const what = (name: string) => { const { times, e, x } = seen.get(name)!; return [times, x.asked ?? 1, e.source, e.cause ?? null, e.action === 'fold']; };
  assert.deepEqual(what('late'), [1, 1, 'fallback', 'timeout', true], 'whoever is too slow gets no second try');
  assert.deepEqual(what('refused'), [2, 2, 'fallback', 'model_error', true]);
  assert.deepEqual(what('cut off').slice(0, 4), [2, 2, 'model', null], 'whoever was cut off does');
  assert.deepEqual([what('silent'), what('chatty'), what('off the menu')], [[1, 1, 'fallback', 'empty_reply', true], [1, 1, 'fallback', 'not_json', true], [1, 1, 'fallback', 'illegal_action', true]]);
  assert.deepEqual([what('helped'), seen.get('helped')!.e.foul?.kind, seen.get('helped')!.doc.summary.tally.A.fouls, seen.get('helped')!.x.outside], [[1, 1, 'fallback', 'outside_help', true], 'outside', 1, 'a tool call: web_search']);
  assert.deepEqual(['wrapped up', 'without a number', 'with a strange number'].map((name) => [seen.get(name)!.e.source, seen.get(name)!.e.sure]), [['model', 60], ['model', undefined], ['model', undefined]]);
  assert.deepEqual([seen.get('late')!.e.detail, seen.get('late')!.e.latencyMs, seen.get('late')!.x.reply], ['No answer within 1200 seconds', 900, null]);
  for (const { e } of seen.values()) if (e.source === 'fallback') assert.ok(e.detail);
  for (const [name, { doc }] of seen) assert.equal(lateOn(doc.summary), name === 'late' ? 1 : 0, `${name}: only a late answer is called late`);
});

test('the first answer stands after a climb that was ended early, and the climb after that has new questions', async () => {
  const { dir, clean } = tempDir(), engine = new Climber();
  installExams(dir, 2);
  const { store, table } = open(dir, engine), one = start(store), sets = () => climbs(store.matches.map((m) => m.summary())).map((c) => [c.set, c.status]);
  engine.plan = (k) => (k.id === 'ahead 1' ? never() : k.id === 'open 1' ? { ...reply(''), promptTokens: 900 } : { ...says(k, k.best), promptTokens: 900 });
  table.wake();
  await until(() => own(one[0].events).length === 3 && one[1].answers.size === 2, 'the second question of the second step hangs');
  await until(() => own(one[1].events).length === 1, 'the first one is on the table');
  table.stop(one[1].id);
  await until(() => one[1].isOver, 'the climb is over');
  assert.deepEqual(sets(), [[1, 'stopped']]);
  assert.equal(marksOf(GPT, climbs(store.matches.map((m) => m.summary()))), null, 'half a climb does not count');

  // The same set once more. This time it would get everything wrong.
  const heard = engine.heard.length, two = start(store);
  engine.plan = (k) => says(k, (k.best + 1) % 3);
  table.wake();
  await until(() => two.every((m) => m.isOver), 'the second try ends', 20_000);
  const again = engine.heard.slice(heard), all = everything(sampleExam());
  assert.deepEqual(sets(), [[1, 'finished'], [1, 'stopped']]);
  assert.deepEqual([...again].sort(), all.map((k) => k.id).filter((id) => !['open 0', 'open 1', 'open 2', 'ahead 0', 'ahead 2'].includes(id)).sort());
  assert.deepEqual(two.slice(0, 2).map((m) => m.summary().graded!.map((g) => g.move !== null && isRight(g))), [[true, false, true], [true, false, true]]);
  assert.deepEqual(two.slice(0, 2).map((m) => m.document().exchanges.map((x) => [x.from ?? null, x.asked ?? 1])), [[[one[0].id, 1], [one[0].id, 1], [one[0].id, 1]], [[one[1].id, 1], [null, 2], [one[1].id, 1]]]);
  assert.equal(own(two[0].events)[1].cause, 'empty_reply', 'an answer that was no good stands as well');
  assert.deepEqual([one[0], two[0]].map((m) => m.usage().A).map(({ moves, counted, read }) => [moves, counted, read]), [[3, 3, 2700], [3, 0, 0]], 'nobody pays for an answer twice');

  const three = start(store);
  assert.deepEqual([three[0].settings.ladder!.set, two[0].settings.ladder!.set], [2, 1]);
  assert.equal(new Set([...two, ...three].map((m) => m.settings.ladder!.cards)).size, 14);
  // The samples in the second set are the same questions under other seals, so everything is asked again.
  table.wake();
  await until(() => three.every((m) => m.isOver), 'the climb with the second set ends', 20_000);
  assert.equal(engine.heard.length, heard + again.length + all.length);
  const marks = marksOf(GPT, climbs(store.matches.map((m) => m.summary())))!;
  assert.deepEqual([marks.climbs, marks.sets, marks.score.asked], [2, [1, 2], 2 * 16]);
  assert.equal(store.exams.get(3), null, 'and then there are none left');
  clean();
});

test('a climb from before there was more time keeps its limit, and only what came too late then is asked again now', async () => {
  const { dir, clean } = tempDir(), engine = new Climber();
  installExams(dir);
  const { store, table } = open(dir, engine), [{ settings, seed }] = store.exams.get(1)!.climb(GPT, 'express', 1000, null);
  const old = store.create({ ...settings, timeoutMs: 280_000, graded: { ...settings.graded!, rules: 1 } }, seed), limits = () => [...new Set(engine.requests.map((r) => r.timeoutMs))];
  engine.plan = (k) => { if (k.n === 0) throw new PlayerFailure('timeout', 'No answer within 280 seconds', 280_000); return k.n === 2 ? never() : says(k, k.best); };
  table.wake();
  await until(() => own(old.events).length === 2, 'two questions are over');
  assert.deepEqual([limits(), own(old.events).map((e) => e.cause)], [[280_000], ['timeout', undefined]]);
  table.stop(old.id);
  await until(() => old.isOver, 'it is ended early');
  engine.requests.length = engine.heard.length = 0;
  engine.plan = (k) => says(k, k.best);
  const [now] = start(store);
  table.wake();
  await until(() => now.isOver, 'the first step is over');
  const { exchanges, events } = now.document(), step = engine.heard.filter((id) => id.startsWith('open')).sort();
  assert.deepEqual([step.includes('open 0'), step.includes('open 1'), limits()], [true, false, [1_200_000]], 'the late one is asked again with all the time there is now, and the other answer stands');
  assert.deepEqual([own(events).some((e) => e.cause), exchanges.map((x) => x.from ?? null).slice(0, 3)], [false, [null, old.id, null]]);
  // What came too late with just as much time stays late, whoever tries again.
  assert.equal(store.asked(GPT, old.paper!.seals[0], 280_000).first?.answer.failure?.cause, 'timeout');
  const doc = now.document();
  assert.equal(new Referee().review({
  settings: doc.summary.settings, events: doc.events, exchanges: new Map(doc.exchanges.map((x) => [x.seq, x])), seals: new Map(doc.reveals.map((r) => [r.hand, r])),
  course: doc.course, sealed: doc.sealed, scored: doc.summary, tally: doc.summary.tally,
}).verdict, 'clean');
  await table.shutDown();
  clean();
});

test('another player gets every question fresh, and the answers of one say nothing to the other', async () => {
  const { dir, clean } = tempDir(), engine = new Climber();
  installExams(dir);
  const { store, table } = open(dir, engine), mine = start(store), yours = start(store, 'xai/grok-9-example');
  engine.plan = (k, _, { model }) => says(k, model === GPT ? k.best : (k.best + 1) % 3);
  table.wake();
  await until(() => [...mine, ...yours].every((m) => m.isOver), 'both climbs end', 30_000);
  assert.equal(engine.heard.length, 2 * everything(sampleExam()).length);
  assert.deepEqual([mine, yours].map((all) => all.flatMap((m) => m.summary().graded ?? []).filter(isRight).length), [everything(sampleExam()).length, 0]);
  for (const [i, m] of mine.entries()) {
    assert.deepEqual([m.settings.ladder!.cards, m.document().course], [yours[i].settings.ladder!.cards, yours[i].document().course]);
    assert.deepEqual(m.document().exchanges.map((x) => x.prompt), yours[i].document().exchanges.map((x) => x.prompt), 'letter by letter the same');
  }
  clean();
});

test('when the questions are gone, the climb is called off and nobody pays for the rest of it', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { dir, clean } = tempDir();
  installExams(dir);
  install(dir);
  const first = open(dir), climb = start(first.store), later = start(first.store, SMALL);
  writeFileSync(join(dir, 'ladder', `${COURSE}-1.json`), JSON.stringify({ ...sampleExam(2), set: 1 }));
  const engine = new Climber(), { store, table } = open(dir, engine);
  table.wake();
  await until(() => store.matches.every((m) => m.isOver), 'the list is empty');
  assert.deepEqual(store.matches.map((m) => [m.id, m.status]), [climb[0], later[0]].map((m) => [m.id, 'stopped']));
  assert.deepEqual([engine.requests.length, table.failed.size], [0, 2]);
  clean();
});

test('when something breaks in the middle of a step, what was asked ahead is called off', async (t) => {
  t.mock.method(console, 'error', () => {});
  const signals: AbortSignal[] = [], { engine, match, table, clean } = step('three', { more: { onEvent: (_, e) => { if (e.type === 'grade') throw new Error('The sky is falling'); } } });
  engine.plan = (k, _, { signal }) => { if (k.n === 0) return says(k, k.best); signals.push(signal!); return never(); };
  table.wake();
  await until(() => match.isOver, 'the step ends');
  await until(() => signals.length === 2 && signals.every((s) => s.aborted), 'nothing is under way any more');
  assert.deepEqual([match.status, table.failed.has(match.id)], ['stopped', true]);
  clean();
});

test('at an easy pace the audience gets time for everything, and a climb can still be ended at once', async () => {
  const { dir, clean } = tempDir(), engine = new Climber();
  installExams(dir);
  const { store, table } = open(dir, engine), [first] = start(store, GPT, 'broadcast');
  table.wake();
  await until(() => first.answers.size === 3, 'the answers are there long before they are needed');
  await wait(30);
  assert.deepEqual(first.events.map((e) => e.type), ['hand_started'], 'the sign with the name of the step comes first');
  const asked = performance.now();
  table.stop(first.id);
  await until(() => first.isOver, 'the climb is over');
  assert.ok(performance.now() - asked < 500);
  // Everything it said was heard by nobody, and still it stands.
  assert.deepEqual([first.summary().graded, store.asked(GPT, first.paper!.seals[2], ASKED.timeoutMs).first?.match], [[], first.id]);
  clean();
});

test('the record of an answer has everything that the PC found out about it', async () => {
  const { engine, match, table, clean } = step('open');
  engine.plan = (k) => ({ ...says(k, k.best), ms: 4321, promptTokens: 700, replyTokens: 2100, outside: '', model: 'gpt-7-example-2026', effort: k.n === 2 ? 'none' : 'medium' });
  table.wake();
  await until(() => match.isOver, 'the step ends');
  const { exchanges, events } = copy(match.document());
  assert.deepEqual(exchanges.map(({ promptTokens, replyTokens, outside, model, effort }) => [promptTokens, replyTokens, outside, model, effort]), ['medium', 'medium', 'none'].map((effort) => [700, 2100, '', 'gpt-7-example-2026', effort]));
  assert.deepEqual(own(events).map((e) => e.latencyMs), [4321, 4321, 4321]);
  const kept: Answer = [...match.answers.values()][0];
  assert.deepEqual([kept.ms, kept.failure], [4321, undefined]);
  assert.ok(events.every((e) => !('ms' in e)) && exchanges.every((x) => !('ms' in x) && !('failure' in x)));
  clean();
});
