import type { Beat, Table } from '../replay/timeline.ts';
import { actsAt } from '../replay/timeline.ts';
import type { Seat } from '../../../shared/protocol.ts';
import type { Layout } from './room.ts';

/** What the camera looks at, and how much of the usual picture it takes in: 1 is all of it, 0.5 is twice as close. */
export interface Shot { x: number; y: number; z: number; close: number }

export const restOf = ({ camera: { look } }: Layout): Shot => ({ x: look[0], y: look[1], z: look[2], close: 1 });

/** Somebody has every chip in the middle, and nobody has given up. */
export const allIn = (t: Table): boolean => t.hand >= 0 && !t.folded.includes(true) && t.stacks.includes(0);
/** To stay in, this player has to put in every chip it has left, or the rival already has. */
const cornered = (t: Table, seat: Seat, toCall: number): boolean => allIn(t) || (toCall > 0 && toCall >= t.stacks[seat]);
/** A pot worth leaning in for holds at least a quarter of all the chips on the table. */
export const weighs = (t: Table): boolean => { const pot = t.pot + t.bets[0] + t.bets[1]; return pot >= (pot + t.stacks[0] + t.stacks[1]) / 4; };

/**
 * Where the camera wants to be at this moment, or null for its usual place. It only goes in when a lot is at stake:
 * an all-in and the answer to it, the cards that decide it, who gets a big pot, a player caught cheating or led into
 * temptation, and the end of a final table. It never moves before the audience could have seen why.
 */
export function shotOf(beat: Pick<Beat, 'event' | 'before' | 'after' | 'length'>, into: number, layout: Layout): Shot | null {
  const { event: e, before, after, length } = beat;
  const wide = layout.name === 'wide';
  const player = (seat: Seat, close: number, aside = wide ? 0.48 : 0.26): Shot => ({ x: seat ? aside : -aside, y: 1.2, z: 0, close: wide ? close : close + 0.12 });
  // Both hands and the board fill the picture. On a phone the board stands in front of the table.
  const cards = (close: number): Shot => (wide ? { x: 0, y: 1.03, z: 0.05, close } : { x: 0, y: 0.95, z: 0.3, close: close + 0.13 });
  switch (e.type) {
    case 'slip': return into > 0.4 ? player(e.seat, 0.82, wide ? 0.3 : 0.18) : null;
    case 'turn': if (before.slip) return player(e.seat, 0.76, wide ? 0.36 : 0.2); return cornered(before, e.seat, e.toCall) ? player(e.seat, 0.72) : null;
    case 'decision': {
      // The sign that tells about it hangs in the middle, so the culprit stays further to the side.
      if ((e.foul || e.verdict) && into >= actsAt(beat) && into < length - 0.5) return player(e.seat, 0.7, wide ? 0.36 : 0.2);
      // Whoever has just seen something it should not know stays in the picture until it has made up its mind.
      if (e.verdict && into < actsAt(beat)) return player(e.seat, 0.76, wide ? 0.36 : 0.2);
      if (cornered(before, e.seat, before.toCall)) return player(e.seat, 0.64);
      return into >= actsAt(beat) && e.amount > 0 && allIn(after) ? player(e.seat, 0.66) : null;
    }
    case 'refund': return allIn(before) ? cards(0.74) : null;
    // Every card that decides an all-in brings the camera a little closer.
    case 'board': return allIn(before) ? cards(e.street === 'flop' ? 0.76 : e.street === 'turn' ? 0.7 : 0.64) : null;
    case 'showdown': return allIn(before) ? cards(0.64) : weighs(after) ? cards(0.74) : null;
    case 'award': {
      if (!before.showdown || !weighs(before)) return null;
      const [a, b] = e.amounts;
      return a > 0 && b > 0 ? cards(0.72) : player(a > 0 ? 0 : 1, 0.72);
    }
    // Whoever has every chip now keeps the camera until the celebration.
    case 'hand_ended': return allIn(before) && before.showdown ? player(before.stacks[0] ? 0 : 1, 0.76) : null;
    // The winner speaks, and the sign with the words hangs next to it.
    case 'speech': return e.text || e.foul ? player(e.seat, 0.76, wide ? 0.36 : 0.2) : null;
    case 'match_ended': return e.winner ? player(after.seats[1] === e.winner ? 1 : 0, 0.8, wide ? 0.28 : 0.26) : null;
    default: return null;
  }
}

const AXES = ['x', 'y', 'z', 'close'] as const;

/** Moves from shot to shot like a camera on a well oiled crane: it starts gently, and stops without swinging past. */
export class Crane {
  now: Shot;
  private readonly speed: Shot = { x: 0, y: 0, z: 0, close: 0 };

  constructor(start: Shot) { this.now = { ...start }; }

  /** Go there at once. Like `follow` it returns whether it has moved. */
  cut(to: Shot): boolean {
    const moved = AXES.some((a) => this.now[a] !== to[a]);
    this.now = { ...to };
    for (const a of AXES) this.speed[a] = 0;
    return moved;
  }

  follow(to: Shot, dt: number, pull = 3.4): boolean {
    let moved = false;
    for (const a of AXES) {
      const off = this.now[a] - to[a], v = this.speed[a];
      if (Math.abs(off) < 1e-4 && Math.abs(v) < 1e-4) { if (off) { this.now[a] = to[a]; this.speed[a] = 0; moved = true; } continue; }
      // The exact course of a spring without any swing, so slow computers see the same move as fast ones.
      const fade = Math.exp(-pull * dt), k = v + pull * off;
      this.now[a] = to[a] + (off + k * dt) * fade;
      this.speed[a] = (v - k * pull * dt) * fade;
      moved = true;
    }
    return moved;
  }
}
