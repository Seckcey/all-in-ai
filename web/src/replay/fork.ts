import type { Card } from '../../../shared/cards.ts';
import type { Leg, MatchEvent, Seat, ShownHand, Street } from '../../../shared/protocol.ts';
import { Timeline, type DecisionEvent } from './timeline.ts';

/** Something that happened in a hand: a move of the climber or of the robot, or new cards on the board. */
export type Step =
  | { type: 'move'; own: boolean; event: DecisionEvent; /** What lay in the middle before it, and what it took to stay in. */ pot: number; toCall: number }
  | { type: 'cards'; street: Street; cards: Card[] };

/** One hand of a climb, seen from the climber's side. */
export interface Played {
  leg: Leg;
  /** The number of its first event, for a link into the match. */
  from: number;
  own: Card[];
  robot: Card[];
  steps: Step[];
  /** Chips that the climber won. */
  net: number;
  /** What both turned out to have, the climber first, if it came to that. */
  shown: [ShownHand, ShownHand] | null;
}

/** Both hands of one deal of a climb, as far as they are over. */
export function handsOf(events: readonly MatchEvent[], stack: number, deal: number): Played[] {
  const line = new Timeline(events, stack, 'ladder');
  return line.hands.filter((h) => h.deal === deal).flatMap((h): Played[] => {
    const beats = line.beats.slice(h.first, h.last + 1), end = beats.at(-1)!.after;
    if (!end.net) return [];
    const me = end.seats.indexOf('A') as Seat, other: Seat = me ? 0 : 1;
    const steps = beats.flatMap(({ event: e, before }): Step[] =>
      e.type === 'decision' ? [{ type: 'move', own: e.seat === me, event: e, pot: before.pot + before.bets[0] + before.bets[1], toCall: before.toCall }]
        : e.type === 'board' ? [{ type: 'cards', street: e.street, cards: e.cards }] : []);
    return [{ leg: h.leg, from: beats[0].event.seq, own: end.hole[me], robot: end.hole[other], steps, net: end.net[me], shown: end.shown && [end.shown[me], end.shown[other]] }];
  });
}

const alike = (x: Step, y: Step): boolean =>
  x.type === 'move' ? y.type === 'move' && x.own === y.own && x.event.action === y.event.action && x.event.to === y.event.to : y.type === 'cards' && x.street === y.street;

/** How many steps two climbers took together before they parted. As many as there are if they never did. */
export function together(a: Played, b: Played): number {
  const at = a.steps.findIndex((step, i) => !b.steps[i] || !alike(step, b.steps[i]));
  return at < 0 ? a.steps.length : at;
}
/** Whether both did the same from beginning to end. */
export const sameHand = (a: Played, b: Played): boolean => a.steps.length === b.steps.length && together(a, b) === a.steps.length;
