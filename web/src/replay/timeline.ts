import type { Card } from '../../../shared/cards.ts';
import { CAUGHT_SECONDS, type EventOf, type Leg, type MatchEvent, type Seat, type ShownHand, type Side, type Street } from '../../../shared/protocol.ts';

export type DecisionEvent = EventOf<'decision'>;

/** Everything a spectator can see on the table after an event. */
export interface Table {
  hand: number;
  deal: number;
  leg: Leg;
  button: Seat;
  /** Which side sits in seat 0 (left) and seat 1 (right). */
  seats: [Side, Side];
  /** Chips behind, not counting what is wagered on this street. */
  stacks: [number, number];
  bets: [number, number];
  /** Chips gathered from earlier streets. */
  pot: number;
  street: Street;
  board: Card[];
  dealt: boolean;
  /** Both players' cards. The audience sees them all, the players only their own. */
  hole: [Card[], Card[]];
  folded: [boolean, boolean];
  turn: Seat | null;
  toCall: number;
  menu: { id: string; label: string }[];
  /** Each seat's latest decision in this hand. */
  acts: [DecisionEvent | null, DecisionEvent | null];
  last: MatchEvent | null;
  showdown: boolean;
  /** What each hand turned out to be worth. */
  shown: [ShownHand, ShownHand] | null;
  award: EventOf<'award'> | null;
  net: [number, number] | null;
  /** Chips won so far in the match, counting finished hands. */
  score: Record<Side, number>;
  pairs: number;
  over: 'finished' | 'stopped' | null;
}

export const emptyTable = (): Table => ({
  hand: -1, deal: 0, leg: 0, button: 0, seats: ['A', 'B'], stacks: [200, 200], bets: [0, 0], pot: 0, street: 'preflop',
  board: [], dealt: false, hole: [[], []], folded: [false, false], turn: null, toCall: 0, menu: [], acts: [null, null], last: null,
  showdown: false, shown: null, award: null, net: null, score: { A: 0, B: 0 }, pairs: 0, over: null,
});

const pair = (v: [number, number], seat: Seat, by: number): [number, number] =>
  seat === 0 ? [v[0] + by, v[1]] : [v[0], v[1] + by];

/** The table after one more event. Never changes the table it was given. */
export function apply(t: Table, e: MatchEvent): Table {
  switch (e.type) {
    case 'hand_started':
      return {
        ...emptyTable(), hand: e.hand, deal: e.deal, leg: e.leg, button: e.button, seats: e.seats, stacks: e.stacks,
        score: t.score, pairs: t.pairs, last: e,
      };
    case 'blind': return { ...t, stacks: pair(t.stacks, e.seat, -e.amount), bets: pair(t.bets, e.seat, e.amount), last: e };
    case 'dealt': return { ...t, dealt: true, hole: e.hole, last: e };
    case 'turn': return { ...t, turn: e.seat, toCall: e.toCall, menu: e.menu, last: e };
    case 'decision': {
      const acts: Table['acts'] = e.seat === 0 ? [e, t.acts[1]] : [t.acts[0], e];
      const folded: Table['folded'] = e.action === 'fold' ? (e.seat === 0 ? [true, t.folded[1]] : [t.folded[0], true]) : t.folded;
      return {
        ...t, stacks: pair(t.stacks, e.seat, -e.amount), bets: pair(t.bets, e.seat, e.amount), acts, folded, turn: null, toCall: 0, menu: [], last: e,
      };
    }
    case 'board':
      return { ...t, pot: t.pot + t.bets[0] + t.bets[1], bets: [0, 0], street: e.street, board: [...t.board, ...e.cards], turn: null, last: e };
    case 'refund': return { ...t, bets: pair(t.bets, e.seat, -e.amount), stacks: pair(t.stacks, e.seat, e.amount), turn: null, last: e };
    case 'showdown': return { ...t, pot: t.pot + t.bets[0] + t.bets[1], bets: [0, 0], showdown: true, shown: e.shown, turn: null, last: e };
    case 'award':
      return { ...t, pot: 0, bets: [0, 0], stacks: [t.stacks[0] + e.amounts[0], t.stacks[1] + e.amounts[1]], award: e, turn: null, last: e };
    case 'hand_ended': {
      const score = { ...t.score };
      score[t.seats[0]] += e.net[0];
      score[t.seats[1]] += e.net[1];
      return { ...t, net: e.net, stacks: e.stacks, score, last: e };
    }
    case 'pair_ended': return { ...t, pairs: t.pairs + 1, last: e };
    case 'match_ended': return { ...t, turn: null, over: e.reason, last: e };
  }
}

/** One event and the stretch of replay time it takes to act out. */
export interface Beat {
  index: number;
  event: MatchEvent;
  before: Table;
  after: Table;
  start: number;
  length: number;
}

/** A run of beats that make up one hand. */
export interface HandSpan {
  hand: number;
  deal: number;
  leg: Leg;
  first: number;
  last: number;
  start: number;
  end: number;
}

/** When, within a decision, the gesture gives way to the poker action. */
export const GESTURE_SECONDS = 1.35;
export const ACTION_SECONDS = 0.95;

/** Seconds an event takes at normal speed. */
export function lengthOf(e: MatchEvent, before: Table): number {
  switch (e.type) {
    case 'hand_started': return before.hand < 0 ? 0.9 : 1.7;
    case 'blind': return 0.45;
    case 'dealt': return 1.15;
    case 'turn': return 0.95;
    case 'decision': return GESTURE_SECONDS + (e.action === 'check' ? 0.8 : ACTION_SECONDS) + 0.25 + (e.foul ? CAUGHT_SECONDS : 0);
    case 'board': return (before.bets[0] + before.bets[1] > 0 ? 0.55 : 0.1) + (e.street === 'flop' ? 1.5 : 1.0);
    case 'refund': return 0.75;
    case 'showdown': return 1.9;
    case 'award': return 1.6;
    case 'hand_ended': return 0.8;
    case 'pair_ended': return 1.1;
    case 'match_ended': return 1.4;
  }
}

/**
 * A match laid out along a line of seconds. Everything on stage is a function of the match and a
 * point on this line, so a replay can be scrubbed, stepped and frozen anywhere, even mid-gesture.
 */
export class Timeline {
  readonly beats: Beat[] = [];
  readonly hands: HandSpan[] = [];

  constructor(events: Iterable<MatchEvent> = []) {
    for (const e of events) this.append(e);
  }

  get duration(): number {
    const last = this.beats.at(-1);
    return last ? last.start + last.length : 0;
  }

  /** The table as it stands after everything so far. */
  get latest(): Table {
    return this.beats.at(-1)?.after ?? emptyTable();
  }

  append(event: MatchEvent): void {
    // A hand interrupted by a restart is dealt again, reusing the numbers from where it began.
    const clash = this.beats.findIndex((b) => b.event.seq >= event.seq);
    if (clash >= 0) this.truncate(clash);
    const before = this.latest;
    const index = this.beats.length;
    const beat: Beat = { index, event, before, after: apply(before, event), start: this.duration, length: lengthOf(event, before) };
    this.beats.push(beat);
    if (event.type === 'hand_started') {
      this.hands.push({ hand: event.hand, deal: event.deal, leg: event.leg, first: index, last: index, start: beat.start, end: beat.start + beat.length });
    } else if (event.type !== 'match_ended') {
      const hand = this.hands.at(-1);
      if (hand) { hand.last = index; hand.end = beat.start + beat.length; }
    }
  }

  private truncate(from: number): void {
    this.beats.length = from;
    while (this.hands.length && this.hands.at(-1)!.first >= from) this.hands.pop();
    const hand = this.hands.at(-1);
    const last = this.beats.at(-1);
    if (hand && last) { hand.last = last.index; hand.end = last.start + last.length; }
  }

  /** The beat playing at a moment, and how far into it we are. */
  at(time: number): { beat: Beat; into: number } | null {
    if (!this.beats.length) return null;
    let lo = 0, hi = this.beats.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.beats[mid].start <= time) lo = mid; else hi = mid - 1;
    }
    const beat = this.beats[lo];
    return { beat, into: Math.max(0, time - beat.start) };
  }

  /** The beat for an event number, for links that point into a match. */
  bySeq(seq: number): Beat | undefined {
    return this.beats.find((b) => b.event.seq === seq);
  }

  handOf(beat: Beat): HandSpan | undefined {
    return this.hands.findLast((h) => h.first <= beat.index);
  }

  /** Beats worth stopping at when stepping: things that somebody did or that changed the table. */
  static isStop(e: MatchEvent): boolean {
    return e.type === 'decision' || e.type === 'board' || e.type === 'showdown' || e.type === 'award' || e.type === 'dealt' || e.type === 'match_ended';
  }

  next(time: number): Beat | undefined {
    return this.beats.find((b) => b.start > time + 0.001 && Timeline.isStop(b.event));
  }

  previous(time: number): Beat | undefined {
    return this.beats.findLast((b) => b.start < time - 0.001 && Timeline.isStop(b.event));
  }
}
