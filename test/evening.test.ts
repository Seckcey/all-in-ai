import assert from 'node:assert/strict';
import { test } from 'node:test';
import { billing, meetings, minutesLeft, outcome, programme, timetable, winnerOf } from '../shared/evening.ts';
import { forecast } from '../shared/forecast.ts';
import type { MatchSummary } from '../shared/protocol.ts';
import { Evening } from '../server/evening.ts';
import type { Dealt } from '../server/match/exam.ts';
import type { MatchStore } from '../server/match/store.ts';
import { ModelUnavailable } from '../server/players/engine.ts';
import type { Note } from '../server/push.ts';
import { firstClimb } from './first-ladder.ts';
import { FakeEngine, FINAL, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';
import { install, installExams } from './samples.ts';

const MINUTE = 60_000, QWEN = 'qwen2.5:1.5b';
const robots = { players: { A: 'baseline', B: 'cardsharp' }, pairs: 1 };

/** A table with somebody watching over it, and everything that was said to the phones. */
function watched(dir: string, engine = new FakeEngine()) {
  const said: (Note & { to: string })[] = [], line = { stalled: false };
  const hall = open(dir, engine, { onStatus: () => evening.look() }), evening = new Evening(dir, hall.store, hall.table, line, (note, to) => said.push({ ...note, to }));
  return { ...hall, evening, said, line, engine };
}
/** Puts a climb up the present Ladder on the programme, the way the server does it. */
const climb = (store: MatchStore, player: string) => store.exams.get(1)!.climb(player, 'express', 1000, store.offers.newest).map(({ settings: s, seed }: Dealt) => store.create(s, seed));
/** An engine that hangs from a certain question on, until it is let go. */
function hanging(from: number) {
  const engine = new FakeEngine();
  let go = () => {};
  const free = new Promise<void>((resolve) => { go = resolve; });
  engine.before = (n) => (n >= from ? free : undefined);
  return { engine, go };
}

test('an evening is everything played since the table was empty, and its end is told once', async () => {
  const { dir, clean } = tempDir(), { store, table, evening, said } = watched(dir);
  const ids = [settings(robots), settings(robots), settings({ ...robots, ...FINAL })].map((s, i) => store.create(s, `evening ${i}`).id);
  table.wake();
  await until(() => evening.status?.over === true, 'the evening is over');
  assert.deepEqual(evening.status!.matches, ids);
  const [first, second, end] = said;
  assert.equal(said.length, 3);
  assert.deepEqual([first.to, second.to, end.to], ['every', 'every', 'all']);
  assert.match(first.body, /^1 of 3 played\. Next: Baseline bot against Card sharp\.$/);
  assert.match(second.body, /^2 of 3 played\./);
  assert.equal(end.title, 'The evening is over');
  assert.match(end.body, /^All 3 matches were played in 1 min\. .+\. .+\. .+\.$/);
  assert.equal(end.url, '/tonight');

  // A later match is the start of another evening, and a single one is told by its result.
  evening.look();
  assert.equal(said.length, 3);
  const later = store.create(settings({ ...robots, ...FINAL }), 'another day');
  table.wake();
  await until(() => later.isOver && evening.status!.over, 'the later match is over');
  assert.deepEqual(evening.status!.matches, [later.id]);
  assert.match(said.at(-1)!.title, / beat /);
  assert.equal(said.at(-1)!.url, `/match/${later.id}`);
  clean();
});

test('an evening goes on after a restart, and nothing is told twice', async () => {
  const { dir, clean } = tempDir(), { engine, go } = hanging(5), before = watched(dir, engine);
  const first = before.store.create(settings(robots), 'one'), second = before.store.create(settings({ pairs: 1 }), 'two');
  before.table.wake();
  await until(() => engine.requests.length >= 5, 'the second match has begun');
  const { since } = before.evening.status!;
  assert.equal(before.said.length, 1);
  const closed = before.table.shutDown();
  go();
  await closed;

  const after = watched(dir);
  after.evening.look();
  assert.deepEqual([after.evening.status!.since, after.evening.status!.matches, after.evening.status!.over], [since, [first.id, second.id], false]);
  after.table.wake();
  await until(() => after.evening.status!.over, 'it is over');
  assert.equal(after.said.length, 1);
  assert.match(after.said[0].body, /^All 2 matches/);
  assert.ok(after.evening.status!.used[QWEN].read > 0 && !after.evening.status!.used.baseline);
  clean();
});

test('nobody is told that it is over when they have ended it themselves', async () => {
  const { dir, clean } = tempDir(), { engine, go } = hanging(3), { store, table, evening, said } = watched(dir, engine);
  const match = store.create(settings(), 'stopped');
  store.create(settings(), 'never begun');
  table.wake();
  await until(() => engine.requests.length >= 3, 'it has begun');
  assert.equal(evening.status!.matches.length, 2);
  // Calling off the rest leaves the match on the table alone.
  assert.equal(table.clear(), 1);
  assert.deepEqual([evening.status!.matches, match.isOver], [[match.id], false]);
  table.stop(match.id);
  go();
  await until(() => evening.status!.over, 'it is over');
  assert.deepEqual(said, []);
  clean();
});

test('a match that breaks off by itself is worth a message', async () => {
  const { dir, clean } = tempDir(), { store, table, evening, said, engine } = watched(dir), error = console.error;
  engine.answer = () => { throw new Error('Something nobody has thought of'); };
  store.create(settings({ pairs: 1 }), 'broken');
  console.error = () => {};
  table.wake();
  await until(() => evening.status?.over === true, 'it has broken off');
  console.error = error;
  assert.deepEqual(said.map((n) => n.title), ['Qwen 2.5 against Llama 3.2 was ended early']);
  clean();
});

test('calling off the rest does not cut a climb in half', async () => {
  const { dir, clean } = tempDir(), { engine, go } = hanging(3);
  installExams(dir);
  install(dir);
  const { store, table, evening } = watched(dir, engine);
  climb(store, QWEN);
  climb(store, 'llama3.2:1b');
  table.wake();
  await until(() => engine.requests.length >= 3, 'the first climb has begun');
  assert.equal(programme(evening.status!.matches, store.matches.map((m) => m.summary())).length, 2);
  table.clear();
  const [entry, ...others] = programme(evening.status!.matches, store.matches.map((m) => m.summary()));
  assert.deepEqual([others.length, entry.matches.length, entry.state, billing(entry)], [0, 8, 'now', 'Qwen 2.5 climbs the Ladder']);
  void table.shutDown();
  go();
  clean();
});

test('a climb is told by its score and its place, one that was ended early by its steps, and an old one by its robots', async () => {
  const { dir, clean } = tempDir(), { engine, go } = hanging(100);
  installExams(dir);
  install(dir);
  engine.answer = (request) => reply(JSON.stringify({ why: 'The rules say so.', thought: 'Now.', action: menuOf(request)[1], sure: 60, say: '' }));
  const { store, table, evening, said } = watched(dir, engine), climbs = [QWEN, 'llama3.2:1b'].map((player) => climb(store, player)), old = firstClimb('secret', 'llama3.2:1b').slice(0, 1).map(({ settings: s, seed }) => store.create(s, seed));
  table.wake();
  await until(() => climbs[1].every((m) => m.isOver), 'both have climbed');
  await until(() => old[0].events.length > 0, 'the old climb has begun');
  assert.deepEqual(said.map((n) => n.title.replace(/−?\d+(?= on)/, 'n')), ['Qwen 2.5 scored n on the Ladder', 'Llama 3.2 scored n on the Ladder, now in place 1 of 2']);
  assert.deepEqual(said.map((n) => n.url), ['/leaderboard', '/leaderboard']);
  const all = store.matches.map((m) => m.summary()), [first] = programme(evening.status!.matches, all);
  assert.match(outcome(first), /^Qwen 2\.5 scored −?\d+ on the Ladder$/, 'nobody can say the place without the others');
  // The older and the newer of two names would sound like one model that got worse.
  const as = (names: Record<string, string>) => all.map((m) => ({ ...m, settings: { ...m.settings, players: { ...m.settings.players, A: names[m.settings.players.A] } } })), kin = as({ [QWEN]: 'openai/gpt-6.2-sol', 'llama3.2:1b': 'openai/gpt-6.3-astra' });
  assert.match(outcome(programme(evening.status!.matches, kin)[0], kin), /^GPT 6\.2 Sol scored /);
  assert.equal(billing(programme(evening.status!.matches, kin)[1], kin), 'GPT 6.3 Astra climbs the Ladder');
  assert.equal(winnerOf(first), null);
  const cut = (steps: number, matches: MatchSummary[]) => outcome({ id: 'x', climb: true, state: 'off', matches: matches.map((m, i) => (i < steps ? m : { ...m, status: 'stopped' })) }, all);
  assert.equal(cut(3, first.matches), 'Qwen 2.5’s climb was ended on step 4 of 8');
  assert.match(cut(0, [old[0].summary()]), /^Llama 3.2 beat 0 of 6 robots, then the climb was ended$/);
  table.stop(old[0].id);
  go();
  await table.shutDown();
  clean();
});

test('a climb on its own ends with a message about the climb, and the time that is left is always a number', async () => {
  const { dir, clean } = tempDir();
  installExams(dir);
  const { store, table, evening, said } = watched(dir), steps = climb(store, QWEN);
  const left = () => minutesLeft(steps.map((m) => m.summary()), {});
  let before = left();
  assert.ok(before > 0 && Number.isFinite(before));
  table.wake();
  await until(() => { const now = left(); assert.ok(Number.isFinite(now) && now <= before, `${now} after ${before}`); before = now; return evening.status?.over === true; }, 'it is over');
  assert.equal(before, 0);
  assert.equal(said.length, 1);
  assert.match(`${said[0].title}. ${said[0].body}`, /^Qwen 2\.5 scored −?\d+ on the Ladder\. The climb is over\. It took 1 min\.$/);
  clean();
});

test('a table with nobody to run the models calls for help after a few minutes, and says when it goes on', async () => {
  const { dir, clean } = tempDir(), { engine, go } = hanging(3), { store, table, evening, said, line } = watched(dir, engine);
  const match = store.create(settings({ pairs: 1 }), 'no PC');
  table.wake();
  await until(() => engine.requests.length >= 3, 'the third question is out');
  const start = Date.now();
  line.stalled = true;
  evening.tick(start);
  evening.tick(start + 2 * MINUTE);
  assert.equal(said.length, 0, 'a short break is nothing to talk about');
  for (let m = 3; m < 60; m++) evening.tick(start + m * MINUTE);
  assert.equal(said.length, 1, 'once is enough');
  assert.deepEqual([said[0].title, said[0].urgent, said[0].to], ['The table is stuck', true, 'all']);
  assert.match(said[0].body, /No PC/);
  line.stalled = false;
  const { length } = match.events;
  go();
  await until(() => match.events.length > length, 'it goes on');
  if (!match.isOver) evening.tick(start + 61 * MINUTE);
  await until(() => evening.status!.over, 'it is over');
  assert.ok(said.length >= 2 && said.length <= 3);
  if (said.length === 3) assert.equal(said[1].title, 'The table is moving again');
  clean();
});

test('a match that has gone quiet is noticed, and one that somebody paused is left alone', async () => {
  const { dir, clean } = tempDir(), { engine, go } = hanging(3), { store, table, evening, said } = watched(dir, engine);
  const match = store.create(settings({ pairs: 1 }), 'quiet');
  table.wake();
  await until(() => engine.requests.length >= 3, 'the third question is out');
  const start = Date.now();
  table.pause(match.id);
  for (let m = 0; m < 300; m += 5) evening.tick(start + m * MINUTE);
  assert.equal(said.length, 0);
  assert.equal(match.status, 'paused');
  table.resume(match.id);
  const again = start + 295 * MINUTE;
  for (let m = 0; m < 14; m++) evening.tick(again + m * MINUTE);
  assert.equal(said.length, 0);
  for (let m = 14; m < 20; m++) evening.tick(again + m * MINUTE);
  assert.deepEqual(said.map((n) => n.body), ['Nothing has happened for 15 minutes.']);
  void table.shutDown();
  go();
  clean();
});

test('when a model cannot be asked, the table tries again by itself and takes its time about it', async () => {
  const { dir, clean } = tempDir(), engine = new FakeEngine();
  let broken = true;
  engine.before = () => { if (broken) throw new ModelUnavailable('OpenAI says that the credit is used up.'); };
  const { store, table, evening, said } = watched(dir, engine), match = store.create(settings({ pairs: 1 }), 'no credit');
  const stuck = () => until(() => match.status === 'paused' && table.trouble !== null, 'the table has paused itself');
  table.wake();
  await stuck();
  const start = Date.now(), tries: number[] = [];
  evening.tick(start);
  for (let m = 1; m <= 95; m++) {
    const asked = engine.requests.length;
    evening.tick(start + m * MINUTE);
    if (table.trouble === null) { tries.push(m); await until(() => engine.requests.length > asked, 'it asks'); await stuck(); }
  }
  assert.deepEqual(tries, [2, 6, 14, 30, 60, 90]);
  assert.deepEqual(said.map((n) => n.title), ['The table is stuck']);
  assert.match(said[0].body, /credit is used up\. The table keeps trying by itself\./);
  broken = false;
  evening.tick(start + 121 * MINUTE);
  await until(() => evening.status!.over, 'it is played after all');
  assert.equal(match.status, 'finished');
  clean();
});

/** An engine whose every question from a certain one on waits until it is told how it ends: with an answer, or with what went wrong. */
function told(from: number) {
  const engine = new FakeEngine(), open: ((error?: Error) => void)[] = [];
  engine.before = (n) => (n < from ? undefined : new Promise<void>((resolve, reject) => { open.push((error) => (error ? reject(error) : resolve())); }));
  return { engine, open, free: () => { engine.before = () => {}; for (const end of open) end(); } };
}
const DROPPED = () => new ModelUnavailable('The line to OpenAI dropped before the answer was there.', true);

test('a model may take its time on the Ladder before anybody is woken, and the reason for a stop is told even after that', async () => {
  const { dir, clean } = tempDir(), { engine, open, free } = told(1);
  installExams(dir);
  const { store, table, evening, said } = watched(dir, engine), [first] = climb(store, QWEN);
  table.wake();
  await until(() => open.length >= 1, 'the first question is out');
  const start = Date.now();
  for (let m = 0; m < 44; m++) evening.tick(start + m * MINUTE);
  assert.equal(said.length, 0, 'two tries of 20 minutes each are within the rules');
  for (let m = 44; m < 50; m++) evening.tick(start + m * MINUTE);
  assert.deepEqual(said.map((n) => n.body), ['Nothing has happened for 45 minutes.']);
  // Then the credit is gone. That is news, however short ago the last message was.
  open[0](new ModelUnavailable('OpenAI says that the credit is used up.'));
  await until(() => table.trouble !== null, 'the table has paused itself');
  for (let m = 50; m < 52; m++) evening.tick(start + m * MINUTE);
  assert.equal(said.length, 1, 'a moment of trouble is nothing yet');
  for (let m = 52; m < 60; m++) { evening.tick(start + m * MINUTE); if (!table.trouble) { await until(() => open.length >= 2, 'it asks again'); open.pop()!(new ModelUnavailable('OpenAI says that the credit is used up.')); await until(() => table.trouble !== null, 'again'); } }
  assert.match(said[1].body, /credit is used up\. The table keeps trying by itself\./);
  assert.equal(said.length, 2);
  table.stop(first.id);
  free();
  await table.shutDown();
  clean();
});

test('the time that a model spent thinking before the line dropped is not time in trouble', async () => {
  const { dir, clean } = tempDir(), { engine, open, free } = told(1);
  installExams(dir);
  const { store, table, evening, said } = watched(dir, engine), [first] = climb(store, QWEN);
  table.wake();
  await until(() => open.length >= 1, 'the first question is out');
  const start = Date.now(), tries: number[] = [];
  let lost = 0;
  for (let m = 0; m <= 12; m++) evening.tick(start + m * MINUTE);
  // It drops after twelve minutes, every time.
  open[lost++](DROPPED());
  await until(() => table.trouble !== null, 'the table has paused itself');
  for (let m = 13, back = 0; m <= 600; m++) {
    const before = open.length;
    evening.tick(start + m * MINUTE);
    if (!back && !table.trouble) { tries.push(m); back = m + 12; await until(() => open.length > before, 'it asks again'); }
    if (m === back) { open[lost++](DROPPED()); await until(() => table.trouble !== null, 'it drops again'); back = 0; }
  }
  assert.deepEqual(tries, [14, 30], 'two minutes after the first time, four after the second, and after the third nobody pays for another one unasked');
  assert.deepEqual([table.waits, table.trouble, first.status], [true, DROPPED().message, 'paused']);
  assert.deepEqual(said.map((n) => n.body.slice(DROPPED().message.length + 1)), ['The table keeps trying by itself.', 'That was 3 times in a row, and every try can cost money. The table waits until somebody presses “Try again”.']);
  assert.ok(!first.events.some((e) => e.type === 'decision' && e.source !== 'script'), 'and nothing went on record');
  // Somebody does, the answer comes, and everything is as it was before.
  free();
  table.resume(first.id);
  await until(() => first.events.some((e) => e.type === 'grade'), 'it goes on');
  assert.equal(table.waits, false);
  if (!first.isOver) table.stop(first.id);
  free();
  await table.shutDown();
  clean();
});

test('a match that somebody has paused stays that way when its question gets lost', async () => {
  const { dir, clean } = tempDir(), { engine, open, free } = told(1);
  installExams(dir);
  const { store, table, evening, said } = watched(dir, engine), [first] = climb(store, QWEN);
  table.wake();
  await until(() => open.length >= 1, 'the first question is out');
  table.pause(first.id);
  open[0](DROPPED());
  await until(() => table.trouble !== null, 'the question is lost');
  const start = Date.now();
  for (let m = 0; m < 300; m++) evening.tick(start + m * MINUTE);
  assert.deepEqual([first.status, table.waits, open.length, said], ['paused', true, 1, []]);
  table.resume(first.id);
  await until(() => open.length >= 2, 'it is asked again when somebody says so');
  assert.deepEqual([table.trouble, table.waits], [null, false]);
  table.stop(first.id);
  free();
  await table.shutDown();
  clean();
});

test('whoever presses “Try again” and leaves hears about it when that did not help either', async () => {
  for (const next of ['lost again', 'no credit', 'no PC', 'silence'] as const) {
    const { dir, clean } = tempDir(), { engine, open, free } = told(1);
    installExams(dir);
    const { store, table, evening, said, line } = watched(dir, engine), [first] = climb(store, QWEN), start = Date.now();
    const fail = async (error: Error) => { await until(() => table.trouble === null && open.length > done, 'it asks'); open[done++](error); await until(() => table.trouble !== null, 'that fails as well'); };
    let m = 0, done = 0;
    table.wake();
    for (let i = 0; i < 3; i++) { await fail(DROPPED()); for (let k = 0; k < 9; k++) evening.tick(start + m++ * MINUTE); }
    assert.match(said.at(-1)!.body, /3 times in a row/);
    for (let k = 0; k < 40; k++) evening.tick(start + m++ * MINUTE);
    const { length } = said;
    table.resume(first.id);
    assert.equal(table.waits, false, 'a person has decided, so it begins anew');
    await until(() => open.length > done, 'it asks again');
    evening.tick(start + m++ * MINUTE);
    if (next === 'lost again') await fail(DROPPED());
    if (next === 'no credit') await fail(new ModelUnavailable('OpenAI says that the credit is used up.'));
    if (next === 'no PC') line.stalled = true;
    const asked = open.length;
    for (let k = 0; k < 50 && said.length === length; k++) { evening.tick(start + m++ * MINUTE); if (!table.trouble && /again|credit/.test(next)) await fail(DROPPED()); }
    assert.equal(said.length, length + 1, next);
    assert.match(said.at(-1)!.body, { 'lost again': /dropped.*keeps trying/, 'no credit': /keeps trying/, 'no PC': /No PC/, silence: /Nothing has happened/ }[next]);
    if (/again|credit/.test(next)) assert.ok(open.length > asked, 'and it tries again by itself');
    table.stop(first.id);
    free();
    await table.shutDown();
    clean();
  }
});

test('“Next move” lets go of the trouble at once, and afterwards the match stands still', async () => {
  const { dir, clean } = tempDir(), { engine, open: asked, free } = told(1), seen: (string | null)[] = [];
  installExams(dir);
  const { store, table } = open(dir, engine, { onStatus: () => seen.push(table.trouble) }), [first] = climb(store, QWEN);
  table.wake();
  await until(() => asked.length >= 1, 'the first question is out');
  asked[0](DROPPED());
  await until(() => table.trouble !== null, 'the line drops');
  table.step(first.id);
  assert.deepEqual([table.trouble, seen.at(-1), table.waits, first.status], [null, null, true, 'paused'], 'and everybody is told');
  await until(() => asked.length >= 2, 'the question is out again');
  asked[1]();
  await until(() => first.events.some((e) => e.type === 'grade'), 'it is answered');
  await new Promise((done) => setTimeout(done, 30));
  assert.deepEqual([asked.length, first.status], [2, 'paused']);
  table.stop(first.id);
  free();
  await table.shutDown();
  clean();
});

test('a pause in the last question of a match holds up the next one, and ending a match does not', async () => {
  for (const how of ['pause', 'step', 'stop'] as const) {
    const { dir, clean } = tempDir(), engine = new FakeEngine();
    let hold: (() => void) | null = null, last = 0;
    installExams(dir);
    const { store, table } = open(dir, engine), [first, second] = climb(store, QWEN);
    engine.before = (n) => (n < first.settings.pairs || hold ? undefined : new Promise<void>((resolve) => { last = n; hold = resolve; }));
    table.wake();
    await until(() => hold !== null, 'the last question is out');
    assert.equal(first.events.filter((e) => e.type === 'grade').length, first.settings.pairs - 1);
    if (how === 'stop') { table.pause(first.id); table.stop(first.id); } else table[how](first.id);
    hold!();
    await until(() => first.isOver, 'the first step is over');
    await new Promise((done) => setTimeout(done, 40));
    if (how === 'stop') assert.deepEqual([first.status, table.currentMatch, engine.requests.length], ['stopped', null, last]);
    else {
      assert.deepEqual([first.status, second.status, table.currentMatch?.id, table.waits], ['finished', 'paused', second.id, true], how);
      const answered = () => second.events.filter((e) => e.type === 'grade').length;
      assert.equal(answered(), how === 'step' ? 1 : 0, 'only what somebody has asked for');
      table.resume(second.id);
      await until(() => second.isOver, 'and then it goes on');
      assert.equal(second.status, 'finished');
    }
    await table.shutDown();
    clean();
  }
});

test('a table that was still trying goes on after a restart, and one that waits for somebody still waits', async () => {
  for (const byHand of [false, true]) {
    const { dir, clean } = tempDir(), { engine, open: asked } = told(1);
    installExams(dir);
    const before = open(dir, engine), [first] = climb(before.store, QWEN);
    before.table.wake();
    await until(() => asked.length >= 1, 'the first question is out');
    if (byHand) before.table.pause(first.id);
    asked[0](DROPPED());
    await until(() => before.table.trouble !== null, 'the line drops');
    await before.table.shutDown();
    const again = new FakeEngine(), { store, table } = open(dir, again);
    table.wake();
    if (byHand) { await new Promise((done) => setTimeout(done, 50)); assert.deepEqual([again.requests.length, store.get(first.id)!.status], [0, 'paused']); }
    else await until(() => store.get(first.id)!.events.some((e) => e.type === 'grade'), 'it goes on by itself');
    await table.shutDown();
    clean();
  }
});

test('a message that was held back because there had just been one is sent later, if it is still true', async () => {
  const { dir, clean } = tempDir(), { engine, open, free } = told(1), { store, table, evening, said, line } = watched(dir, engine);
  const match = store.create(settings({ pairs: 1 }), 'twice');
  table.wake();
  await until(() => open.length >= 1, 'the first question is out');
  const start = Date.now();
  line.stalled = true;
  for (let m = 0; m < 5; m++) evening.tick(start + m * MINUTE);
  line.stalled = false;
  const { length } = match.events;
  open[0]();
  await until(() => match.events.length > length && open.length >= 2, 'it goes on');
  evening.tick(start + 5 * MINUTE);
  line.stalled = true;
  for (let m = 6; m < 33; m++) evening.tick(start + m * MINUTE);
  assert.deepEqual(said.map((n) => n.title), ['The table is stuck', 'The table is moving again']);
  for (let m = 33; m < 90; m++) evening.tick(start + m * MINUTE);
  assert.deepEqual(said.map((n) => n.title), ['The table is stuck', 'The table is moving again', 'The table is stuck']);
  table.stop(match.id);
  free();
  await table.shutDown();
  clean();
});

test('every ending has its words, and a small lead is not called a win', () => {
  const ended = (over: object, more: object = {}): MatchSummary => ({ id: 'x', status: 'finished', settings: settings(more), winner: null, ...over }) as unknown as MatchSummary;
  const one = (m: MatchSummary) => { const [entry] = programme([m.id], [m]); return `${entry.state}: ${outcome(entry)}`; }, winner = (m: MatchSummary) => winnerOf(programme([m.id], [m])[0]);
  const range = (low: number, high: number) => ({ adjusted: { netBbPer100: (low + high) / 2, range: { low, high } } });
  assert.equal(one(ended(range(5, 30))), 'done: Qwen 2.5 beat Llama 3.2');
  assert.equal(one(ended(range(-30, -5))), 'done: Llama 3.2 beat Qwen 2.5');
  assert.equal(one(ended(range(-10, 30))), 'done: Qwen 2.5 and Llama 3.2 were too close to call');
  assert.equal(one(ended({ adjusted: { netBbPer100: -8, range: null } })), 'done: Llama 3.2 finished ahead of Qwen 2.5');
  assert.equal(one(ended({ adjusted: { netBbPer100: 0, range: null } })), 'done: Qwen 2.5 and Llama 3.2 finished level');
  assert.equal(one(ended({ winner: 'B', adjusted: null }, FINAL)), 'done: Llama 3.2 beat Qwen 2.5');
  assert.equal(one(ended({ status: 'stopped', adjusted: null })), 'off: Qwen 2.5 against Llama 3.2 was ended early');
  // The picture of the loser fades, and nobody's does when nobody clearly lost.
  assert.deepEqual([ended(range(5, 30)), ended(range(-30, -5)), ended(range(-10, 30)), ended({ winner: 'B' }, FINAL), ended({ ...range(5, 30), status: 'stopped' })].map(winner), ['A', 'B', null, 'B', null]);
});

test('everybody meets everybody once in every round, and they change seats', () => {
  const guests = ['a', 'b', 'c', 'd', 'e'];
  for (const n of [2, 3, 4, 5]) for (const rounds of [1, 2, 3]) {
    const all = meetings(guests.slice(0, n), rounds), met = new Map<string, number>();
    assert.equal(all.length, rounds * n * (n - 1) / 2);
    for (const { A, B } of all) { assert.notEqual(A, B); met.set([A, B].sort().join(), (met.get([A, B].sort().join()) ?? 0) + 1); }
    assert.ok([...met.values()].every((times) => times === rounds));
    if (rounds === 2) for (const { A, B } of all) assert.ok(all.some((m) => m.A === B && m.B === A), 'each of them has had both seats');
  }
  assert.deepEqual([meetings(['a'], 3), meetings([], 1)], [[], []]);
  const [first, second] = meetings(guests.slice(0, 4), 1);
  assert.equal(new Set([first.A, first.B, second.A, second.B]).size, 4, 'nobody plays twice before everybody has played');
});

test('the timetable says when things were, and when they will probably be', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 20, minute)).toISOString(), clock = (minute: number) => Date.parse(at(minute));
  const match = (id: string, status: MatchSummary['status'], over: object = {}, more: object = {}) => ({ id, status, settings: settings({ pairs: 10, ...more }), winner: null, adjusted: null, handsPlayed: 0, createdAt: at(0), endedAt: null, ...over }) as unknown as MatchSummary;
  const all = [match('one', 'finished', { endedAt: at(12), handsPlayed: 20 }), match('two', 'running', { handsPlayed: 5 }), match('three', 'queued'), match('four', 'queued', {}, FINAL)];
  const length = (m: MatchSummary) => forecast(m.settings, {}).minutes.mid, stops = timetable(programme(all.map((m) => m.id), all), at(0), {}, clock(15));
  assert.deepEqual(stops.map((s) => s.entry.state), ['done', 'now', 'next', 'next']);
  assert.deepEqual([stops[0].from, stops[0].until, stops[1].from], [clock(0), clock(12), clock(12)]);
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1000, `${new Date(a).toISOString()} is not ${new Date(b).toISOString()}`);
  near(stops[1].until, clock(15) + length(all[1]) * 0.75 * 60_000);
  near(stops[2].from, stops[1].until);
  near(stops[3].until, stops[2].until + length(all[3]) * 60_000);

  // Nothing is left of what is over, and a final table that takes long is still never called done.
  assert.equal(minutesLeft([all[0], match('gone', 'stopped')], {}), 0);
  const long = match('long', 'running', { handsPlayed: 200 }, FINAL);
  assert.ok(minutesLeft([long], {}) > 0 && minutesLeft([long], {}) < length(long) / 2);
});
