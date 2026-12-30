import { fullDeck, type Card } from '../../shared/cards.ts';
import { bestScore } from '../../shared/evaluate.ts';
import type { Situation } from '../../shared/prompt.ts';
import { GESTURES, type Gesture, type MenuItem } from '../../shared/protocol.ts';
import { SeededRandom } from '../poker/rng.ts';

/** What a player on this server gets to see: the same as a model, with the menu as moves instead of words. */
export type Turn = Omit<Situation, 'menu'> & { menu: MenuItem[] };

/**
 * The yardstick: fixed rules and no language model. It estimates how often its hand beats a
 * random one, compares that with the price, and picks from the same menu the models get. Its
 * gestures are drawn at random, so they carry no information in Poker + Tells.
 */
export function baselineDecision(s: Turn, seed: string): { item: MenuItem; gesture: Gesture; equity: number } {
  const rng = new SeededRandom(`baseline:${seed}`);
  const equity = estimateEquity(s, rng);
  const find = (prefix: string) => s.menu.filter((m) => m.id.startsWith(prefix));
  const sized = s.menu.filter((m) => /^(bet|raise)_/.test(m.id));
  const shove = find('all_in')[0];
  const roll = rng.float();

  let item: MenuItem | undefined;
  if (s.toCall === 0) {
    if (equity > 0.72) item = sized.at(-1) ?? shove;
    else if (equity > 0.55 || roll < 0.12) item = sized[0];
    item ??= find('check')[0];
  } else {
    const price = s.toCall / (s.pot + s.toCall);
    // A bigger wager usually means a better hand, so ask for more than the raw price against it. How big it is depends on the blinds.
    const margin = 0.04 + 0.16 * Math.min(1, s.toCall / (50 * s.blinds[1]));
    if (equity > 0.86) item = roll < 0.25 ? shove ?? sized.at(-1) : sized.at(-1) ?? shove;
    else if (equity > 0.7) item = sized[0];
    item ??= equity > price + margin ? find('call')[0] : find('fold')[0];
  }
  return { item: item ?? s.menu[0], gesture: rng.pick(GESTURES), equity };
}

/**
 * How often these two cards win against two others, by trying it out. `likely` narrows down what the others can be.
 * If hardly anything passes, it makes do with fewer samples.
 */
export function estimateEquity(
  s: Pick<Turn, 'hole' | 'board'>, rng: Pick<SeededRandom, 'below'>, samples = 300, likely?: (hole: readonly Card[]) => boolean,
): number {
  const known = new Set([...s.hole, ...s.board]);
  const rest = fullDeck().filter((c) => !known.has(c));
  const missing = 5 - s.board.length;
  let won = 0, tried = 0;
  for (let i = 0; tried < samples && i < samples * 10; i++) {
    // A partial shuffle draws just the cards this sample needs.
    for (let k = 0; k < missing + 2; k++) {
      const j = k + rng.below(rest.length - k);
      [rest[k], rest[j]] = [rest[j], rest[k]];
    }
    if (likely && !likely([rest[0], rest[1]])) continue;
    tried++;
    const board = [...s.board, ...rest.slice(2, 2 + missing)];
    const mine = bestScore([...s.hole, ...board]);
    const theirs = bestScore([rest[0], rest[1], ...board]);
    won += mine > theirs ? 1 : mine === theirs ? 0.5 : 0;
  }
  return tried ? won / tried : 0.5;
}
