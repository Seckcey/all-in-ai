import { RANKS, RANK_NAMES, RANK_PLURALS, rankOf, suitOf, type Card } from './cards.ts';

export const CATEGORIES = [
  'high card', 'pair', 'two pair', 'three of a kind', 'straight', 'flush', 'full house', 'four of a kind', 'straight flush',
] as const;

/**
 * Score exactly five cards. A higher score always wins and equal scores always split:
 * the category sits in the top digit, then the ranks in the order they break ties.
 */
export function scoreFive(a: number, b: number, c: number, d: number, e: number, flush: boolean): number {
  const counts = COUNTS;
  counts.fill(0);
  counts[a]++; counts[b]++; counts[c]++; counts[d]++; counts[e]++;
  const mask = (1 << a) | (1 << b) | (1 << c) | (1 << d) | (1 << e);

  let quad = -1, trip = -1, highPair = -1, lowPair = -1;
  for (let r = 12; r >= 0; r--) {
    const n = counts[r];
    if (n === 4) quad = r;
    else if (n === 3) trip = r;
    else if (n === 2) { if (highPair < 0) highPair = r; else lowPair = r; }
  }

  let straight = -1;
  if (mask === 0b1000000001111) straight = 3; // the wheel: ace plays low, five is high
  else {
    const low = mask & -mask;
    if (mask === low * 0b11111) straight = 31 - Math.clz32(mask);
  }

  if (straight >= 0 && flush) return pack(8, straight);
  if (quad >= 0) return pack(7, quad, highest(counts, 1));
  if (trip >= 0 && highPair >= 0) return pack(6, trip, highPair);
  if (flush) return packKickers(5, counts, 1);
  if (straight >= 0) return pack(4, straight);
  if (trip >= 0) return packKickers(3, counts, 1, trip);
  if (lowPair >= 0) return packKickers(2, counts, 1, highPair, lowPair);
  if (highPair >= 0) return packKickers(1, counts, 1, highPair);
  return packKickers(0, counts, 1);
}

const COUNTS = new Uint8Array(13);

function highest(counts: Uint8Array, n: number): number {
  for (let r = 12; r >= 0; r--) if (counts[r] === n) return r;
  return 0;
}

function pack(category: number, ...ranks: number[]): number {
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 13 + (ranks[i] ?? 0);
  return score;
}

function packKickers(category: number, counts: Uint8Array, n: number, ...lead: number[]): number {
  let score = category, used = 0;
  for (const r of lead) { score = score * 13 + r; used++; }
  for (let r = 12; r >= 0 && used < 5; r--) if (counts[r] === n) { score = score * 13 + r; used++; }
  for (; used < 5; used++) score *= 13;
  return score;
}

export interface HandValue {
  score: number;
  category: string;
  /** For example "Two pair, kings and nines". */
  label: string;
  best: Card[];
}

/** The best five-card hand from five, six or seven cards. */
export function bestScore(cards: readonly Card[]): number {
  return search(cards).score;
}

export function evaluate(cards: readonly Card[]): HandValue {
  const { score, pick } = search(cards);
  const unpacked = unpack(score);
  const best = inReadingOrder(pick.map((i) => cards[i]), unpacked);
  return { score, category: CATEGORIES[unpacked.category], label: describe(unpacked.category, unpacked.ranks), best };
}

/** What a player holds while the board is still coming. Before the flop two cards make a pair or nothing. */
export function soFar(hole: readonly Card[], board: readonly Card[]): string {
  if (hole.length + board.length >= 5) return evaluate([...hole, ...board]).label;
  const [high, low] = hole.map(rankOf).sort((a, b) => b - a);
  return describe(high === low ? 1 : 0, [high]);
}

function search(cards: readonly Card[]): { score: number; pick: number[] } {
  const n = cards.length;
  if (n < 5 || n > 7) throw new Error(`Cannot evaluate ${n} cards`);
  const r = cards.map(rankOf);
  const s = cards.map(suitOf);
  let score = -1;
  let pick: number[] = [];
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const flush = s[a] === s[b] && s[a] === s[c] && s[a] === s[d] && s[a] === s[e];
            const value = scoreFive(r[a], r[b], r[c], r[d], r[e], flush);
            if (value > score) { score = value; pick = [a, b, c, d, e]; }
          }
  return { score, pick };
}

function unpack(score: number): { category: number; ranks: number[] } {
  const ranks: number[] = [];
  let rest = score;
  for (let i = 0; i < 5; i++) { ranks.unshift(rest % 13); rest = Math.floor(rest / 13); }
  return { category: rest, ranks };
}

/** Matched cards first, then high to low, with the ace at the bottom of a five-high straight. */
function inReadingOrder(best: Card[], { category, ranks }: { category: number; ranks: number[] }): Card[] {
  const wheel = (category === 4 || category === 8) && ranks[0] === 3;
  const value = (card: Card) => (wheel && card[0] === 'A' ? -1 : rankOf(card));
  const count = (card: Card) => best.filter((c) => c[0] === card[0]).length;
  return [...best].sort((x, y) => count(y) - count(x) || value(y) - value(x));
}

function describe(category: number, ranks: number[]): string {
  const one = (i: number) => RANK_NAMES[RANKS[ranks[i]]];
  const many = (i: number) => RANK_PLURALS[RANKS[ranks[i]]];
  switch (category) {
    case 8: return ranks[0] === 12 ? 'Royal flush' : `Straight flush, ${one(0)} high`;
    case 7: return `Four ${many(0)}`;
    case 6: return `Full house, ${many(0)} over ${many(1)}`;
    case 5: return `Flush, ${one(0)} high`;
    case 4: return `Straight, ${one(0)} high`;
    case 3: return `Three ${many(0)}`;
    case 2: return `Two pair, ${many(0)} and ${many(1)}`;
    case 1: return `Pair of ${many(0)}`;
    default: return `${one(0)[0].toUpperCase()}${one(0).slice(1)} high`;
  }
}
