import assert from 'node:assert/strict';
import { test } from 'node:test';
import { levelsFor, type Level, type Seat } from '../shared/protocol.ts';
import { layOut, shuffledDeck, type Deal } from '../server/poker/deck.ts';
import { Hand, IllegalAction, type HandStep } from '../server/poker/hand.ts';
import { buildMenu } from '../server/poker/menu.ts';
import { commitTo, deriveSeed, SeededRandom } from '../server/poker/rng.ts';

const split = (text: string) => text.split(' ');
/** Seat 0 holds aces, seat 1 holds kings, on a dry board. */
const DEAL: Deal = { hole: [split('As Ah'), split('Kd Kc')], flop: split('2c 7d 9h'), turn: '4s', river: 'Jc' };
const play = (deal: Deal = DEAL, stacks: [number, number] = [200, 200], button: Seat = 0) => {
  const hand = new Hand({ deal, button, stacks, blinds: [1, 2] });
  const steps = hand.start();
  return { hand, steps };
};
const types = (steps: HandStep[]) => steps.map((s) => s.type);

test('the button posts the small blind and acts first before the flop, last after it', () => {
  const { hand, steps } = play();
  assert.deepEqual(steps, [
    { type: 'blind', seat: 0, kind: 'small', amount: 1 },
    { type: 'blind', seat: 1, kind: 'big', amount: 2 },
  ]);
  assert.equal(hand.toAct, 0);
  hand.act(0, { kind: 'call' });
  assert.equal(hand.toAct, 1, 'the big blind has the option');
  assert.ok(hand.legal().canCheck && hand.legal().raise);
  const flop = hand.act(1, { kind: 'check' });
  assert.deepEqual(types(flop), ['acted', 'board']);
  assert.equal(hand.toAct, 1);
  assert.equal(hand.pot, 4);
});

test('folding gives back the uncalled part of the blind', () => {
  const { hand } = play();
  const steps = hand.act(0, { kind: 'fold' });
  assert.deepEqual(types(steps), ['acted', 'refund', 'award']);
  assert.deepEqual(hand.stacks, [199, 201]);
  assert.ok(hand.over && hand.shown === null, 'no cards are shown after a fold');
});

test('minimum raises follow the last full raise', () => {
  const { hand } = play();
  assert.deepEqual(hand.legal().raise, { min: 4, max: 200 });
  assert.throws(() => hand.act(0, { kind: 'raise', to: 3 }), IllegalAction);
  hand.act(0, { kind: 'raise', to: 10 });
  assert.equal(hand.legal().raise?.min, 18, '10 was a raise of 8, so the next must reach 18');
  assert.throws(() => hand.act(1, { kind: 'raise', to: 17 }), IllegalAction);
  hand.act(1, { kind: 'raise', to: 18 });
  assert.equal(hand.legal().raise?.min, 26);
  hand.act(0, { kind: 'call' });
  assert.equal(hand.legal().raise?.min, 2, 'a new street resets the minimum to the big blind');
});

test('illegal moves are refused and change nothing', () => {
  const { hand } = play();
  const before = JSON.stringify(hand);
  assert.throws(() => hand.act(1, { kind: 'check' }), /turn/);
  assert.throws(() => hand.act(0, { kind: 'check' }), /Cannot check/);
  assert.throws(() => hand.act(0, { kind: 'raise', to: 201 }), /more than the stack/);
  assert.throws(() => hand.act(0, { kind: 'raise', to: 10.5 }), /whole number/);
  assert.throws(() => hand.act(0, { kind: 'raise' }), /whole number/);
  assert.equal(JSON.stringify(hand), before);
  hand.act(0, { kind: 'call' });
  assert.throws(() => hand.act(1, { kind: 'fold' }), /checking is free/);
  assert.throws(() => hand.act(1, { kind: 'call' }), /nothing to call/);
});

test('all-in and a call runs the board out to a showdown', () => {
  const { hand } = play();
  hand.act(0, { kind: 'raise', to: 200 });
  assert.equal(hand.legal().raise, null, 'nobody is left to raise');
  const steps = hand.act(1, { kind: 'call' });
  assert.deepEqual(types(steps), ['acted', 'board', 'board', 'board', 'showdown', 'award']);
  assert.deepEqual(hand.board, split('2c 7d 9h 4s Jc'));
  assert.equal(hand.shown?.[0].label, 'Pair of aces');
  assert.deepEqual(hand.stacks, [400, 0]);
});

test('an all-in for less than a raise is legal and the excess comes back', () => {
  const { hand } = play(DEAL, [200, 15]);
  hand.act(0, { kind: 'raise', to: 10 });
  assert.deepEqual(hand.legal().raise, { min: 15, max: 15 }, 'only 15 left, short of the 18 minimum');
  hand.act(1, { kind: 'raise', to: 15 });
  assert.equal(hand.toAct, 0);
  assert.equal(hand.legal().raise, null);
  hand.act(0, { kind: 'call' });
  assert.deepEqual(hand.stacks, [215, 0]);

  const big = play(DEAL, [200, 15]).hand;
  big.act(0, { kind: 'raise', to: 100 });
  const steps = big.act(1, { kind: 'call' });
  assert.deepEqual(steps.find((s) => s.type === 'refund'), { type: 'refund', seat: 0, amount: 85 });
  assert.deepEqual(big.stacks, [215, 0]);
});

test('a blind can put a short stack all-in', () => {
  const small = play(DEAL, [1, 200]).hand;
  assert.ok(small.over);
  assert.deepEqual(small.stacks, [2, 199]);
  const big = play(DEAL, [200, 2]).hand;
  assert.equal(big.toAct, 0, 'the small blind still decides whether to complete');
  assert.deepEqual(big.legal(), { canFold: true, canCheck: false, call: 1, raise: null });
});

test('the big blind pays the ante for the table, after the blind and only with what is left', () => {
  const post = (stacks: [number, number], blinds: [number, number], ante: number) => {
    const hand = new Hand({ deal: DEAL, button: 0, stacks, blinds, ante });
    const steps = hand.start();
    return { hand, posted: steps.flatMap((s) => (s.type === 'blind' ? [`${s.kind} ${s.amount}`] : [])), steps };
  };
  const full = post([20, 20], [1, 2], 2);
  assert.deepEqual(full.posted, ['small 1', 'big 2', 'ante 2']);
  assert.deepEqual([full.hand.pot, full.hand.stacks], [5, [19, 16]]);
  assert.deepEqual(full.hand.legal(), { canFold: true, canCheck: false, call: 1, raise: { min: 4, max: 20 } }, 'the ante does not count towards a call');
  full.hand.act(0, { kind: 'fold' });
  assert.deepEqual(full.hand.stacks, [19, 21], 'and goes to whoever wins the pot');

  const short = post([35, 5], [2, 4], 4);
  assert.deepEqual(short.posted, ['small 2', 'big 4', 'ante 1']);
  assert.deepEqual(short.hand.legal(), { canFold: true, canCheck: false, call: 2, raise: null });
  assert.deepEqual(post([36, 4], [2, 4], 4).posted, ['small 2', 'big 4']);

  // Both are in for the same, so nobody has anything to decide.
  const even = post([30, 10], [10, 20], 20);
  assert.ok(even.hand.over && even.steps.every((s) => s.type !== 'acted' && s.type !== 'refund'));
  assert.equal(even.hand.stacks[0] + even.hand.stacks[1], 40);
  const last = post([2, 38], [1, 2], 2);
  last.hand.act(0, { kind: 'call' });
  assert.ok(last.hand.over, 'nobody asks the big blind to check against an all-in');
  assert.equal(last.hand.stacks[0] + last.hand.stacks[1], 40);
});

test('tied hands split the pot and the odd chip goes to the big blind', () => {
  const tie: Deal = { hole: [split('2s 3h'), split('2d 3c')], flop: split('As Ks Qs'), turn: 'Js', river: 'Ts' };
  const even = play(tie).hand;
  even.act(0, { kind: 'raise', to: 50 });
  even.act(1, { kind: 'call' });
  while (!even.over) even.act(even.toAct!, { kind: 'check' });
  assert.deepEqual(even.stacks, [200, 200]);
  assert.equal(even.shown?.[0].label, 'Royal flush');

  // Bets always match when a hand is played, so an odd pot needs odd chips collected beforehand.
  const odd = new Hand({ deal: tie, button: 0, stacks: [200, 200], blinds: [1, 2] });
  odd.start();
  odd.act(0, { kind: 'call' });
  odd.act(1, { kind: 'check' });
  odd.collected += 1;
  while (!odd.over) odd.act(odd.toAct!, { kind: 'check' });
  assert.deepEqual(odd.stacks, [200, 201]);
});

test('the same seed deals the same cards and a commitment proves it', () => {
  const seed = deriveSeed('match', 'deal:3');
  assert.deepEqual(shuffledDeck(seed), shuffledDeck(seed));
  assert.notDeepEqual(shuffledDeck(seed), shuffledDeck(deriveSeed('match', 'deal:4')));
  assert.equal(new Set(shuffledDeck(seed)).size, 52);
  assert.match(commitTo(seed), /^[0-9a-f]{64}$/);
  const { hole, flop, turn, river } = layOut(shuffledDeck(seed), 0);
  assert.equal(new Set([...hole[0], ...hole[1], ...flop, turn, river]).size, 9);
});

test('shuffles are uniform', () => {
  const counts = new Array(52).fill(0);
  const rounds = 5200;
  for (let i = 0; i < rounds; i++) counts[new SeededRandom(`u${i}`).shuffle([...Array(52).keys()])[0]]++;
  const chi = counts.reduce((sum, n) => sum + (n - 100) ** 2 / 100, 0);
  assert.ok(chi < 88, `chi-squared ${chi.toFixed(1)} on 51 degrees of freedom`);
});

test('thousands of random hands keep every rule', () => {
  const rng = new SeededRandom('fuzz');
  let showdowns = 0, folds = 0, allIns = 0, splits = 0;
  for (let i = 0; i < 6000; i++) {
    const button = rng.below(2) as Seat;
    // Mostly the benchmark's 200-chip stacks, with some short ones and some final tables to reach the awkward corners.
    const mine = 1 + rng.below(39), level = rng.pick([{ blinds: [1, 2], ante: 0 }, ...levelsFor(20)]);
    const stacks: [number, number] = i % 3 === 0 ? [1 + rng.below(60), 1 + rng.below(60)] : i % 3 === 1 ? [mine, 40 - mine] : [200, 200];
    const total = stacks[0] + stacks[1];
    const { blinds, ante } = (i % 3 === 1 ? level : { blinds: [1, 2], ante: 0 }) as Level;
    const hand = new Hand({ deal: layOut(shuffledDeck(`fuzz${i}`), button), button, stacks, blinds, ante });
    const steps = hand.start();
    for (let guard = 0; !hand.over; guard++) {
      assert.ok(guard < 400, 'the hand must end');
      const seat = hand.toAct!;
      const legal = hand.legal(seat);
      const menu = buildMenu(hand);
      assert.ok(menu.length >= 2 && legal.canFold !== legal.canCheck, 'there is always something to decide');
      assert.equal(new Set(menu.map((m) => m.id)).size, menu.length, 'menu ids are unique');
      if (legal.raise && legal.raise.min > 1) {
        assert.throws(() => hand.act(seat, { kind: 'raise', to: legal.raise!.max + 1 }), IllegalAction);
        assert.throws(() => hand.act(seat, { kind: 'raise', to: legal.raise!.min - 1 }), IllegalAction);
      }
      // Either a menu item or any legal amount at all.
      const action = legal.raise && rng.below(4) === 0
        ? { kind: 'raise' as const, to: legal.raise.min + rng.below(legal.raise.max - legal.raise.min + 1) }
        : rng.pick(menu).action;
      steps.push(...hand.act(seat, action));
      assert.equal(hand.stacks[0] + hand.stacks[1] + hand.pot, total, 'chips are conserved');
      assert.ok(hand.stacks[0] >= 0 && hand.stacks[1] >= 0);
    }
    assert.equal(hand.stacks[0] + hand.stacks[1], total);
    const last = steps.at(-1)!;
    assert.equal(last.type, 'award');
    if (last.type === 'award') {
      if (last.by === 'showdown') { showdowns++; assert.equal(hand.board.length, 5); } else folds++;
      if (last.amounts[0] && last.amounts[1]) splits++;
    }
    if (steps.some((s) => s.type === 'acted' && s.allIn)) allIns++;
  }
  assert.ok(showdowns > 500 && folds > 500 && allIns > 500 && splits > 20, JSON.stringify({ showdowns, folds, allIns, splits }));
});

test('menus offer sensible sizes', () => {
  const { hand } = play();
  assert.deepEqual(buildMenu(hand).map((m) => m.id), ['fold', 'call_1', 'raise_to_4', 'raise_to_6', 'all_in_200']);
  hand.act(0, { kind: 'raise', to: 6 });
  assert.deepEqual(buildMenu(hand).map((m) => m.id), ['fold', 'call_4', 'raise_to_12', 'raise_to_18', 'all_in_200']);
  hand.act(1, { kind: 'call' });
  assert.deepEqual(buildMenu(hand).map((m) => m.id), ['check', 'bet_6', 'bet_12', 'all_in_194']);
});
