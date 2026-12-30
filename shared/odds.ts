import { rankOf, suitOf, type Card } from './cards.ts';

/**
 * How likely each of two hands is to win, worked out from both hands and the board alone. It goes through every way
 * the rest of the board can fall, so it is exact and always gives the same answer. It never sees the deck, and no
 * player ever sees it.
 */
export interface Odds {
  /** Out of `all` ways the board can still fall, how many win for seat 0 and seat 1. The rest split the pot. */
  wins: [number, number];
  ties: number;
  all: number;
}

/** The part of the pot a seat gets on average if nobody bets again. A split counts as half. */
export const shareOf = ({ wins, ties, all }: Odds, seat: 0 | 1): number => (wins[seat] + ties / 2) / all;

const known = new Map<string, Odds>();
/** Enough for the cards of about 12,000 deals. */
const ROOM = 50_000;

export function odds(hole: readonly [readonly Card[], readonly Card[]], board: readonly Card[]): Odds {
  const [a, b] = hole.map((cards) => cards.join(''));
  // Swapped hands meet the same cards from the other side.
  if (a > b) { const { wins: [x, y], ties, all } = odds([hole[1], hole[0]], board); return { wins: [y, x], ties, all }; }
  const key = `${a}${b}${board.join('')}`;
  let found = known.get(key);
  if (!found) {
    if (known.size >= ROOM) known.clear();
    known.set(key, found = board.length ? fromBoard(hole, board) : beforeFlop(hole));
  }
  return found;
}

// ---------------------------------------------------------------- the strength of seven cards

/*
 * Ranks are bits, from the two at bit 0 to the ace at bit 12, so sets of ranks can be compared as numbers. Two hands
 * of one kind are told apart first by the ranks that make the kind and then by the cards beside them.
 */
const SETS = 1 << 13;
const SIZE = new Uint8Array(SETS);
/** The highest rank of the best straight in a set, or 0. */
const RUN = new Uint16Array(SETS);
/** The highest two, three and five ranks of a set. */
const TOP2 = new Uint16Array(SETS), TOP3 = new Uint16Array(SETS), TOP5 = new Uint16Array(SETS);
const top = (set: number): number => 1 << (31 - Math.clz32(set));
for (let set = 1; set < SETS; set++) {
  SIZE[set] = SIZE[set >> 1] + (set & 1);
  // The ace also plays below the two.
  const low = (set << 1) | (set >> 12), run = low & (low >> 1) & (low >> 2) & (low >> 3) & (low >> 4);
  if (run) RUN[set] = top(run) << 3;
  let left = set, kept = 0;
  for (let n = 1; n <= 5; n++) {
    if (left) { const t = top(left); kept |= t; left ^= t; }
    if (n === 2) TOP2[set] = kept; else if (n === 3) TOP3[set] = kept; else if (n === 5) TOP5[set] = kept;
  }
}

const made = (kind: number, main: number, beside: number): number => (kind << 26) | (main << 13) | beside;

/** Without looking at suits. The sets hold the ranks that are there at least once, twice, three and four times. */
function byRank(one: number, two: number, three: number, four: number): number {
  if (four) return made(7, four, top(one ^ four));
  if (three) {
    const trips = top(three), rest = two ^ trips;
    if (rest) return made(6, trips, top(rest));
    return RUN[one] ? made(4, RUN[one], 0) : made(3, trips, TOP2[one ^ trips]);
  }
  if (RUN[one]) return made(4, RUN[one], 0);
  if (!two) return made(0, 0, TOP5[one]);
  const pairs = TOP2[two], rest = one ^ pairs;
  return SIZE[pairs] === 2 ? made(2, pairs, top(rest)) : made(1, pairs, TOP3[rest]);
}

const bySuit = (suited: number): number => (RUN[suited] ? made(8, RUN[suited], 0) : made(5, 0, TOP5[suited]));

/** The worth of seven cards, given as the ranks held in each suit. More is better, and equal is a split. */
export function strength(c: number, d: number, h: number, s: number): number {
  // Seven cards with a flush among them have no room for a full house or better.
  if (SIZE[c] > 4) return bySuit(c);
  if (SIZE[d] > 4) return bySuit(d);
  if (SIZE[h] > 4) return bySuit(h);
  if (SIZE[s] > 4) return bySuit(s);
  const cd = c & d, hs = h & s, either = c | d, or = h | s;
  return byRank(either | or, cd | hs | (either & or), (cd & or) | (hs & either), cd & hs);
}

/** The ranks that some cards hold in each suit. */
export function suitsOf(cards: readonly Card[]): [number, number, number, number] {
  const sets: [number, number, number, number] = [0, 0, 0, 0];
  for (const card of cards) sets[suitOf(card)] |= 1 << rankOf(card);
  return sets;
}

// ---------------------------------------------------------------- with cards on the board

function fromBoard(hole: readonly [readonly Card[], readonly Card[]], board: readonly Card[]): Odds {
  const a = suitsOf([...hole[0], ...board]), b = suitsOf([...hole[1], ...board]);
  const gone = suitsOf([...hole[0], ...hole[1], ...board]);
  const left: [number, number][] = [];
  for (let suit = 0; suit < 4; suit++) for (let rank = 0; rank < 13; rank++) if (!(gone[suit] & (1 << rank))) left.push([suit, 1 << rank]);
  const result: Odds = { wins: [0, 0], ties: 0, all: 0 };
  const deal = (from: number, missing: number): void => {
    if (!missing) {
      const x = strength(a[0], a[1], a[2], a[3]), y = strength(b[0], b[1], b[2], b[3]);
      if (x > y) result.wins[0]++; else if (y > x) result.wins[1]++; else result.ties++;
      result.all++;
      return;
    }
    for (let i = from; i <= left.length - missing; i++) {
      const [suit, bit] = left[i];
      a[suit] ^= bit; b[suit] ^= bit;
      deal(i + 1, missing - 1);
      a[suit] ^= bit; b[suit] ^= bit;
    }
  };
  deal(0, 5 - board.length);
  return result;
}

// ---------------------------------------------------------------- before the flop

/**
 * There are 1,712,304 boards, too many to go through while somebody is watching. Suits only matter for a flush, so
 * this first counts the boards by their ranks alone, a few thousand kinds, and then puts right those that hold
 * enough of one suit.
 */
function beforeFlop(hole: readonly [readonly Card[], readonly Card[]]): Odds {
  const all = [...hole[0], ...hole[1]], a = holding(hole[0]), b = holding(hole[1]);
  const result: Odds = { wins: [0, 0], ties: 0, all: 0 };
  const count = (x: number, y: number, ways: number) => {
    if (x > y) result.wins[0] += ways; else if (y > x) result.wins[1] += ways; else result.ties += ways;
  };
  const left = new Uint8Array(13).fill(4);
  for (const card of all) left[rankOf(card)]--;
  eachBoard(left, 5, (ranks, ways) => {
    count(worth(withRanks(a, ranks), 0), worth(withRanks(b, ranks), 0), ways);
    result.all += ways;
  });

  const own = suitsOf(hole[0]), other = suitsOf(hole[1]);
  for (let suit = 0; suit < 4; suit++) {
    const mine = own[suit], theirs = other[suit];
    const free: number[] = [];
    for (let rank = 0; rank < 13; rank++) if (!((mine | theirs) & (1 << rank))) free.push(rank);
    // The cards of the other three suits that are still in the deck.
    const others = Uint8Array.from(left, (n, rank) => n - (free.includes(rank) ? 1 : 0));
    for (let n = Math.max(3, 5 - Math.max(SIZE[mine], SIZE[theirs])); n <= 5; n++) {
      const suited = setsOf(free, n);
      eachBoard(others, 5 - n, (plain, ways) => {
        const c = withRanks(a, plain), d = withRanks(b, plain);
        for (const set of suited) {
          const x = worth(c, set), y = worth(d, set);
          count(x, y, -ways);
          count(SIZE[mine | set] > 4 ? bySuit(mine | set) : x, SIZE[theirs | set] > 4 ? bySuit(theirs | set) : y, ways);
        }
      });
    }
  }
  return result;
}

/** The ranks that some cards hold at least once, twice, three and four times. */
type Sets = readonly [one: number, two: number, three: number, four: number];
const holding = (cards: readonly Card[]): Sets => withRanks([0, 0, 0, 0], cards.map(rankOf));

function withRanks([first, second, third, fourth]: Sets, ranks: readonly number[]): Sets {
  let one = first, two = second, three = third, four = fourth;
  for (const rank of ranks) {
    const bit = 1 << rank;
    four |= three & bit; three |= two & bit; two |= one & bit; one |= bit;
  }
  return [one, two, three, four];
}

/** What cards are worth together with one more of each rank in a set. */
const worth = ([one, two, three, four]: Sets, set: number): number => byRank(one | set, two | (one & set), three | (two & set), four | (three & set));

const CHOOSE = [[1], [1, 1], [1, 2, 1], [1, 3, 3, 1], [1, 4, 6, 4, 1]];
/** Every combination of ranks for so many cards, and in how many ways the deck can deal it. */
function eachBoard(left: Uint8Array, cards: number, visit: (ranks: readonly number[], ways: number) => void): void {
  const ranks: number[] = [];
  const add = (rank: number, missing: number, ways: number): void => {
    if (!missing) { visit(ranks, ways); return; }
    if (rank === 13) return;
    for (let n = 0; n <= Math.min(missing, left[rank]); n++) {
      add(rank + 1, missing - n, ways * CHOOSE[left[rank]][n]);
      ranks.push(rank);
    }
    ranks.length -= Math.min(missing, left[rank]) + 1;
  };
  add(0, cards, 1);
}

/** Every way to take so many cards of one suit. */
function setsOf(free: readonly number[], cards: number): number[] {
  const sets: number[] = [];
  const add = (from: number, missing: number, set: number): void => {
    if (!missing) { sets.push(set); return; }
    for (let i = from; i <= free.length - missing; i++) add(i + 1, missing - 1, set | (1 << free[i]));
  };
  add(0, cards, 0);
  return sets;
}
