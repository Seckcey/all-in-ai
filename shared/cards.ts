/** A card is a two-character string: rank then suit, for example "As" or "Td". */
export type Card = string;

export const RANKS = '23456789TJQKA';
export const SUITS = 'cdhs';

export const SUIT_NAMES: Record<string, string> = { c: 'clubs', d: 'diamonds', h: 'hearts', s: 'spades' };
export const SUIT_GLYPHS: Record<string, string> = { c: '♣', d: '♦', h: '♥', s: '♠' };
export const RANK_NAMES: Record<string, string> = {
  '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven', '8': 'eight',
  '9': 'nine', T: 'ten', J: 'jack', Q: 'queen', K: 'king', A: 'ace',
};
export const RANK_PLURALS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(RANK_NAMES).map(([k, v]) => [k, `${v}s`])),
  '6': 'sixes',
};

/** 2 → 0 … A → 12 */
export const rankOf = (card: Card): number => RANKS.indexOf(card[0]);
export const suitOf = (card: Card): number => SUITS.indexOf(card[1]);
export const rankLabel = (card: Card): string => (card[0] === 'T' ? '10' : card[0]);
export const isRed = (card: Card): boolean => card[1] === 'd' || card[1] === 'h';
export const cardName = (card: Card): string => `${RANK_NAMES[card[0]]} of ${SUIT_NAMES[card[1]]}`;

/** Drawing for the button: the higher card starts. Between two of a kind the suit decides, clubs lowest and spades highest. */
export const higher = (a: Card, b: Card): 0 | 1 => ((rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b)) > 0 ? 0 : 1);

export function isCard(value: unknown): value is Card {
  return typeof value === 'string' && value.length === 2 && RANKS.includes(value[0]) && SUITS.includes(value[1]);
}

export function fullDeck(): Card[] {
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s);
  return deck;
}
