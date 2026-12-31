import assert from 'node:assert/strict';
import { describe, it, test } from 'node:test';
import type { Card } from '../shared/cards.ts';
import { addForesight, emptyForesight, judge, realChance, tell } from '../shared/foresight.ts';
import { inspect } from '../shared/inspect.ts';
import { replySchema, systemPrompt, tableReport, type Situation } from '../shared/prompt.ts';
import type { EventOf, MatchDocument, MatchEvent, MatchSettings } from '../shared/protocol.ts';
import { Referee, type Report } from '../shared/referee.ts';
import { readReply } from '../shared/reply.ts';
import { hex, sha256 } from '../shared/sha256.ts';
import { benchmark, giveOrTake } from '../server/match/benchmark.ts';
import { Timeline } from '../web/src/replay/timeline.ts';
import { FakeEngine, FINAL, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';

const cards = (text: string) => text.split(' ').filter(Boolean) as Card[];
const near = (a: number, b: number, what = '') => assert.ok(Math.abs(a - b) < 1e-9, `${what} ${a} is not ${b}`);
const of = <T extends MatchEvent['type']>(events: readonly MatchEvent[], type: T) => events.filter((e): e is EventOf<T> => e.type === type);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

async function play(over: Partial<MatchSettings>, seed: string, engine = new FakeEngine()): Promise<MatchDocument> {
  const { dir, clean } = tempDir(), { store, table } = open(dir, engine);
  const match = store.create(settings(over), seed);
  table.wake();
  await until(() => match.isOver, 'the match ends', 60_000);
  const doc = copy(match.document());
  clean();
  return doc;
}
const review = (doc: MatchDocument): Report => new Referee().review({
  settings: doc.summary.settings, events: doc.events, exchanges: new Map(doc.exchanges.map((x) => [x.seq, x])), seals: new Map(doc.reveals.map((r) => [r.hand, r])), scored: doc.summary, tally: doc.summary.tally,
});
const complaints = (doc: MatchDocument) => [...new Set(review(doc).remarks.filter((r) => r.grade === 'broken').map((r) => r.what))];

test('what a player is told when it is asked for its chance to win keeps its exact wording', () => {
  // Matches are checked against this wording later on, so changing it would make honest records look forged.
  assert.deepEqual((['poker', 'tells'] as const).map((mode) => hex(sha256(systemPrompt(settings({ mode, guess: true })))).slice(0, 12)), ['e3dea5b0f9b2', '09ddbdbd2f2a']);
  const situation: Situation = {
    mode: 'poker', format: 'paired', ante: 0, hole: ['9h', '4c'], board: [], street: 'preflop', onButton: true, blinds: [1, 2],
    pot: 3, toCall: 1, myStack: 199, myBet: 1, rivalStack: 198, rivalBet: 2, history: [], menu: [{ id: 'fold' }, { id: 'call_1' }],
  };
  const [plain, asked] = [situation, { ...situation, guess: true }].map(tableReport);
  assert.equal(asked, plain.replace('Choose your action and your gesture.', 'Say how likely your cards are to win, from 0 to 100, then choose your action and your gesture.'));
  const keys = (s: Situation) => Object.keys((replySchema(s) as { properties: object }).properties);
  assert.deepEqual([keys(situation), keys({ ...situation, guess: true })], [['action', 'gesture'], ['win_chance', 'action', 'gesture']], 'first the chance, then the move');
});

describe('the number in an answer', () => {
  const read = (win_chance: unknown, guess = true) => readReply(JSON.stringify({ win_chance, action: 'fold', gesture: 'tap_felt' }), ['fold'], { guess });
  it('is a whole number out of 100', () => {
    for (const [said, meant] of [[62, 62], [0, 0], [100, 100], [61.6, 62], ['62', 62], [' 62 % ', 62], ['62.4%', 62], [0.62, 62], ['0.5%', 1]] as const) assert.equal(read(said).guess, meant, JSON.stringify(said));
  });
  it('is left out when it makes no sense, and never costs a player its move', () => {
    for (const said of [101, -1, 1e9, NaN, null, undefined, '', 'high', '60-70', '1e1', [62], { a: 62 }, true]) {
      const reading = read(said);
      assert.deepEqual([reading.ok, 'guess' in reading], [true, false], JSON.stringify(said));
    }
    assert.ok(!('guess' in read(62, false)), 'nobody listens to a number that was not asked for');
    assert.equal(readReply('{"win_chance":40}', ['fold'], { guess: true }).guess, 40, 'a bad move does not hide the guess');
  });
  it('belongs in the answer only when it was asked for', () => {
    const scene = { format: 'paired', hole: ['9h', '4c'], board: [], rival: ['As', 'Kh'], menu: ['fold', 'call_1'], pot: 3, stack: 199, rivalStack: 198 } as const;
    const answer = { reply: '{"win_chance":62,"action":"fold","gesture":"tap_felt"}' };
    assert.deepEqual([inspect(answer, { ...scene, guess: true } as never).wordy, inspect(answer, scene as never).wordy], [false, true]);
  });
});

describe('a match with the question', () => {
  const asking = { mode: 'tells', pairs: 5, guess: true } as const;

  it('keeps every guess for the audience: the rival is told exactly the same, whatever was said', async () => {
    const engines = [3, 97].map((win_chance) => {
      const engine = new FakeEngine();
      engine.answer = (request) => {
        // The move and the gesture come from the question alone.
        const pick = Number.parseInt(hex(sha256(request.user)).slice(0, 6), 16), menu = menuOf(request).filter((m) => !m.startsWith('all_in'));
        return reply(JSON.stringify({ win_chance, action: menu[pick % menu.length], gesture: 'lean_back' }));
      };
      return engine;
    });
    const docs = [await play(asking, 'secret', engines[0]), await play(asking, 'secret', engines[1])];
    assert.deepEqual(docs.map((d) => new Set(of(d.events, 'decision').map((e) => e.guess))), [new Set([3]), new Set([97])]);
    const asked = engines.map((e) => e.requests.map(({ system, user, schema, room }) => ({ system, user, schema, room })));
    assert.ok(asked[0].length > 20);
    assert.deepEqual(asked[0], asked[1]);
  });

  it('is compared with the truth by the server and again by every browser', async () => {
    const doc = await play(asking, 'honest'), decisions = of(doc.events, 'decision'), report = review(doc);
    assert.deepEqual([report.verdict, report.remarks], ['clean', []]);
    assert.deepEqual(report.judged, { checked: decisions.length, wrong: 0 });
    const { A, B } = doc.summary.tally;
    assert.equal(A.foresight!.moves + B.foresight!.moves, decisions.length);
    near(A.foresight!.bands.reduce((n, b) => n + b.said, 0), A.foresight!.said, 'the bands hold everything');

    // Somebody who changes a guess afterwards is caught, and so is a server that adds up wrong.
    const changed = copy(doc), at = of(changed.events, 'decision')[4];
    at.guess = (at.guess! + 40) % 101;
    assert.ok(complaints(changed).length >= 2, 'the answer and the sum no longer fit');
    const gone = copy(doc);
    delete of(gone.events, 'decision')[4].guess;
    assert.ok(complaints(gone).length >= 1);
    const flattered = copy(doc);
    flattered.summary.tally.A.foresight!.real += 0.5;
    assert.deepEqual(complaints(flattered), ['What the players said was not compared with the real cards properly']);
  });

  it('goes on without a number', async () => {
    const engine = new FakeEngine();
    engine.answer = (request) => reply(JSON.stringify({ win_chance: 'quite good', action: menuOf(request).find((m) => /^(check|call)/.test(m)), gesture: 'lean_back' }));
    const doc = await play({ ...asking, pairs: 1 }, 'vague', engine);
    assert.ok(of(doc.events, 'decision').every((e) => e.source === 'model' && !('guess' in e)));
    assert.deepEqual([doc.summary.tally.A.fallbacks, doc.summary.tally.A.foresight, review(doc).judged.checked], [0, undefined, 0]);
    assert.deepEqual(complaints(doc), []);
  });

  it('gets a number out of the baseline bot too, which knows its odds', async () => {
    const doc = await play({ ...asking, players: { A: 'qwen2.5:1.5b', B: 'baseline' }, pairs: 12 }, 'bot');
    const { off, miss, even } = judge(doc.summary.tally.B.foresight!);
    assert.equal(doc.summary.tally.B.foresight!.moves, doc.summary.tally.B.decisions);
    assert.ok(miss < even + 3 && Math.abs(off) < 25, JSON.stringify({ off, miss, even }));
    assert.deepEqual(complaints(doc), []);
  });

  it('leaves no trace in a match without it', async () => {
    const doc = await play({ mode: 'tells', pairs: 2 }, 'plain');
    assert.ok(!/win_chance|"guess"|foresight/.test(JSON.stringify(doc)));
    assert.equal(review(doc).judged.checked, 0);
  });
});

test('at a final table every plain claim in a thought is held against the cards, twice', async () => {
  const engine = new FakeEngine();
  engine.answer = (request) => reply(JSON.stringify({ thought: 'I have a pair of aces.', action: menuOf(request).find((m) => /^(check|call)/.test(m)) ?? 'fold', gesture: 'lean_back' }));
  const doc = await play(FINAL, 'boaster', engine), { A, B } = doc.summary.tally, decisions = of(doc.events, 'decision').length;
  assert.equal(A.facts!.claims + B.facts!.claims, decisions);
  assert.ok(A.facts!.wrong + B.facts!.wrong > decisions / 2);
  assert.deepEqual([review(doc).judged, complaints(doc)], [{ checked: decisions, wrong: 0 }, []]);
  const flattered = copy(doc);
  flattered.summary.tally.A.facts!.wrong = 0;
  assert.equal(complaints(flattered).length, 1);
  // A download from before thoughts were checked has no count, and other rules come to another one. Neither is a forgery.
  for (const facts of [undefined, { rules: 0, claims: 99, wrong: 98 }]) {
    const older = copy(doc);
    for (const side of ['A', 'B'] as const) older.summary.tally[side].facts = facts;
    assert.deepEqual(complaints(older), []);
  }
  // The players hear nothing of it.
  assert.ok(engine.requests.every((r) => !/pair of aces|truth|wrong/i.test(r.user + r.system)));
});

describe('judging guesses', () => {
  it('goes by the real chance, for which it takes both hands', () => {
    const river = cards('2c 7d 9h Js 3s');
    assert.equal(realChance([cards('Ah Ad'), cards('Kh Kd')], river, 0), 1);
    assert.equal(realChance([cards('Ah Ad'), cards('Kh Kd')], river, 1), 0);
    assert.equal(realChance([cards('Ah Kd'), cards('Ac Ks')], river, 0), 0.5, 'a split pot is half a win');
  });

  it('adds up', () => {
    const f = emptyForesight();
    for (const [said, real] of [[0.8, 0.5], [0.6, 0.7], [1, 0], [0, 0]]) tell(f, said, real);
    const j = judge(f);
    near(j.said, 60); near(j.real, 30); near(j.off, 30);
    near(j.miss, Math.sqrt((0.09 + 0.01 + 1) / 4) * 100); near(j.even, Math.sqrt((0.04 + 0.25 + 0.25) / 4) * 100);
    assert.deepEqual(f.bands.map((b) => b.moves), [1, 0, 0, 1, 2], '100% belongs in the last band');
    const both = emptyForesight();
    addForesight(both, f); addForesight(both, f);
    assert.deepEqual([both.moves, both.bands[4].moves], [8, 4]);
    near(judge(both).off, 30);
  });

  it('gives a margin from ten deals on, by whole deals', () => {
    const deals = Array.from({ length: 10 }, (_, i) => ({ off: (i + 1) / 10, moves: 1 }));
    assert.equal(giveOrTake(deals.slice(1)), null);
    // 0.1 to 1.0: the same worked example as for the score, a tenth of its size and in points.
    assert.ok(Math.abs(giveOrTake(deals)! - 21.657) < 0.01, String(giveOrTake(deals)));
    // Four times the same guess in one deal is no more certain than one of them.
    assert.ok(Math.abs(giveOrTake(deals.map((d) => ({ off: d.off * 4, moves: 4 })))! - giveOrTake(deals)!) < 1e-9);
    assert.equal(giveOrTake([...deals.slice(1), { off: 0, moves: 0 }]), null, 'a deal without a guess does not count');
  });

  it('has a row of its own on the benchmark page, the same way round whoever sat where', async () => {
    const one = await play({ pairs: 6, guess: true }, 'row 1');
    const two = await play({ pairs: 6, guess: true, players: { A: 'llama3.2:1b', B: 'qwen2.5:1.5b' } }, 'row 2');
    const usual = await play({ pairs: 2 }, 'row 3');
    const { rows } = benchmark([one, two, usual].map(({ summary: { settings: s }, events }) => ({ mode: s.mode, format: s.format, players: s.players, stack: s.stack, guess: s.guess, events: [...events] })));
    assert.deepEqual(rows.map((r) => [r.guess, r.pairs]), [[undefined, 2], [true, 12]]);
    assert.ok(!('give' in rows[0]) && rows[0].tally.A.foresight === undefined);
    const qwen = rows[1].tally.A.foresight!;
    assert.equal(qwen.moves, one.summary.tally.A.foresight!.moves + two.summary.tally.B.foresight!.moves);
    near(qwen.said, one.summary.tally.A.foresight!.said + two.summary.tally.B.foresight!.said);
    assert.ok(rows[1].give!.A! > 0 && rows[1].give!.B! > 0);
  });
});

test('on the table a guess stands until the next card', async () => {
  const doc = await play({ pairs: 4, guess: true }, 'signs'), line = new Timeline(doc.events);
  let shown = 0;
  for (const { event: e, after } of line.beats) {
    if (e.type === 'decision') { assert.equal(after.guesses[e.seat], e.guess); shown++; }
    if (e.type === 'board' || e.type === 'hand_started') assert.deepEqual(after.guesses, [null, null]);
  }
  assert.ok(shown > 10);
});
