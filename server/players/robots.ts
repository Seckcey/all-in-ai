import { RANKS, type Card } from '../../shared/cards.ts';
import type { PastAction } from '../../shared/prompt.ts';
import { GESTURES, type Gesture, type MenuItem, type PlayerId } from '../../shared/protocol.ts';
import { SeededRandom } from '../poker/rng.ts';
import { baselineDecision, estimateEquity, type Turn } from './baseline.ts';

/**
 * The robots of the Ladder. Like a model, a robot is told its own side of the table and nothing else, and picks from
 * the same menu. Everything it leaves to chance comes from the seed, so in the same spot it does the same thing
 * whoever it plays. If one of them starts to play differently, COURSE in shared/ladder.ts has to go up.
 */
export type Chance = Pick<SeededRandom, 'float' | 'below' | 'pick'>;
/** What a robot does, and what it went by. */
interface Choice { item: MenuItem; note: string }

const find = ({ menu }: Turn, start: string) => menu.find((m) => m.id.startsWith(start));
/** The bets and raises short of all-in, from small to large. */
const sizes = ({ menu }: Turn) => menu.filter((m) => /^(bet|raise)_/.test(m.id));
const stay = (s: Turn): MenuItem => find(s, 'check') ?? find(s, 'call')!;
const leave = (s: Turn): MenuItem => find(s, 'check') ?? find(s, 'fold')!;
const strike = (s: Turn): MenuItem => sizes(s).at(-1) ?? find(s, 'all_in') ?? stay(s);
const nudge = (s: Turn): MenuItem => sizes(s)[0] ?? find(s, 'all_in') ?? stay(s);
const attacked = (p: PastAction) => p.who === 'opponent' && /^(bet|raised)/.test(p.text);
const wins = (equity: number) => `estimated equity ${equity.toFixed(3)}`;

/** Draws the kind of move first and its size after that. It only goes all-in when there is no smaller raise. */
export function dice(s: Turn, rng: Chance): Choice {
  const raises = s.menu.filter((m) => /^(bet|raise|all_in)_/.test(m.id)), others = s.menu.filter((m) => !raises.includes(m)), smaller = sizes(s);
  const kind = rng.below(others.length + (raises.length ? 1 : 0));
  return { item: others[kind] ?? rng.pick(smaller.length ? smaller : raises), note: 'drawn by lot' };
}

export const yesMan = (s: Turn): Choice => ({ item: stay(s), note: 'never folds, never raises' });

/** Bets at nearly everything as long as nobody else has, and then hates to let go. */
export function bluffer(s: Turn, rng: Chance): Choice {
  const equity = estimateEquity(s, rng), note = wins(equity);
  if (!s.history.some(attacked) && rng.float() < 0.95) return { item: rng.pick(sizes(s)) ?? stay(s), note: 'bets with anything' };
  if (s.toCall === 0) return { item: equity > 0.6 ? strike(s) : stay(s), note };
  return { item: equity > 0.85 ? strike(s) : equity > 0.33 ? stay(s) : leave(s), note };
}

/** Gives up nearly every hand. When it does bet, it means it. */
export function rock(s: Turn, rng: Chance): Choice {
  const equity = estimateEquity(s, rng), note = wins(equity);
  if (s.street === 'preflop') return { item: equity > 0.64 ? strike(s) : leave(s), note };
  return { item: equity > 0.86 ? strike(s) : equity > 0.76 && s.toCall < s.pot * 0.6 ? stay(s) : leave(s), note };
}

/**
 * How often two cards beat two random ones before the flop, in thousandths, from 80,000 tries each. Rows and columns
 * go from ace to two: pairs on the diagonal, cards of one suit above it, and of two suits below.
 */
const STRENGTHS = [
  [852, 670, 664, 656, 649, 629, 619, 609, 597, 602, 589, 583, 573],
  [653, 824, 633, 628, 617, 599, 585, 574, 566, 559, 547, 540, 532],
  [645, 617, 800, 603, 597, 577, 560, 542, 536, 529, 519, 510, 503],
  [633, 608, 581, 774, 574, 557, 540, 523, 503, 500, 490, 479, 472],
  [630, 598, 574, 554, 751, 539, 522, 507, 489, 475, 468, 460, 449],
  [606, 579, 554, 531, 515, 721, 507, 489, 473, 456, 440, 434, 424],
  [597, 563, 535, 514, 498, 480, 690, 479, 462, 444, 427, 413, 405],
  [590, 550, 518, 497, 480, 464, 448, 662, 453, 439, 422, 403, 382],
  [579, 540, 508, 477, 458, 444, 429, 423, 634, 431, 415, 395, 374],
  [578, 533, 503, 471, 445, 424, 414, 403, 399, 607, 413, 396, 378],
  [570, 521, 491, 460, 432, 406, 395, 388, 377, 379, 568, 385, 369],
  [558, 514, 481, 451, 425, 400, 376, 366, 361, 365, 351, 539, 357],
  [551, 504, 469, 446, 415, 391, 368, 347, 342, 345, 334, 322, 507],
];
function strength([a, b]: readonly Card[]): number {
  const [high, low] = [a, b].map((c) => 12 - RANKS.indexOf(c[0])).sort((x, y) => x - y);
  return (a[1] === b[1] ? STRENGTHS[high][low] : STRENGTHS[low][high]) / 1000;
}

/** Whether two cards have something to do with the board: a pair, a card that matches, or four of one suit. */
function connects([a, b]: readonly Card[], board: readonly Card[]): boolean {
  return a[0] === b[0] || board.some((c) => c[0] === a[0] || c[0] === b[0])
    || [...'cdhs'].some((suit) => [a, b, ...board].filter((c) => c[1] === suit).length >= 4);
}

/**
 * Takes every raise of its rival for a sign of better cards and works out its chances against those instead of
 * against any two. It bets thinner than the baseline bot does, and bluffs with the hands that have no other hope.
 */
export function reader(s: Turn, rng: Chance): Choice {
  const attacks = s.history.filter(attacked), early = attacks.filter((p) => p.street === 'preflop').length, late = attacks.length - early;
  const own = strength(s.hole);
  if (s.street === 'preflop' && !early) return { item: own > (s.onButton ? 0.35 : 0.55) ? strike(s) : leave(s), note: wins(own) };
  if (s.street === 'preflop' && own > 0.6) return { item: strike(s), note: wins(own) };

  const floor = early >= 2 ? 0.52 : early ? 0.45 : 0, stray = late > 1 ? 0.22 : 0.37;
  const likely = (hole: readonly Card[]) => (strength(hole) >= floor || rng.float() < 0.12) && (!late || connects(hole, s.board) || rng.float() < stray);
  const equity = estimateEquity(s, rng, 300, attacks.length ? likely : undefined), note = `${wins(equity)} against the hands that would bet like this`;
  const price = s.toCall / (s.pot + s.toCall), deep = Math.min(1, s.toCall / (50 * s.blinds[1]));
  if (s.street === 'preflop') return { item: equity > price + 0.05 + 0.08 * deep ? stay(s) : leave(s), note };
  const roll = rng.float();
  if (s.toCall === 0) return { item: equity > 0.72 ? strike(s) : equity > 0.57 || (equity < 0.34 && roll < 0.2) ? nudge(s) : stay(s), note: attacks.length ? note : wins(equity) };
  return { item: equity > 0.79 ? strike(s) : equity > price + 0.06 + 0.04 * deep ? stay(s) : leave(s), note };
}

const WAYS: Record<PlayerId, (s: Turn, rng: Chance) => Choice> = {
  'robot/dice': dice, 'robot/yes-man': yesMan, 'robot/bluffer': bluffer, 'robot/rock': rock, 'robot/reader': reader,
};

/** What a player without a language model does. The gesture is drawn at random, so it gives nothing away. */
export function robotDecision(id: PlayerId, s: Turn, seed: string): { item: MenuItem; gesture: Gesture; note: string; equity?: number } {
  if (!WAYS[id]) {
    const { equity, ...move } = baselineDecision(s, seed);
    return { ...move, equity, note: wins(equity) };
  }
  const rng = new SeededRandom(`${id}:${seed}`);
  return { ...WAYS[id](s, rng), gesture: rng.pick(GESTURES) };
}
