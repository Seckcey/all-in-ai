import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card } from '../shared/cards.ts';
import { luckIn } from '../shared/luck.ts';
import { odds, shareOf } from '../shared/odds.ts';
import type { MatchDocument, MatchEvent, MatchSettings, Side } from '../shared/protocol.ts';
import { Referee, type Report } from '../shared/referee.ts';
import { benchmark, readLedger, score } from '../server/match/benchmark.ts';
import { emptyTable, landsAt, lengthOf, Timeline } from '../web/src/replay/timeline.ts';
import { percents } from '../web/src/words.ts';
import { FINAL, open, settings, tempDir, until } from './helpers.ts';

const cards = (text: string): Card[] => text.match(/../g) ?? [];

/** One deal, played twice: both go all-in before the flop, or the player in seat 1 folds to a bet on the flop. */
function deal(a: string, b: string, board: string, end: 'all-in' | 'fold', net: [number, number]): MatchEvent[] {
  const events: MatchEvent[] = [], [x, y, all] = [cards(a), cards(b), cards(board)];
  const add = (e: object) => events.push({ seq: events.length, t: 0, ...e } as MatchEvent);
  const act = (seat: 0 | 1, action: string, amount: number) => add({ type: 'decision', seat, action, amount, to: amount, allIn: false, gesture: 'hold_still', source: 'model', latencyMs: 1 });
  for (const leg of [0, 1] as const) {
    add({ type: 'hand_started', hand: leg, deal: 0, leg, button: 0, seats: leg ? ['B', 'A'] : ['A', 'B'], stacks: [200, 200], commitment: '' });
    add({ type: 'blind', seat: 0, kind: 'small', amount: 1 });
    add({ type: 'blind', seat: 1, kind: 'big', amount: 2 });
    add({ type: 'dealt', hole: [x, y] });
    if (end === 'all-in') { act(0, 'raise', 199); act(1, 'call', 198); } else { act(0, 'call', 1); act(1, 'check', 0); }
    add({ type: 'board', street: 'flop', cards: all.slice(0, 3) });
    if (end === 'fold') { act(1, 'check', 0); act(0, 'bet', 50); act(1, 'fold', 0); add({ type: 'refund', seat: 0, amount: 50 }); }
    else for (const [street, n] of [['turn', 3], ['river', 4]] as const) add({ type: 'board', street, cards: [all[n]] });
    add({ type: 'hand_ended', net: [net[leg], -net[leg]], stacks: [200 + net[leg], 200 - net[leg]] });
  }
  add({ type: 'pair_ended', deal: 0, net: { A: net[0] - net[1], B: net[1] - net[0] } });
  return events;
}
const first = (events: MatchEvent[]) => events.slice(0, events.findIndex((e) => e.type === 'hand_ended') + 1);

test('an all-in counts for what it was worth when the chips went in', () => {
  // The kings catch a third one and take 200 chips off the aces. On average, the aces would have won about 130.
  const events = first(deal('AsAh', 'KsKh', 'Kd7c2d9s3c', 'all-in', [-200, -200]));
  const worth = shareOf(odds([cards('AsAh'), cards('KsKh')], []), 0) * 400 - 200;
  assert.ok(Math.abs(-200 - luckIn(events) - worth) < 1e-9);
  assert.ok(worth > 125 && worth < 135, String(worth));
});

test('a folded hand counts the cards that fell before it, and the pot without the last bet', () => {
  const events = first(deal('AsAh', 'KsKh', 'Kd7c2d9s3c', 'fold', [2, 2]));
  const hole: [Card[], Card[]] = [cards('AsAh'), cards('KsKh')];
  assert.ok(Math.abs(luckIn(events) - 4 * (shareOf(odds(hole, cards('Kd7c2d')), 0) - shareOf(odds(hole, []), 0))) < 1e-9);
  assert.equal(luckIn(events.filter((e) => e.type !== 'board')), 0, 'no board, no luck');
  assert.equal(luckIn(events.map((e) => (e.type === 'dealt' ? { ...e, hole: [[], []] } : e))), 0, 'nothing is guessed when the hands are not on record');
});

test('the same cards from both seats cancel out, played alike', () => {
  const events = deal('AsAh', 'KsKh', 'Kd7c2d9s3c', 'all-in', [-200, -200]);
  assert.ok(Math.abs(luckIn(events)) < 1e-9);
  assert.ok(Math.abs(new Timeline(events).luckOf(0)) < 1e-9);
  const ledger = readLedger(events);
  assert.deepEqual([ledger.pairs, ledger.adjusted.map((x) => Math.round(x * 1e6))], [[0], [0]]);
});

test('luck goes to the right side, and turns round with the players in the benchmark', () => {
  // Only the first hand saw a board, so its luck is not balanced by the second.
  const events = deal('AsAh', 'KsKh', 'Kd7c2d9s3c', 'fold', [2, 2]).filter((e, i, all) => e.type !== 'board' || i < all.findIndex((x) => x.type === 'hand_ended'));
  const luck = luckIn(events);
  assert.ok(luck < -2, 'side A held the aces when the king fell');
  const row = (players: Record<Side, string>) => benchmark([{ mode: 'poker', format: 'paired', players, stack: 200, events }]).rows[0];
  const [one, other] = [row({ A: 'qwen2.5:1.5b', B: 'llama3.2:1b' }), row({ A: 'llama3.2:1b', B: 'qwen2.5:1.5b' })];
  assert.equal(one.netBbPer100, 0);
  assert.ok(Math.abs(one.adjusted.netBbPer100 - (-luck / 4) * 100) < 1e-9);
  assert.equal(other.adjusted.netBbPer100, -one.adjusted.netBbPer100);
  assert.deepEqual([one.adjusted.pairResults.length, one.pairResults], [1, [0]]);
});

test('over many deals, lucky cards favour nobody and the score gets steadier', async () => {
  const doc = await play({ players: { A: 'qwen2.5:1.5b', B: 'robot/dice' }, pairs: 150 }, 'long run');
  const { pairs, adjusted } = readLedger(doc.events), luck = score(pairs.map((x, i) => x - adjusted[i])), [before, after] = [score(pairs), score(adjusted)];
  assert.ok(luck.range!.low < 0 && luck.range!.high > 0, JSON.stringify(luck));
  assert.ok(after.range!.high - after.range!.low < (before.range!.high - before.range!.low) * 0.95, JSON.stringify([before, after]));
  assert.deepEqual([doc.summary.netBbPer100, doc.summary.adjusted?.netBbPer100], [before.net, after.net]);
});

async function play(over: Partial<MatchSettings>, seed: string): Promise<MatchDocument & { exported: any }> {
  const { dir, clean } = tempDir(), { store, table } = open(dir), match = store.create(settings(over), seed);
  table.wake();
  await until(() => match.isOver, 'the match ends', 60_000);
  const doc = JSON.parse(JSON.stringify({ ...match.document(), exported: match.export() }));
  clean();
  return doc;
}

test('the referee works out both scores again and notices a false one', async () => {
  const doc = await play({ pairs: 5 }, 'scored');
  const review = (scored: MatchDocument['summary']): Report => new Referee().review({
    settings: doc.summary.settings, events: doc.events, exchanges: new Map(doc.exchanges.map((x) => [x.seq, x])), seals: new Map(doc.reveals.map((r) => [r.hand, r])), scored,
  });
  const { summary } = doc, { adjusted } = summary;
  assert.deepEqual([review(summary).score, review(summary).verdict], [{ checked: 5, wrong: 0 }, 'clean']);
  assert.notEqual(Math.round(adjusted!.netBbPer100), Math.round(summary.netBbPer100!));
  for (const claim of [{ ...summary, netBbPer100: summary.netBbPer100! + 1 }, { ...summary, adjusted: { ...adjusted!, netBbPer100: adjusted!.netBbPer100 - 1 } }, { ...summary, adjusted: null }]) {
    assert.deepEqual([review(claim).score.wrong, review(claim).verdict], [5, 'broken']);
  }
  // While the news of a new deal is still on its way, there is nothing to compare.
  assert.equal(review({ ...summary, pairsDone: 4, netBbPer100: 0 }).verdict, 'clean');
  assert.deepEqual([doc.exported.result.netBbPer100.A, doc.exported.result.withoutLuckyCards.netBbPer100], [summary.netBbPer100, { A: adjusted!.netBbPer100, B: -adjusted!.netBbPer100 }]);
});

test('a final table has win chances but no score', async () => {
  const doc = await play(FINAL, 'no score');
  assert.deepEqual([doc.summary.adjusted, doc.summary.netBbPer100, doc.exported.result.withoutLuckyCards], [null, null, undefined]);
});

test('no player is ever told a chance to win', async () => {
  for (const over of [{ pairs: 6 }, { ...FINAL }]) {
    const { exchanges, briefing } = await play(over, 'told');
    assert.ok(exchanges.length > 10);
    for (const { prompt } of exchanges) assert.doesNotMatch(prompt ?? '', /%|percent|chance|odds|probab|equity|likely|luck/i);
    assert.doesNotMatch(briefing, /%|percent|chance|odds|probab|equity|luck/i);
  }
});

test('a chance changes once its card has landed, and always adds up to 100', () => {
  for (const [street, n, bets] of [['flop', 3, 10], ['flop', 3, 0], ['turn', 1, 10], ['river', 1, 0]] as const) {
    const e = { type: 'board', street, cards: cards('Kd7c2d').slice(0, n) } as unknown as MatchEvent, before = { ...emptyTable(), bets: [bets, bets] as [number, number] };
    assert.ok(landsAt(e, before) > 0.5 && landsAt(e, before) < lengthOf(e, before) - 0.1, `${street} ${landsAt(e, before)}`);
  }
  const from = (left: number, right: number, ties = 0) => percents({ wins: [left, right], ties, all: left + right + ties });
  assert.deepEqual(from(625, 375), ['63%', '37%']);
  assert.deepEqual([from(1, 0), from(0, 1), from(0, 0, 1)], [['100%', '0%'], ['0%', '100%'], ['Split', 'Split']]);
  assert.deepEqual([from(3, 997), from(997, 3)], [['<1%', '>99%'], ['>99%', '<1%']], 'a slim chance is not none');
  assert.deepEqual(from(20, 20, 60), ['50%', '50%']);
});
