import { DEALS_PER_STEP, FIRST_COURSE, ROBOTS } from '../shared/ladder.ts';
import { BIG_BLIND, SMALL_BLIND, USUAL_STACK, type Pace, type PlayerId } from '../shared/protocol.ts';
import type { Dealt } from '../server/match/exam.ts';
import { sealsOf } from '../server/match/store.ts';
import { commitTo, deriveSeed, newSeed } from '../server/poker/rng.ts';

/**
 * A climb up the first Ladder, as the server used to deal it. Nobody can start one any more, but the old ones have to stay readable, so
 * the tests still play some. `seed` stands for the secret one that a server had in its data directory.
 */
export function firstClimb(seed: string, player: PlayerId, set = 1, pace: Pace = 'express', timeoutMs = 1000): Dealt[] {
  const id = newSeed().slice(0, 8);
  return ROBOTS.map((robot, i) => {
    const own = deriveSeed(seed, `course:${FIRST_COURSE}:${robot.id}${set > 1 ? `:set:${set}` : ''}`);
    return {
      seed: own,
      settings: {
        players: { A: player, B: robot.id }, mode: 'poker', format: 'paired', pairs: DEALS_PER_STEP, stack: USUAL_STACK.paired, blinds: [SMALL_BLIND, BIG_BLIND], timeoutMs, temperature: 0.8, pace,
        ladder: { id, step: i + 1, steps: ROBOTS.length, course: FIRST_COURSE, set, cards: commitTo(sealsOf(own, DEALS_PER_STEP).join('')) },
      },
    };
  });
}
