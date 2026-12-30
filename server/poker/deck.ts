import { fullDeck, type Card } from '../../shared/cards.ts';
import type { Seat } from '../../shared/protocol.ts';
import { SeededRandom } from './rng.ts';

export interface Deal {
  /** Two cards for seat 0 and two for seat 1. */
  hole: [Card[], Card[]];
  flop: Card[];
  turn: Card;
  river: Card;
}

export const shuffledDeck = (dealSeed: string): Card[] => new SeededRandom(`deck:${dealSeed}`).shuffle(fullDeck());

/**
 * Lay out a deck the way a dealer would: one card at a time starting with the seat opposite the
 * button, then a burn before each street. Cards belong to seats, not players, so swapping the
 * players between legs hands each of them the other's cards and position.
 */
export function layOut(deck: Card[], button: Seat): Deal {
  const first: Seat = button === 0 ? 1 : 0;
  const hole: [Card[], Card[]] = [[], []];
  hole[first].push(deck[0], deck[2]);
  hole[button].push(deck[1], deck[3]);
  return { hole, flop: [deck[5], deck[6], deck[7]], turn: deck[9], river: deck[11] };
}

/** One card each from a deck of its own, face up. The higher one starts on the button. */
export function drawForButton(seed: string): [Card, Card] {
  const [left, right] = shuffledDeck(seed);
  return [left, right];
}
