import { ROBOTS } from './ladder.ts';
import type { PlayerId } from './protocol.ts';

/**
 * How much the results of the first Ladder can be trusted, where a model won or lost chips against six robots. The present one has
 * right answers instead, see `marks.ts`.
 */

/** How much one deal typically differs from the next, in big blinds per 100 hands: from 66,000 practice deals between the six robots and six made-up players. */
export const TYPICAL_DEAL = 1200;
/**
 * The practice games say how much deals differ as firmly as this many deals would. How much two players differ who get the same
 * cards depends on how alike they are, so there they say less. It has to be more than nothing: two who nearly always do the same
 * differ on few deals, but then by a lot. In practice games of seven made-up players with the same cards, 94% to 99% of such margins were right.
 */
const TRUST = { alone: 10, sameCards: 2 };
/** How many standard deviations hold 95% of all cases. */
export const SURE = 1.96;

export const isRobot = (id: PlayerId) => ROBOTS.some((r) => r.id === id);
export const mean = (x: readonly number[]): number => x.reduce((a, b) => a + b, 0) / x.length;

/** How much deals differ from one to the next: the variance of a single one, in big blinds per 100 hands. */
function variance(deals: readonly number[], trust: number): number {
  const m = mean(deals), off = deals.reduce((sum, x) => sum + ((x - m) * 100) ** 2, 0);
  return (trust * TYPICAL_DEAL ** 2 + off) / (trust + deals.length - 1);
}
/** For what one player won, and for how much more it won than another one with the same cards. */
export const varianceAlone = (deals: readonly number[]): number => variance(deals, TRUST.alone);
export const varianceApart = (gaps: readonly number[]): number => variance(gaps, TRUST.sameCards);
