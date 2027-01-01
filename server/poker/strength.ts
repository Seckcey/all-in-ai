import { rankOf, suitOf, type Card } from '../../shared/cards.ts';

/**
 * What the best five of up to seven cards are worth, as one number: more always wins, and the same number splits. It says the same as
 * `bestScore` about who wins, only many times faster, because the questions of the Ladder are worked out over millions of hands.
 */
const RANK_BITS = 13;
/** The top card of the best straight in a set of ranks, or −1. The ace also goes below the two. */
const STRAIGHTS = new Int8Array(1 << RANK_BITS).fill(-1);
/** The five highest ranks of a set, as bits. */
const TOP = Array.from({ length: 6 }, () => new Uint16Array(1 << RANK_BITS));
const SIZE = new Uint8Array(1 << RANK_BITS);
for (let set = 0; set < 1 << RANK_BITS; set++) {
  SIZE[set] = SIZE[set >> 1] + (set & 1);
  const run = (set << 1) | (set >> 12);
  for (let top = 12; top >= 3; top--) if (((run >> (top - 3)) & 31) === 31) { STRAIGHTS[set] = top; break; }
  for (let n = 1; n <= 5; n++) { let left = set; while (SIZE[left] > n) left &= left - 1; TOP[n][set] = left; }
}
const high = (set: number) => 31 - Math.clz32(set);

/** Kind of hand in the top bits, then the ranks that decide, the most important ones first. */
const worth = (kind: number, lead = 0, second = 0, rest = 0): number => ((kind * 16 + lead) * 16 + second) * 8192 + rest;

/** The four suits as sets of ranks, one after the other. */
export function strength(c: number, d: number, h: number, s: number): number {
  let flush = 0;
  if (SIZE[c] >= 5) flush = c; else if (SIZE[d] >= 5) flush = d; else if (SIZE[h] >= 5) flush = h; else if (SIZE[s] >= 5) flush = s;
  if (flush && STRAIGHTS[flush] >= 0) return worth(8, STRAIGHTS[flush]);
  const all = c | d | h | s, four = c & d & h & s, three = ((c & d & (h | s)) | (h & s & (c | d))) & ~four, twice = (c & d) | (c & h) | (c & s) | (d & h) | (d & s) | (h & s), two = twice & ~three & ~four;
  if (four) { const q = high(four); return worth(7, q, 0, TOP[1][all & ~(1 << q)]); }
  if (three) {
    const t = high(three), more = (three & ~(1 << t)) | two;
    if (more) return worth(6, t, high(more));
  }
  if (flush) return worth(5, 0, 0, TOP[5][flush]);
  if (STRAIGHTS[all] >= 0) return worth(4, STRAIGHTS[all]);
  if (three) { const t = high(three); return worth(3, t, 0, TOP[2][all & ~(1 << t)]); }
  if (two) {
    const p = high(two), under = two & ~(1 << p);
    if (under) { const q = high(under); return worth(2, p, q, TOP[1][all & ~(1 << p) & ~(1 << q)]); }
    return worth(1, p, 0, TOP[3][all & ~(1 << p)]);
  }
  return worth(0, 0, 0, TOP[5][all]);
}
/** 0 a high card, 1 a pair, 2 two pair, 3 three of a kind, and so on. */
export const kindOf = (value: number): number => Math.floor(value / (16 * 16 * 8192));

/** Cards as sets of ranks, one for every suit. */
export function setsOf(cards: readonly Card[]): [number, number, number, number] {
  const sets: [number, number, number, number] = [0, 0, 0, 0];
  for (const card of cards) sets[suitOf(card)] |= 1 << rankOf(card);
  return sets;
}
