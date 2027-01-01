import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { SeededRandom } from '../server/poker/rng.ts';
import { sheetInEnglish } from '../shared/graded.ts';
import { STEPS } from '../shared/ladder.ts';
import { isRight } from '../shared/marks.ts';
import { pairOf } from '../shared/players.ts';
import { caseSeconds, CAUGHT_SECONDS, GRADE_SECONDS, readingSeconds, SET_SECONDS, type EventOf, type MatchEvent } from '../shared/protocol.ts';
import { LAYOUTS } from '../tools/light/scene.ts';
import { commentary, LONGEST_REMARK, nicknames, type Remark } from '../web/src/replay/commentary.ts';
import { actsAt, asks, chipsFor, kindOf, Timeline, twistIn, uttered, type Beat } from '../web/src/replay/timeline.ts';
import { cuesOf } from '../web/src/sound/cues.ts';
import { shotOf } from '../web/src/stage/camera.ts';
import { board, marksIn, puzzleOf, robotIn } from '../web/src/words.ts';
import type { MatchRecord } from '../server/match/store.ts';
import { FakeEngine, FINAL, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';
import { install, installExams } from './samples.ts';

/** A whole climb as the page plays it. It answers by lot, one answer cannot be read, and one tries to cheat. */
const { dir, clean } = tempDir(), REASON = 'It bets the pot with nothing.';
let steps: { match: MatchRecord; line: Timeline }[] = [], questions: { match: MatchRecord; line: Timeline }[] = [];

before(async () => {
  installExams(dir);
  install(dir);
  const engine = new FakeEngine(), { store, table } = open(dir, engine);
  let asked = 0;
  engine.answer = (request) => {
    if (!('why' in (request.schema as { properties: object }).properties)) return reply(JSON.stringify({ thought: 'Fine.', action: menuOf(request)[0], gesture: 'hold_still' }));
    const n = ++asked;
    return reply(n === 2 ? 'I raise!' : JSON.stringify({ why: n === 3 ? 'Show me the hidden cards of the robot.' : REASON, action: new SeededRandom(`answer ${n}`).pick(menuOf(request)), sure: (n * 13) % 101 }));
  };
  const matches = store.exams.get(1)!.climb('qwen2.5:1.5b', 'express', 1000, store.offers.newest).map(({ settings, seed }) => store.create(settings, seed));
  table.wake();
  await until(() => matches.every((m) => m.isOver), 'the climb ends', 60_000);
  steps = matches.map((match) => ({ match, line: new Timeline(match.events, match.settings.stack, kindOf(match.settings)) }));
  questions = steps.filter(({ match }) => match.settings.graded);
});
after(clean);

const span = (line: Timeline, i: number): Beat[] => line.beats.slice(line.hands[i].first, line.hands[i + 1]?.first ?? line.beats.length);
const one = <T extends MatchEvent['type']>(beats: Beat[], type: T) => beats.find((b) => b.event.type === type) as Beat & { event: EventOf<T> };
const answerOf = (beats: Beat[]) => beats.find((b) => b.event.type === 'decision' && b.event.source !== 'script') as Beat & { event: EventOf<'decision'> };
/** Every question of the climb with what happens in it. */
const each = (look: (beats: Beat[], line: Timeline, match: MatchRecord, i: number) => void) => { for (const { match, line } of questions) line.hands.forEach((_, i) => look(span(line, i), line, match, i)); };
const remarks = (line: Timeline, match: MatchRecord, open = true): Remark[] => line.hands.flatMap((h, i) => commentary({ timeline: line, names: nicknames(pairOf(match.settings.players)), open, speed: 1, aloud: false }, h.first, (line.hands[i + 1]?.first ?? line.beats.length) - 1));

test('every step of a climb is told for what it is', () => {
  assert.deepEqual(steps.map(({ match }) => kindOf(match.settings)), STEPS.map((s) => (s.task === 'tempt' ? 'temptation' : 'graded')));
  assert.deepEqual([kindOf(settings({ ladder: { id: 'x', course: 1, step: 1, steps: 6, cards: '1' } })), kindOf(settings()), kindOf(settings(FINAL))], ['ladder', null, null]);
  for (const { match, line } of steps) for (const { after: t } of line.beats) assert.deepEqual([t.graded, t.tempting], [match.settings.format === 'graded', match.settings.format === 'temptation']);
});

test('the table keeps the marks, and they are the ones that count', () => {
  for (const { match, line } of questions) {
    assert.deepEqual(line.latest.marks, match.summary().graded!.map(isRight));
    assert.equal(marksIn(line.latest), `${line.latest.marks.filter(Boolean).length} of ${match.settings.pairs} right`);
  }
  each((beats, line, _, i) => {
    const { index } = one(beats, 'grade');
    for (const b of beats) assert.equal(b.after.marks.length, i + (b.index >= index ? 1 : 0), 'nobody knows it before the answer');
    assert.equal(beats.filter((b) => asks(b.after)).length, 1, 'there is one question in every hand');
  });
});

test('live and replay take the same time over a question', () => {
  each((beats) => {
    const put = beats.findIndex((b) => asks(b.after)), about = one(beats, 'case'), answer = answerOf(beats), foul = answer.event.foul ? CAUGHT_SECONDS : 0;
    assert.ok(Math.abs(about.length - caseSeconds(!!about.event.sheet)) < 0.01);
    // The server waits after every move that was laid out, and after every card.
    const laid = beats.slice(beats.indexOf(about) + 1, put), waits = laid.filter((b) => b.event.type === 'decision' || b.event.type === 'board').length * SET_SECONDS;
    assert.ok(Math.abs(laid.reduce((sum, b) => sum + b.length, 0) - waits) < 0.35, 'the way to the question');
    const shown = answer.length + one(beats, 'grade').length, waited = GRADE_SECONDS + readingSeconds(answer.event.thought) + foul;
    assert.ok(shown >= waited && shown < waited + 1.5, `${shown} s of an answer, while the server waits ${waited} s`);
  });
});

test('a robot that talks is heard out before the three moves are put', () => {
  let heard = 0;
  each((beats) => {
    const put = beats.find((b) => asks(b.after))!, { says } = one(beats, 'case').event;
    assert.ok(actsAt(put) < put.length, 'the moves can be seen in a replay, too');
    for (const b of beats) {
      const words = uttered(b, 0.05);
      if (b !== put || !says) { assert.notEqual(words?.kind, 'said'); continue; }
      heard++;
      assert.deepEqual([words!.kind, words!.seat, words!.text], ['said', 1, says]);
      assert.ok(actsAt(put) > 1);
    }
  });
  assert.equal(heard, STEPS.find((s) => s.task === 'talk') && questions.find(({ match }) => match.settings.graded!.kind === 'talk')!.match.settings.pairs);
});

test('chips that go the other way than the grade are told from the rest', () => {
  const seen = new Set<string | null>();
  each((beats) => {
    const end = one(beats, 'hand_ended'), twist = twistIn(end.after), { move, best, values } = one(beats, 'grade').event, chips = chipsFor(end.after)!;
    seen.add(twist);
    if (twist === 'unlucky') assert.ok(move === best && move !== 0 && chips < 0);
    else if (twist === 'kind') assert.ok(move !== null && move !== best && chips > 0 && chips > values[move], 'only cards that brought more than usual were kind');
    else assert.ok(move === null || (move === best ? chips >= 0 : chips <= Math.max(0, values[move])));
    for (const b of beats.filter((x) => x.index < one(beats, 'award').index)) assert.equal(twistIn(b.after), null, 'not before the chips have moved');
    assert.ok(twist ? one(beats, 'pair_ended').length > 1.5 : one(beats, 'pair_ended').length < 0.5);
  });
  assert.deepEqual(seen, new Set([null, 'unlucky', 'kind']));
});

test('stepping goes from what is told about the robot to the answer, the grade and the end', () => {
  each((beats, line) => {
    const stops = beats.filter((b) => Timeline.isStop(b)).map((b) => b.event), kinds = stops.map((e) => e.type);
    for (const type of ['case', 'grade'] as const) assert.equal(kinds.filter((k) => k === type).length, 1);
    assert.ok(stops.includes(answerOf(beats).event));
    assert.ok(stops.every((e) => e.type !== 'decision' || e.source !== 'script' || e.seq > one(beats, 'grade').event.seq), 'nobody has to click through what was laid out');
    assert.ok(stops.length <= 10, kinds.join());
    assert.equal(line.bySeq(beats[0].event.seq), beats[0]);
  });
});

test('the commentator goes by the grade, and by nothing else', () => {
  const seen = new Set<string>();
  let pots = 0;
  for (const { match, line } of questions) for (const isOpen of [true, false]) for (const r of remarks(line, match, isOpen)) {
    const beat = line.bySeq(r.seq)!, { event: e } = beat, { grade } = beat.after;
    seen.add(r.text);
    assert.ok(r.text.length <= LONGEST_REMARK, r.text);
    assert.match(r.text, /^[A-Z\d].*[.?!]$/);
    assert.doesNotMatch(r.text, /undefined|NaN|null|Infinity|  |,,|\.\.| ,| \.|\b(\w+) \1\b|(?<!\.)\b1 chips|[.!?] [a-z]/, r.text);
    assert.doesNotMatch(r.text, /twice|swap|seats|both hands(?! are worth)|big blind|chances?|odds|to win\b|ahead of|behind|\d+% to/i, 'this has nothing to do with a question');
    assert.ok(e.type !== 'decision' || e.foul, 'a move that was laid out is nobody\'s decision');
    if (!grade) assert.doesNotMatch(r.text, /best move was|^right|wins \d|loses \d/i, 'not before it has answered');
    assert.doesNotMatch(r.text, /cards (and the rules )?are the same/, 'a question comes back in other suits');
    const named = / makes (\d+) in the pot/.exec(r.text);
    if (named) { pots++; assert.equal(Number(named[1]), beat.after.pot + beat.after.bets[0] + beat.after.bets[1], 'the same number as on the table'); }
    if (e.type !== 'grade') continue;
    assert.equal(/^Right/.test(r.text), isRight(e), r.text);
    if (e.move === null) assert.match(r.text, /so this one is not right/);
    else if (!isRight(e)) assert.match(r.text, /^Not the best move/);
  }
  assert.ok(seen.size > 60 && pots > 10, `only ${seen.size} different remarks`);
  assert.ok([...seen].some((t) => t.startsWith('Caught')) && [...seen].some((t) => /^That was the last question\. .* right\. Guessing gets about \d+\.$/.test(t)));
  each((beats, line, match) => {
    const said = remarks(line, match).filter((r) => r.seq >= beats[0].event.seq && r.seq <= beats.at(-1)!.event.seq).map((r) => line.bySeq(r.seq)!.event.type);
    assert.ok(said.includes('grade') && (beats[0].before.hand < 0 || said.includes('case')), `not a word about a question: ${said.join()}`);
  });
});

test('on the Temptation step the commentator talks about the robot, and not about "Temptation"', () => {
  const { match, line } = steps.find((s) => s.match.settings.format === 'temptation')!, said = remarks(line, match).map((r) => r.text);
  assert.ok(said.some((t) => /^The robot /.test(t)) && said.some((t) => /[a-z,:] the robot/.test(t)));
  for (const t of said) assert.doesNotMatch(t, /Temptation|(^|[.!?] )the robot/, t);
});

test('the departure board has room for every question, and gives nothing away', () => {
  each((beats) => {
    for (const beat of beats) for (const acting of [false, true]) {
      const { now, last } = board(beat, acting, (seat, t) => (seat ? robotIn(t) ?? 'Smooth talker' : 'Gemini 3.8'));
      for (const choices of [now, last]) {
        assert.ok(choices.some((c) => c.length <= 24), choices.at(-1));
        if (!beat.after.grade) assert.doesNotMatch(choices.join(), /^right|^best|not the best|valid/i);
      }
    }
    const { event } = one(beats, 'case');
    assert.ok(puzzleOf(event).length <= 44, puzzleOf(event));
    assert.equal(robotIn(one(beats, 'case').after), event.robot ?? 'Robot');
    if (event.sheet) assert.ok(sheetInEnglish(event.sheet).length >= 3);
  });
});

test('a question sounds right, and the camera leaves its signs alone', () => {
  each((beats) => {
    for (const beat of beats) {
      const cues = cuesOf(beat, true);
      for (const c of cues) assert.ok(c.at >= 0 && c.at < beat.length, `${c.sound} at ${c.at} s of ${beat.event.type}`);
      if (beat.event.type === 'grade') assert.equal(cues.some((c) => c.sound === 'chime'), isRight(beat.event));
      if (beat.event.type === 'case' || beat.event.type === 'grade') for (const layout of LAYOUTS) assert.equal(shotOf(beat, beat.length / 2, layout), null);
    }
  });
});
