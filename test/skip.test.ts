import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ROBOTS, STEPS } from '../shared/ladder.ts';
import type { MatchEvent } from '../shared/protocol.ts';
import { Timeline, TUNNEL_SECONDS, type LeftOut } from '../web/src/replay/timeline.ts';
import { board } from '../web/src/words.ts';
import { FINAL, open, settings, tempDir, until } from './helpers.ts';

const { dir, clean } = tempDir();
const NONE: LeftOut = { except: -1 };
let paired: readonly MatchEvent[], final: readonly MatchEvent[];

before(async () => {
  const { store, table } = open(dir);
  const [a, b] = [store.create(settings({ pairs: 6 }), 'skip'), store.create(settings(FINAL), 'keep')];
  table.wake();
  await until(() => a.isOver && b.isOver, 'both matches end', 30_000);
  [paired, final] = [a.events, b.events];
});
after(clean);

/** Plays a match from its start in small steps, the way the page does, and gives the events that were on show. */
function watch(line: Timeline, leftOut: LeftOut): Set<MatchEvent> {
  const seen = new Set<MatchEvent>();
  for (let time = 0, steps = 0; time < line.duration; time += 0.05) {
    assert.ok(++steps < 100_000, 'playback gets to the end');
    const to = line.skipSwapped(time, leftOut);
    if (to.waiting) break;
    assert.ok(to.time >= time, 'playback never runs backwards');
    time = to.time;
    seen.add(line.at(time)!.beat.event);
  }
  return seen;
}
const legOf = (line: Timeline, e: MatchEvent) => line.bySeq(e.seq)!.after.leg;

test('whoever skips the swapped hands sees every first hand and what each deal came to', () => {
  const line = new Timeline(paired), seen = watch(line, NONE);
  for (const e of paired) {
    const result = e.type === 'pair_ended' || e.type === 'match_ended';
    if (legOf(line, e) === 0 || result) assert.ok(seen.has(e), `${e.type} ${e.seq} is shown`);
    // Only the tunnel at the start of a swapped hand is left, and nobody can see a card in there.
    else assert.equal(seen.has(e), e.type === 'hand_started', `${e.type} ${e.seq}`);
  }
  assert.equal([...seen].filter((e) => e.type === 'pair_ended').length, 6);
});

test('a swapped hand that somebody picked is shown whole, and only that one', () => {
  const line = new Timeline(paired), seen = watch(line, { except: 3 });
  const shown = new Set([...seen].filter((e) => legOf(line, e) === 1 && e.type === 'decision').map((e) => line.bySeq(e.seq)!.after.hand));
  assert.deepEqual([...shown], [3]);
  for (const e of paired) if (line.bySeq(e.seq)!.after.hand === 3) assert.ok(seen.has(e), `${e.type} ${e.seq}`);
});

test('playback waits before a swapped hand that is still being played, and gives none of it away', () => {
  const end = paired.findIndex((e) => e.type === 'pair_ended'), start = paired.findIndex((e) => e.type === 'hand_started' && e.leg === 1);
  for (let n = start + 1; n <= end; n++) {
    const line = new Timeline(paired.slice(0, n)), hand = line.hands[1];
    for (const time of [hand.start, hand.start + TUNNEL_SECONDS / 2, line.duration]) {
      const to = line.skipSwapped(time, NONE);
      assert.ok(to.waiting && to.time < hand.start && line.at(to.time)!.beat.after.hand === 0, `after ${n} events`);
    }
  }
  const line = new Timeline(paired.slice(0, end + 1)), hand = line.hands[1];
  const inside = line.skipSwapped(hand.start + TUNNEL_SECONDS / 2, NONE), out = line.skipSwapped(hand.start + TUNNEL_SECONDS + 0.01, NONE);
  assert.deepEqual([inside.waiting, inside.time], [false, hand.start + TUNNEL_SECONDS / 2]);
  assert.equal(line.at(out.time)!.beat.event.type, 'pair_ended');
});

test('a match that was ended during a swapped hand does not leave the page waiting', () => {
  const start = paired.findIndex((e) => e.type === 'hand_started' && e.leg === 1), cut = paired.slice(0, start + 5);
  const stop = { type: 'match_ended', seq: cut.at(-1)!.seq + 1, t: cut.at(-1)!.t, reason: 'stopped' } satisfies MatchEvent;
  const line = new Timeline([...cut, stop]), to = line.skipSwapped(line.hands[1].start + 1, NONE);
  assert.deepEqual([to.waiting, line.at(to.time)!.beat.event.type], [false, 'match_ended']);
});

test('the step buttons pass over the swapped hands, forwards and back', () => {
  const line = new Timeline(paired);
  const walk = (by: 'next' | 'previous', leftOut?: LeftOut) => {
    const stops: number[] = [];
    for (let beat = line[by](by === 'next' ? -1 : line.duration + 1, leftOut); beat; beat = line[by](beat.start, leftOut)) stops.push(beat.event.seq);
    return stops;
  };
  const all = walk('next'), some = walk('next', NONE);
  assert.deepEqual([walk('previous').reverse(), walk('previous', NONE).reverse()], [all, some]);
  assert.deepEqual(some, all.filter((seq) => { const { after: t, event: e } = line.bySeq(seq)!; return t.leg === 0 || e.type === 'pair_ended' || e.type === 'match_ended'; }));
});

test('both hands on the sign add up to what the deal came to', () => {
  const line = new Timeline(paired);
  for (const e of paired) if (e.type === 'pair_ended') {
    const [first, swapped] = [line.netOf(e.deal * 2)!, line.netOf(e.deal * 2 + 1)!];
    assert.deepEqual({ A: first.A + swapped.A, B: first.B + swapped.B }, e.net);
  }
  assert.equal(new Timeline(paired.slice(0, 4)).netOf(0), null, 'nothing to show before the hand is over');
});

test('a final table has no swapped hands, so nothing is ever left out', () => {
  const line = new Timeline(final);
  assert.equal(watch(line, NONE).size, final.length);
});

test('the departure board has room for the robots of the Ladder', () => {
  const names = [...ROBOTS, ...STEPS.filter((s) => s.task === 'tempt')].map((r) => (r.id === 'baseline' ? 'Baseline' : r.name));
  for (const robot of names) for (const beat of new Timeline(paired).beats) for (const acting of [false, true]) {
    const { now, last } = board(beat, acting, (seat, t) => (t.seats[seat] === 'A' ? 'Gemini 3.8' : robot));
    for (const choices of [now, last]) assert.ok(choices.some((c) => c.length <= 24), choices.at(-1));
  }
});
