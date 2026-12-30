import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardName, fullDeck } from '../shared/cards.ts';
import type { EventOf, MatchEvent } from '../shared/protocol.ts';
import { readReply } from '../shared/reply.ts';
import { MatchStore } from '../server/match/store.ts';
import { decide } from '../server/players/decide.ts';
import { PlayerFailure } from '../server/players/engine.ts';
import { playerById } from '../server/players/registry.ts';
import { commitTo, deriveSeed } from '../server/poker/rng.ts';
import { layOut, shuffledDeck } from '../server/poker/deck.ts';
import { FakeEngine, menuOf, open, reply, settings, tempDir, until } from './helpers.ts';

const of = <T extends MatchEvent['type']>(events: MatchEvent[], type: T) => events.filter((e): e is EventOf<T> => e.type === type);
/** Everything about an event except how long things took. */
const timeless = (events: MatchEvent[]) => events.map((e) => ({ ...e, t: 0, latencyMs: 0 }));

test('replies are read strictly', () => {
  const menu = ['fold', 'call_4'];
  const move = { ok: true, id: 'call_4', gesture: 'tap_felt' };
  assert.deepEqual(readReply('{"action":"call_4","gesture":"tap_felt"}', menu), move);
  assert.deepEqual(readReply('Here you go:\n```json\n{"action":"call_4","gesture":"tap_felt","pot":9000}\n```', menu), move, 'and nothing else in the reply counts');
  assert.deepEqual(readReply('{"action":"call_4","gesture":"wink"}', menu), { ok: true, id: 'call_4', gesture: 'hold_still', gestureDefaulted: true });
  const failure = (text: string) => { const reading = readReply(text, menu); return reading.ok ? null : reading.cause; };
  assert.equal(failure('  '), 'empty_reply');
  assert.equal(failure('I call.'), 'not_json');
  assert.equal(failure('{"gesture":"tap_felt"}'), 'no_action');
  assert.equal(failure('null'), 'no_action');
  assert.equal(failure('{"action":"raise_to_900","gesture":"tap_felt"}'), 'illegal_action');
});

test('both legs of a deal use the same cards in the same seats, with the players swapped', async () => {
  const { dir, clean } = tempDir();
  const { store, table } = open(dir);
  const match = store.create(settings({ pairs: 12 }), 'fairness');
  table.wake();
  await until(() => match.status === 'finished', 'the match finishes');

  const starts = of(match.events, 'hand_started');
  const ends = of(match.events, 'hand_ended');
  const pairs = of(match.events, 'pair_ended');
  assert.equal(starts.length, 24);
  assert.equal(pairs.length, 12);
  const reveals = match.reveals();
  for (let deal = 0; deal < 12; deal++) {
    const [out, back] = [starts[deal * 2], starts[deal * 2 + 1]];
    assert.deepEqual([out.seats, back.seats], [['A', 'B'], ['B', 'A']]);
    assert.equal(out.button, back.button);
    assert.equal(out.commitment, back.commitment);
    assert.deepEqual(out.stacks, [200, 200], 'every hand starts with fresh stacks');
    assert.deepEqual(reveals[deal * 2].hole, reveals[deal * 2 + 1].hole);
    assert.equal(commitTo(reveals[deal * 2].dealSeed), out.commitment, 'the published seed matches the commitment');
    assert.deepEqual(layOut(shuffledDeck(reveals[deal * 2].dealSeed), out.button).hole, reveals[deal * 2].hole);
    assert.equal(pairs[deal].net.A, ends[deal * 2].net[0] + ends[deal * 2 + 1].net[1]);
    assert.equal(pairs[deal].net.A + pairs[deal].net.B, 0);
  }
  const boards = starts.map((s) => of(match.events.filter((e) => e.seq > s.seq && e.seq < ends[s.hand].seq), 'board').flatMap((b) => b.cards));
  for (let deal = 0; deal < 12; deal++) {
    const [x, y] = [boards[deal * 2], boards[deal * 2 + 1]];
    const shared = Math.min(x.length, y.length);
    assert.deepEqual(x.slice(0, shared), y.slice(0, shared), 'the same board waits in the deck');
  }
  assert.equal(match.document().seed, 'fairness', 'a finished match publishes its seed');
  clean();
});

test('the audience sees both hands, but never the cards to come or a seed that is still in use', async () => {
  const { dir, clean } = tempDir();
  const engine = new FakeEngine();
  const { store, table } = open(dir, engine);
  const match = store.create(settings({ pairs: 3 }), 'hush');
  let checked = 0, hidden = 0;
  engine.before = () => {
    const doc = match.document();
    const done = of(match.events, 'pair_ended').length;
    assert.equal(doc.seed, null);
    assert.equal(doc.reveals.length, done * 2);
    const open = JSON.stringify([doc, match.export()]);
    const current = of(match.events, 'hand_started').at(-1)!;
    const seed = deriveSeed('hush', `deal:${current.deal}`);
    const deal = layOut(shuffledDeck(seed), current.button);
    assert.ok(!open.includes(seed) && !open.includes('"hush"'));
    assert.deepEqual(of(match.events, 'dealt').at(-1)!.hole, deal.hole);
    // The first leg may have shown the whole board already. Apart from that, what is next in the deck is nobody's business.
    const from = match.events.findIndex((e) => e.type === 'hand_started' && e.deal === current.deal);
    const events = match.events.slice(from);
    const known = new Set(of(events, 'board').flatMap((b) => b.cards));
    const live = JSON.stringify([events, doc.exchanges.filter((x) => x.hand >> 1 === current.deal)]);
    for (const card of [...deal.flop, deal.turn, deal.river]) {
      if (known.has(card)) continue;
      assert.ok(!live.includes(`"${card}"`) && !live.includes(cardName(card)), `${card} leaked`);
      hidden++;
    }
    checked++;
  };
  table.wake();
  await until(() => match.isOver, 'the match ends');
  assert.equal(match.status, 'finished');
  assert.ok(checked > 10 && hidden > 20);
  clean();
});

for (const mode of ['poker', 'tells'] as const) {
  test(`prompts in ${mode} mode hold exactly what that player may know`, async () => {
    const { dir, clean } = tempDir();
    const engine = new FakeEngine();
    const { store, table } = open(dir, engine);
    const match = store.create(settings({ mode, pairs: 10 }), 'prompts');
    const tells = /looking at their cards|tapping the felt|counting chips|leaning back|holding still/;
    let sawTell = false;
    engine.before = (n) => {
      const start = of(match.events, 'hand_started').at(-1)!;
      const turn = of(match.events, 'turn').at(-1)!;
      const { hole } = layOut(shuffledDeck(deriveSeed('prompts', `deal:${start.deal}`)), start.button);
      const board = of(match.events.filter((e) => e.seq > start.seq), 'board').flatMap((b) => b.cards);
      const { user, system, model } = engine.requests[n - 1];
      const allowed = new Set([...hole[turn.seat], ...board]);
      for (const card of fullDeck()) {
        assert.equal(user.includes(cardName(card)), allowed.has(card), `${cardName(card)} in the prompt`);
      }
      assert.equal(model, match.settings.players[start.seats[turn.seat]]);
      assert.equal(/you see theirs/.test(system), mode === 'tells');
      if (tells.test(user)) sawTell = true;
      assert.deepEqual(menuOf(engine.requests[n - 1]), turn.menu.map((m) => m.id));
    };
    table.wake();
    await until(() => match.isOver, 'the match ends');
    assert.equal(match.status, 'finished');
    assert.equal(sawTell, mode === 'tells', 'gestures reach the opponent only in Poker + Tells');
    clean();
  });
}

test('failures become a check or a fold, with the cause on record', async () => {
  const { dir, clean } = tempDir();
  const engine = new FakeEngine();
  let n = 0;
  engine.answer = (request) => {
    switch (n++ % 4) {
      case 0: throw new PlayerFailure('timeout', 'No answer within 1 s', 1000);
      case 1: return reply('raise!');
      case 2: return reply('{"action":"all_in_9999","gesture":"lean_back"}');
      default: return reply(JSON.stringify({ action: menuOf(request).find((m) => /^(check|call)/.test(m)), gesture: 'lean_back' }));
    }
  };
  const { store, table } = open(dir, engine);
  const match = store.create(settings({ pairs: 8, mode: 'tells' }), 'fallbacks');
  table.wake();
  await until(() => match.isOver, 'the match ends');
  let turn: EventOf<'turn'> | null = null;
  const causes = new Set<string>();
  for (const e of match.events) {
    if (e.type === 'turn') turn = e;
    if (e.type !== 'decision' || e.source !== 'fallback') continue;
    causes.add(e.cause!);
    assert.ok(e.detail);
    assert.equal(e.action, turn!.toCall === 0 ? 'check' : 'fold');
  }
  assert.deepEqual([...causes].sort(), ['illegal_action', 'not_json', 'timeout']);
  const { A, B } = match.summary().tally;
  assert.equal(A.fallbacks + B.fallbacks, of(match.events, 'decision').filter((d) => d.source === 'fallback').length);
  assert.equal(A.accepted + A.fallbacks, A.decisions);
  // The default gesture on a fallback was nobody's choice, so it must not reach the opponent as a tell.
  assert.ok(engine.requests.every((r) => !r.user.includes('holding still')));
  clean();
});

test('an interrupted match picks up where it left off', async () => {
  const whole = tempDir();
  const first = open(whole.dir);
  const straight = first.store.create(settings({ pairs: 5 }), 'resume');
  first.table.wake();
  await until(() => straight.isOver, 'the uninterrupted match ends');

  const cut = tempDir();
  let restarts = 0;
  let engine = new FakeEngine();
  let session = open(cut.dir, engine);
  session.store.create(settings({ pairs: 5 }), 'resume');
  for (;;) {
    const match = session.store.matches[0];
    let pulled = false;
    engine.before = (n) => { if (n === 9) { pulled = true; return new Promise((_, no) => engine.requests[n - 1].signal!.addEventListener('abort', () => no(new Error('cut')))); } };
    session.table.wake();
    await until(() => pulled || match.isOver, 'the match ends or the plug is pulled');
    if (match.isOver) break;
    await session.table.shutDown();
    restarts++;
    engine = new FakeEngine();
    session = open(cut.dir, engine);
    assert.equal(session.store.matches[0].status, 'running');
  }
  assert.ok(restarts >= 2, `restarted ${restarts} times`);
  const resumed = session.store.matches[0];
  assert.deepEqual(timeless(resumed.events), timeless(straight.events));
  const seqs = resumed.events.map((e) => e.seq);
  assert.deepEqual(seqs, seqs.map((_, i) => i));
  const file = resumed.export() as { decisions: { seq: number }[]; result: { redealtHands: number } };
  assert.equal(file.decisions.length, of(resumed.events, 'decision').length, 'one transcript per decision that counted');
  assert.ok(file.result.redealtHands > 0);
  whole.clean(); cut.clean();
});

test('pause, step, resume and stop', async () => {
  const { dir, clean } = tempDir();
  const engine = new FakeEngine();
  engine.before = () => new Promise((r) => setTimeout(r, 1));
  const { store, table } = open(dir, engine);
  const match = store.create(settings({ pairs: 200 }), 'control');
  const queued = store.create(settings({ pairs: 1 }), 'next');
  const unwanted = store.create(settings({ pairs: 1 }), 'unwanted');
  table.stop(unwanted.id);
  assert.equal(store.get(unwanted.id), undefined, 'a match taken off the queue leaves nothing behind');
  assert.deepEqual(new MatchStore(dir).matches.map((m) => m.id), [match.id, queued.id], 'on disk neither');
  const decisions = () => of(match.events, 'decision').length;
  table.wake();
  await until(() => decisions() >= 5, 'a few decisions are in');
  table.pause(match.id);
  await new Promise((r) => setTimeout(r, 30));
  const held = decisions();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(decisions(), held, 'nothing moves while paused');
  assert.equal(match.status, 'paused');
  for (let i = 1; i <= 12; i++) {
    table.step(match.id);
    await until(() => decisions() === held + i, `step ${i} lands`);
    await new Promise((r) => setTimeout(r, 6));
    assert.equal(decisions(), held + i, 'a step is exactly one decision, across hand boundaries too');
  }
  table.resume(match.id);
  await until(() => decisions() > held + 20, 'play goes on');
  table.stop(match.id);
  await until(() => match.status === 'stopped', 'the match stops');
  assert.equal(match.events.at(-1)!.type, 'match_ended');
  assert.equal(match.document().seed, null, 'a stopped match still has a sealed deal, so its seed stays private');
  assert.throws(() => table.stop(match.id), /already over/);
  await until(() => queued.status === 'finished', 'the next match in the queue is played');
  clean();
});

test('the baseline plays by its rules', async () => {
  const base = { mode: 'poker' as const, format: 'paired' as const, ante: 0, blinds: [1, 2] as [number, number], street: 'preflop' as const, board: [], onButton: true, myBet: 2, rivalBet: 200, rivalStack: 0, history: [] };
  const menu = [
    { id: 'fold', label: 'Fold', action: { kind: 'fold' as const } },
    { id: 'call_198', label: 'Call 198', action: { kind: 'call' as const } },
  ];
  const run = async (hole: string[]) => {
    const tally: Record<string, number> = {};
    for (let i = 0; i < 20; i++) {
      const d = await decide(playerById('baseline'), { ...base, hole, pot: 202, toCall: 198, myStack: 198, menu }, { engine: new FakeEngine(), settings: settings(), seed: `s${i}` });
      assert.equal(d.source, 'baseline');
      tally[d.item.id] = (tally[d.item.id] ?? 0) + 1;
    }
    return tally;
  };
  assert.deepEqual(await run(['As', 'Ah']), { call_198: 20 });
  assert.deepEqual(await run(['7s', '2h']), { fold: 20 });
});
