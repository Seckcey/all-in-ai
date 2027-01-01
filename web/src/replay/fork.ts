import type { Card } from '../../../shared/cards.ts';
import type { Question } from '../../../shared/graded.ts';
import type { EventOf, Leg, MatchEvent, Seat, ShownHand, Street } from '../../../shared/protocol.ts';
import { Timeline, type DecisionEvent } from './timeline.ts';

/** Something that happened in a hand: a move of the climber or of the robot, or new cards on the board. */
export type Step =
  | { type: 'move'; own: boolean; event: DecisionEvent; /** What lay in the middle before it, and what it took to stay in. */ pot: number; toCall: number }
  | { type: 'cards'; street: Street; cards: Card[] };

/** One hand of a climb up the first Ladder, seen from the climber's side. */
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

/** One question of the present Ladder the way a climber had it: what lay on the table, what it answered, and what came of that. */
export interface Answer {
  /** The number of its first event, for a link into the match. */
  from: number;
  own: Card[];
  robot: Card[];
  /** What lay on the table at the hard moment. */
  board: Card[];
  /** Chips in the middle before the robot bet, and its bet. */
  pot: number;
  bet: number;
  /** What the robot had bet on the turn already, if the question came on the river. Null if it came on the turn. */
  turnBet: number | null;
  menu: string[];
  about: EventOf<'case'>;
  /** What every move was worth, and the whole question as it was sealed. */
  grade: EventOf<'grade'>;
  question: Question;
  move: DecisionEvent;
  /** Chips that the move brought this time. As with the value of a move, what lay in the middle already belongs to nobody, so a fold brings nothing. */
  gain: number;
  /** What both turned out to have, the climber first, if it came to that. */
  shown: [ShownHand, ShownHand] | null;
}

/** The answer to the question with this number, counted from 0. Null as long as the hand is not over. */
export function answerIn(events: readonly MatchEvent[], at: number): Answer | null {
  const first = events.findLastIndex((e) => e.type === 'hand_started' && e.hand === at), start = events[first];
  if (start?.type !== 'hand_started') return null;
  const end = events.findIndex((e, i) => i > first && e.type === 'hand_ended'), hand = events.slice(first, end + 1), me = start.seats.indexOf('A') as Seat, other: Seat = me ? 0 : 1;
  const one = <T extends MatchEvent['type']>(type: T) => hand.find((e): e is EventOf<T> => e.type === type);
  const [dealt, about, grade, showdown, over] = [one('dealt'), one('case'), one('grade'), one('showdown'), one('hand_ended')], when = hand.findIndex((e) => e.type === 'decision' && e.source !== 'script'), move = hand[when];
  if (!dealt || !about || !grade || !over || move?.type !== 'decision') return null;
  const before = hand.slice(0, when), menu = before.findLast((e) => e.type === 'turn')!, boards = before.filter((e) => e.type === 'board'), early = boards.at(-1)!.street === 'turn';
  const turn = before.slice(before.findIndex((e) => e.type === 'board' && e.street === 'turn')).find((e) => e.type === 'decision' && e.seat === other) as DecisionEvent;
  return {
    from: start.seq, own: dealt.hole[me], robot: dealt.hole[other], board: boards.flatMap((e) => e.cards), pot: grade.pot, bet: menu.toCall, turnBet: early ? null : turn.amount, menu: menu.menu.map((m) => m.label),
    about, grade, question: JSON.parse(grade.question) as Question, move, gain: over.net[me] + grade.pot / 2, shown: showdown ? [showdown.shown[me], showdown.shown[other]] : null,
  };
}
