import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COURSE, DEALS_PER_STEP, ROBOTS } from '../../shared/ladder.ts';
import { BIG_BLIND, SMALL_BLIND, USUAL_STACK, type MatchSettings, type Pace, type PlayerId } from '../../shared/protocol.ts';
import { commitTo, deriveSeed, newSeed } from '../poker/rng.ts';
import { sealsOf } from './store.ts';

/** A match that is ready to be put on the list. */
export interface Dealt { settings: MatchSettings; seed: string }

/**
 * The cards of the Ladder, set after set. They all come from one seed that this server drew by itself and that never leaves its
 * data directory. So every player who climbs with a set is dealt the same cards on a step, and nobody can work them out beforehand.
 */
export class Course {
  private readonly seed: string;

  constructor(dataDir: string) {
    const file = join(dataDir, 'ladder-seed.txt');
    if (!existsSync(file)) writeFileSync(file, `${newSeed()}\n`, { mode: 0o600, flag: 'wx' });
    this.seed = readFileSync(file, 'utf8').trim();
    if (this.seed.length < 32) throw new Error(`${file} does not hold a seed. Every climb so far was dealt from it, so restore it from a backup.`);
  }

  /** A climb as the matches it is made of, one for every robot. The conditions are the same for everybody. */
  climb(player: PlayerId, set: number, pace: Pace, timeoutMs: number): Dealt[] {
    const id = newSeed().slice(0, 8);
    return ROBOTS.map((robot, i) => {
      // The cards belong to the robot, so they stay the same when a stronger one is added above it. The first set is as old as the Ladder and has no number.
      const seed = deriveSeed(this.seed, `course:${COURSE}:${robot.id}${set > 1 ? `:set:${set}` : ''}`);
      return {
        seed,
        settings: {
          players: { A: player, B: robot.id }, mode: 'poker', format: 'paired', pairs: DEALS_PER_STEP, stack: USUAL_STACK.paired, blinds: [SMALL_BLIND, BIG_BLIND],
          timeoutMs, temperature: 0.8, pace,
          ladder: { id, step: i + 1, steps: ROBOTS.length, course: COURSE, set, cards: commitTo(sealsOf(seed, DEALS_PER_STEP).join('')) },
        },
      };
    });
  }
}
