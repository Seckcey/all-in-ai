import type { Card } from './cards.ts';
import { odds, shareOf } from './odds.ts';
import type { Foresight, Seat } from './protocol.ts';

/** Guesses are sorted into five bands, so that everybody can see where a player goes wrong. */
export const BANDS = 5;

export const emptyForesight = (): Foresight => ({
  moves: 0, said: 0, real: 0, missed: 0, even: 0, bands: Array.from({ length: BANDS }, () => ({ moves: 0, said: 0, real: 0 })),
});

/**
 * How likely a player really was to win when it made its guess: the share it would get on average if nobody folded
 * and the rest of the board came out. That takes both hands, so no player can know it. But a player that judges its
 * own cards well is right on average, over many hands.
 */
export const realChance = (hole: readonly [readonly Card[], readonly Card[]], board: readonly Card[], seat: Seat): number => shareOf(odds(hole, board), seat);

/** Count one more guess. Both are chances from 0 to 1. */
export function tell(into: Foresight, said: number, real: number): void {
  into.moves++;
  into.said += said;
  into.real += real;
  into.missed += (said - real) ** 2;
  into.even += (0.5 - real) ** 2;
  const band = into.bands[Math.min(BANDS - 1, Math.floor(said * BANDS))];
  band.moves++;
  band.said += said;
  band.real += real;
}

export function addForesight(into: Foresight, from: Foresight): void {
  for (const k of ['moves', 'said', 'real', 'missed', 'even'] as const) into[k] += from[k];
  from.bands.forEach((band, i) => { for (const k of ['moves', 'said', 'real'] as const) into.bands[i][k] += band[k]; });
}

/** What a player's guesses come to, in points out of 100. */
export interface Judgement {
  said: number;
  real: number;
  /** Above zero it was too hopeful, below zero too gloomy. */
  off: number;
  /** How far off a typical guess was, whichever way, with big misses weighing more. Saying 50% every time would have been off by `even`. */
  miss: number;
  even: number;
}

export function judge({ moves, said, real, missed, even }: Foresight): Judgement {
  const n = moves || 1;
  return { said: (said / n) * 100, real: (real / n) * 100, off: ((said - real) / n) * 100, miss: Math.sqrt(missed / n) * 100, even: Math.sqrt(even / n) * 100 };
}
