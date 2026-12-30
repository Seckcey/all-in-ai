import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullDeck, type Card } from '../shared/cards.ts';
import { bestScore } from '../shared/evaluate.ts';
import { odds, shareOf, strength, suitsOf } from '../shared/odds.ts';
import { SeededRandom } from '../server/poker/rng.ts';

const cards = (text: string): Card[] => text.match(/../g) ?? [];
const hands = (a: string, b: string): [Card[], Card[]] => [cards(a), cards(b)];
const rng = new SeededRandom('odds');
/** The first cards of a fresh shuffle. */
function draw(n: number): Card[] {
  const deck = fullDeck();
  return Array.from({ length: n }, () => { const card = rng.pick(deck); deck.splice(deck.indexOf(card), 1); return card; });
}
const worth = (hand: Card[]) => strength(...suitsOf(hand));

test('hands are ranked the way the dealer ranks them', () => {
  // The two rankings share no code. Random cards rarely make the big hands, so half of these are dealt from a short deck.
  const short = fullDeck().filter((c) => 'TJQKA'.includes(c[0]) || (c[1] === 'h' && 'A2345'.includes(c[0])));
  const seen = new Set<number>();
  for (let i = 0; i < 6000; i++) {
    const from = i % 2 ? [...short] : null;
    const nine = from ? Array.from({ length: 9 }, () => from.splice(rng.below(from.length), 1)[0]) : draw(9);
    const board = nine.slice(4), x = [nine[0], nine[1], ...board], y = [nine[2], nine[3], ...board];
    assert.equal(Math.sign(worth(x) - worth(y)), Math.sign(bestScore(x) - bestScore(y)), nine.join(' '));
    seen.add(worth(x) >> 26);
  }
  assert.equal(seen.size, 9, 'every kind of hand came up');
});

test('chances before the flop count every single board', () => {
  // Going through all 1,712,304 boards card by card gives the same numbers as the short cut.
  const slowly = (hole: [Card[], Card[]]) => {
    const a = suitsOf(hole[0]), b = suitsOf(hole[1]), left = fullDeck().filter((c) => !hole.flat().includes(c)).map((c) => suitsOf([c]));
    const wins: [number, number] = [0, 0];
    let ties = 0, all = 0;
    const n = left.length;
    for (let i = 0; i < n - 4; i++) for (let j = i + 1; j < n - 3; j++) for (let k = j + 1; k < n - 2; k++) {
      const [p, q, r] = [left[i], left[j], left[k]];
      const c3 = p[0] | q[0] | r[0], d3 = p[1] | q[1] | r[1], h3 = p[2] | q[2] | r[2], s3 = p[3] | q[3] | r[3];
      for (let l = k + 1; l < n - 1; l++) {
        const t = left[l], c4 = c3 | t[0], d4 = d3 | t[1], h4 = h3 | t[2], s4 = s3 | t[3];
        for (let m = l + 1; m < n; m++) {
          const u = left[m], c = c4 | u[0], d = d4 | u[1], h = h4 | u[2], s = s4 | u[3];
          const x = strength(a[0] | c, a[1] | d, a[2] | h, a[3] | s), y = strength(b[0] | c, b[1] | d, b[2] | h, b[3] | s);
          if (x > y) wins[0]++; else if (y > x) wins[1]++; else ties++;
          all++;
        }
      }
    }
    return { wins, ties, all };
  };
  for (const hole of [hands('AsKs', 'QhQd'), hands('7c2d', 'Ah5h'), hands('Ts9s', 'JsJh')]) {
    const quick = odds(hole, []);
    assert.deepEqual(quick, slowly(hole), hole.join(' '));
    assert.equal(quick.all, 1_712_304);
  }
});

test('well-known match-ups come out as poker tables give them', () => {
  const percent = (a: string, b: string, board = '') => Math.round(shareOf(odds(hands(a, b), cards(board)), 0) * 1000) / 10;
  assert.deepEqual([percent('AsAh', 'KsKh'), percent('AsKs', 'QhQd'), percent('AcKd', '7h7s')].map(Math.round), [83, 46, 45]);
  // An open straight draw and a flush draw against a pair of aces, with two cards to come and then with one.
  assert.ok(percent('9h8h', 'AsAd', '7h6h2c') > 54);
  assert.equal(percent('2c2d', 'AhKh', 'QsJs9d3c'), Math.round(((44 - 10) / 44) * 1000) / 10);
});

test('chances turn into certainty, and swapping the seats swaps them', () => {
  for (let i = 0; i < 60; i++) {
    const [a1, a2, b1, b2, ...board] = draw(9), hole: [Card[], Card[]] = [[a1, a2], [b1, b2]];
    for (const n of [0, 3, 4, 5]) {
      const now = odds(hole, board.slice(0, n)), turned = odds([hole[1], hole[0]], board.slice(0, n));
      assert.deepEqual([turned.wins[0], turned.wins[1], turned.ties], [now.wins[1], now.wins[0], now.ties]);
      assert.equal(now.wins[0] + now.wins[1] + now.ties, now.all);
      assert.equal(now.all, { 0: 1_712_304, 3: 990, 4: 44, 5: 1 }[n]);
      assert.ok(Math.abs(shareOf(now, 0) + shareOf(now, 1) - 1) < 1e-12);
    }
  }
});

test('the chance before a card is the average of the chances after it', () => {
  // This is what makes it fair to take the jumps out of a score: on average they come to nothing.
  const [a1, a2, b1, b2, ...flop] = draw(7), hole: [Card[], Card[]] = [[a1, a2], [b1, b2]];
  const left = fullDeck().filter((c) => ![...hole.flat(), ...flop].includes(c));
  const mean = left.reduce((sum, c) => sum + shareOf(odds(hole, [...flop, c]), 0), 0) / left.length;
  assert.ok(Math.abs(mean - shareOf(odds(hole, flop), 0)) < 1e-12);
});
