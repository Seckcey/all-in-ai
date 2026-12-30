import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullDeck, rankOf, suitOf } from '../shared/cards.ts';
import { bestScore, CATEGORIES, evaluate, scoreFive } from '../server/poker/evaluate.ts';

const hand = (text: string) => evaluate(text.split(' '));

test('every five-card hand lands in the right category', () => {
  const deck = fullDeck();
  const r = deck.map(rankOf);
  const s = deck.map(suitOf);
  const counts = new Array(9).fill(0);
  const base = 13 ** 5;
  for (let a = 0; a < 48; a++)
    for (let b = a + 1; b < 49; b++)
      for (let c = b + 1; c < 50; c++)
        for (let d = c + 1; d < 51; d++)
          for (let e = d + 1; e < 52; e++) {
            const flush = s[a] === s[b] && s[a] === s[c] && s[a] === s[d] && s[a] === s[e];
            counts[Math.floor(scoreFive(r[a], r[b], r[c], r[d], r[e], flush) / base)]++;
          }
  // The published frequencies for all 2,598,960 hands.
  assert.deepEqual(counts, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
});

test('categories rank in order', () => {
  const ladder = [
    'Ah Kd 9c 5s 2h', '2h 2d 9c 5s Ah', '2h 2d 3c 3s Ah', '2h 2d 2c 5s Ah', 'Ah 2d 3c 4s 5h',
    '2h 4h 6h 8h Th', '2h 2d 2c 3s 3h', '2h 2d 2c 2s 3h', 'Ah 2h 3h 4h 5h',
  ].map(hand);
  ladder.forEach((h, i) => assert.equal(h.category, CATEGORIES[i]));
  for (let i = 1; i < ladder.length; i++) assert.ok(ladder[i].score > ladder[i - 1].score);
});

test('kickers and ties', () => {
  assert.ok(hand('Ah Ad Kc 7s 2h').score > hand('As Ac Qc 7d 2d').score);
  assert.equal(hand('Ah Kd Qc Js 9h').score, hand('As Kc Qh Jd 9c').score);
  assert.ok(hand('6h 5d 4c 3s 2h').score > hand('Ah 2d 3c 4s 5h').score, 'the wheel is the lowest straight');
  assert.ok(hand('Kh Kd Kc 2s 2h').score > hand('Qh Qd Qc As Ah').score, 'trips outrank the pair in a full house');
});

test('seven cards use the best five', () => {
  const boat = hand('Kh Kd Kc 9s 9h 9d 2c');
  assert.equal(boat.label, 'Full house, kings over nines');
  assert.deepEqual(boat.best.map((c) => c[0]), ['K', 'K', 'K', '9', '9']);
  assert.equal(hand('2h 3h 4h 5h 6h 7h 8s').label, 'Straight flush, seven high');
  assert.equal(hand('Th Jh Qh Kh Ah 2c 2d').label, 'Royal flush');
  assert.equal(hand('Ah Kd 7c 7s 4h 4d 2c').label, 'Two pair, sevens and fours');
  const board = 'Ts Js Qs Ks As'.split(' ');
  assert.equal(bestScore([...board, '2c', '2d']), bestScore([...board, 'Ah', 'Ad']), 'both play the board');
});

test('best five reads naturally', () => {
  assert.deepEqual(hand('2c 3d 4h 5s 6c Kd Kh').best, ['6c', '5s', '4h', '3d', '2c']);
  assert.deepEqual(hand('Ac 2d 3h 4s 5c Kd Qh').best, ['5c', '4s', '3h', '2d', 'Ac']);
  assert.deepEqual(hand('9c 9d Ah 4s 4c Kd 2h').best, ['9c', '9d', '4s', '4c', 'Ah']);
});
