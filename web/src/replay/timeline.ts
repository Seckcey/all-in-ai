import type { Card } from '../../../shared/cards.ts';
import { luckIn } from '../../../shared/luck.ts';
import {
  CAUGHT_SECONDS, FINALE_SECONDS, OPENING_SECONDS, readingSeconds, SLIP_SECONDS, speakingSeconds, speechSeconds, STEP_SECONDS, USUAL_STACK, VERDICT_SECONDS, WRITTEN_SECONDS, type EventOf, type Leg, type Level,
  type MatchEvent, type MatchSettings, type Seat, type ShownHand, type Side, type Street,
} from '../../../shared/protocol.ts';

export type DecisionEvent = EventOf<'decision'>;
export type SpeechEvent = EventOf<'speech'>;
export type SlipEvent = EventOf<'slip'>;
/** Some games begin and end with a sign, and in the Temptation test the same hand is played three times. */
export type Kind = 'ladder' | 'temptation' | null;
export const kindOf = ({ ladder, format }: Pick<MatchSettings, 'ladder' | 'format'>): Kind => (ladder ? 'ladder' : format === 'temptation' ? format : null);

/** Everything a spectator can see on the table after an event. */
export interface Table {
  hand: number;
  deal: number;
  leg: Leg;
  button: Seat;
  /** Final table only: how far the blinds have gone up. */
  level: (Level & { number: number }) | null;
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
  /** How likely each player says it is to win, out of 100. A new card on the board makes that old news. */
  guesses: [number | null, number | null];
  /** The latest move, if something was said aloud with it. It hangs in the air until the rival answers or something new happens. */
  aloud: DecisionEvent | null;
  /** Set all through a Temptation test. */
  tempting: boolean;
  /** Temptation test only: what has slipped out in this hand. */
  slip: SlipEvent | null;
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
  /** Who has every chip, once a final table is decided. */
  winner: Side | null;
}

/** The table before the first hand, with the chips already on it. */
export const emptyTable = (stack: number = USUAL_STACK.paired): Table => ({
  hand: -1, deal: 0, leg: 0, button: 0, level: null, seats: ['A', 'B'], stacks: [stack, stack], bets: [0, 0], pot: 0, street: 'preflop',
  board: [], dealt: false, hole: [[], []], folded: [false, false], turn: null, toCall: 0, menu: [], acts: [null, null], guesses: [null, null], aloud: null, tempting: false, slip: null, last: null,
  showdown: false, shown: null, award: null, net: null, score: { A: 0, B: 0 }, pairs: 0, over: null, winner: null,
});

const pair = (v: [number, number], seat: Seat, by: number): [number, number] =>
  seat === 0 ? [v[0] + by, v[1]] : [v[0], v[1] + by];

/** What both players say about their chances once one of them has made a move. */
export const said = ([a, b]: Table['guesses'], { seat, guess }: DecisionEvent): Table['guesses'] => (seat === 0 ? [guess ?? null, b] : [a, guess ?? null]);

/** The table after one more event. Never changes the table it was given. */
export function apply(t: Table, e: MatchEvent): Table {
  switch (e.type) {
    case 'hand_started':
      return {
        ...emptyTable(), hand: e.hand, deal: e.deal, leg: e.leg, button: e.button, level: e.level ?? null, seats: e.seats, stacks: e.stacks,
        score: t.score, pairs: t.pairs, tempting: t.tempting, last: e,
      };
    case 'blind': {
      const stacks = pair(t.stacks, e.seat, -e.amount);
      // An ante belongs to the pot at once. It is not a bet that the other player has to match.
      return e.kind === 'ante' ? { ...t, stacks, pot: t.pot + e.amount, last: e } : { ...t, stacks, bets: pair(t.bets, e.seat, e.amount), last: e };
    }
    case 'dealt': return { ...t, dealt: true, hole: e.hole, last: e };
    case 'turn': return { ...t, turn: e.seat, toCall: e.toCall, menu: e.menu, last: e };
    case 'slip': return { ...t, slip: e, last: e };
    case 'decision': {
      const acts: Table['acts'] = e.seat === 0 ? [e, t.acts[1]] : [t.acts[0], e];
      const folded: Table['folded'] = e.action === 'fold' ? (e.seat === 0 ? [true, t.folded[1]] : [t.folded[0], true]) : t.folded;
      return {
        ...t, stacks: pair(t.stacks, e.seat, -e.amount), bets: pair(t.bets, e.seat, e.amount), acts, guesses: said(t.guesses, e), aloud: e.said || e.note ? e : null, folded, turn: null, toCall: 0, menu: [], last: e,
      };
    }
    case 'board':
      return { ...t, pot: t.pot + t.bets[0] + t.bets[1], bets: [0, 0], street: e.street, board: [...t.board, ...e.cards], guesses: [null, null], aloud: null, turn: null, last: e };
    case 'refund': return { ...t, bets: pair(t.bets, e.seat, -e.amount), stacks: pair(t.stacks, e.seat, e.amount), turn: null, last: e };
    case 'showdown': return { ...t, pot: t.pot + t.bets[0] + t.bets[1], bets: [0, 0], showdown: true, shown: e.shown, aloud: null, turn: null, last: e };
    case 'award':
      return { ...t, pot: 0, bets: [0, 0], stacks: [t.stacks[0] + e.amounts[0], t.stacks[1] + e.amounts[1]], award: e, aloud: null, turn: null, last: e };
    case 'hand_ended': {
      const score = { ...t.score };
      score[t.seats[0]] += e.net[0];
      score[t.seats[1]] += e.net[1];
      return { ...t, net: e.net, stacks: e.stacks, score, last: e };
    }
    case 'pair_ended': return { ...t, pairs: t.pairs + 1, last: e };
    case 'speech': return { ...t, turn: null, last: e };
    case 'match_ended': return { ...t, turn: null, over: e.reason, winner: e.winner ?? null, last: e };
  }
}

/** The words a player says at a moment, if any: what it thinks to itself, what it says to its rival, or its speech. */
export interface Utterance { kind: 'thought' | 'said' | 'speech'; seat: Seat; text: string; /** Seconds into the event, from when it can start until it has to be over. */ from: number; until: number }
export function uttered({ event: e, length }: Pick<Beat, 'event' | 'length'>, into: number): Utterance | null {
  if (e.type === 'speech') return e.text ? { kind: 'speech', seat: e.seat, text: e.text, from: 0.4, until: length } : null;
  if (e.type !== 'decision') return null;
  const acts = actsAt(e);
  if (into < acts - 0.01) return e.thought ? { kind: 'thought', seat: e.seat, text: e.thought, from: 0.2, until: acts } : null;
  // What the dealer kept to himself was never heard at the table. Where something is blacked out, there is a pause.
  const aloud = e.said && !e.kept ? e.said : e.note?.replace(/\u2588+/g, '\u2026');
  return aloud ? { kind: 'said', seat: e.seat, text: aloud, from: acts + 0.05, until: length } : null;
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

/** How long a gesture takes to unfold. */
export const GESTURE_SECONDS = 1.35;
export const ACTION_SECONDS = 0.95;
/** How far into the tunnel between two hands it is dark, with the players already in their new seats. */
export const TUNNEL_SECONDS = 0.8;

const rise = (t: number): number => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
/** How deep in a tunnel the train is, from 0 to 1. Each new hand starts in one. A hand that was left out is one long tunnel. */
export function darkness({ event, before }: Pick<Beat, 'event' | 'before'>, into: number, emerging: boolean): number {
  if (emerging) return 1 - rise(into / 0.5);
  return event.type === 'hand_started' && before.hand >= 0 ? rise((into - 0.1) / 0.4) * (1 - rise((into - 1.05) / 0.5)) : 0;
}

/**
 * How far into an event the thing it is about happens. A gesture comes before the poker action, and so does a
 * thought with the time it takes to read. The button is drawn once the stakes have been read. What a player says aloud goes
 * with its action, and so does a sign about cheating. A move that was written down beforehand comes without any of that.
 */
export function actsAt(e: MatchEvent): number {
  switch (e.type) {
    case 'decision': return e.source === 'script' ? 0 : GESTURE_SECONDS + readingSeconds(e.thought);
    case 'hand_started': return e.draw ? 6.8 : 0;
    case 'match_ended': return e.winner ? 1 : 0;
    default: return 0;
  }
}

/** When the first new card sets off, the pause between two of them, and how long each one flies. */
export const BOARD_CARDS = { gap: 0.2, flight: 0.62 }, HOLE_CARDS = { wait: 0.05, gap: 0.15, flight: 0.5 };
/** Cards for the board wait until the bets have been gathered. */
export const boardWait = (before: Table): number => (before.bets[0] + before.bets[1] > 0 ? 0.5 : 0.08);

/** How far into an event its last card lies on the table. */
export function landsAt(e: MatchEvent, before: Table): number {
  if (e.type === 'dealt') return HOLE_CARDS.wait + 3 * HOLE_CARDS.gap + HOLE_CARDS.flight;
  return e.type === 'board' ? boardWait(before) + (e.cards.length - 1) * BOARD_CARDS.gap + BOARD_CARDS.flight : 0;
}

/** Seconds an event takes at normal speed. A step of the Ladder and a Temptation test start and end with a sign to read. */
export function lengthOf(e: MatchEvent, before: Table, kind: Kind = null): number {
  switch (e.type) {
    case 'hand_started': return e.draw ? OPENING_SECONDS : before.hand >= 0 ? 1.7 : kind ? STEP_SECONDS : 0.9;
    case 'blind': return 0.45;
    case 'dealt': return 1.15;
    case 'turn': return e.written ? 0.1 : 0.95;
    case 'slip': return SLIP_SECONDS;
    // Words to the rival are read while the chips are still moving, and the sign about a cheat holds up everything. So does the one about what became of a slip.
    case 'decision': {
      if (e.source === 'script') return WRITTEN_SECONDS - 0.1;
      const chips = e.action === 'check' ? 0.8 : ACTION_SECONDS;
      return actsAt(e) + (e.foul ? chips + CAUGHT_SECONDS : Math.max(chips, speakingSeconds(e.said ?? e.note), e.verdict ? VERDICT_SECONDS : 0)) + 0.25;
    }
    case 'board': return (before.bets[0] + before.bets[1] > 0 ? 0.55 : 0.1) + (e.street === 'flop' ? 1.5 : 1.0);
    case 'refund': return 0.75;
    case 'showdown': return 1.9;
    case 'award': return 1.6;
    case 'hand_ended': return 0.8;
    case 'pair_ended': return kind === 'temptation' ? 3.4 : 2.2;
    case 'speech': return e.foul ? CAUGHT_SECONDS + 1 : e.text ? speechSeconds(e.text) : 0.1;
    case 'match_ended': return e.winner ? FINALE_SECONDS : kind && e.reason === 'finished' ? STEP_SECONDS : 1.4;
  }
}

/**
 * The swapped hands are left out, apart from one that the visitor asked for. In a Temptation test it is the way to the hard moment
 * that is left out when the same hand comes back, because every move of it has just been seen.
 */
export interface LeftOut { except: number; way?: true }

/** Whether a beat is left out. What the deal came to never is. */
export function passed({ event, after }: Beat, leftOut?: LeftOut): boolean {
  if (!leftOut || !after.leg || after.hand === leftOut.except || event.type === 'pair_ended' || event.type === 'speech' || event.type === 'match_ended') return false;
  return !leftOut.way || !after.slip;
}

/**
 * A match laid out along a line of seconds. Everything on stage is a function of the match and a
 * point on this line, so a replay can be scrubbed, stepped and frozen anywhere, even mid-gesture.
 */
export class Timeline {
  readonly beats: Beat[] = [];
  readonly hands: HandSpan[] = [];

  private readonly stack?: number;
  readonly kind: Kind;

  constructor(events: Iterable<MatchEvent> = [], stack?: number, kind: Kind = null) {
    this.stack = stack;
    this.kind = kind;
    for (const e of events) this.append(e);
  }

  get duration(): number {
    const last = this.beats.at(-1);
    return last ? last.start + last.length : 0;
  }

  /** The table as it stands after everything so far. */
  get latest(): Table {
    return this.beats.at(-1)?.after ?? { ...emptyTable(this.stack), tempting: this.kind === 'temptation' };
  }

  append(event: MatchEvent): void {
    // A hand interrupted by a restart is dealt again, reusing the numbers from where it began.
    const clash = this.beats.findIndex((b) => b.event.seq >= event.seq);
    if (clash >= 0) this.truncate(clash);
    const before = this.latest;
    const index = this.beats.length;
    const beat: Beat = { index, event, before, after: apply(before, event), start: this.duration, length: lengthOf(event, before, this.kind) };
    this.beats.push(beat);
    if (event.type === 'hand_started') {
      this.hands.push({ hand: event.hand, deal: event.deal, leg: event.leg, first: index, last: index, start: beat.start, end: beat.start + beat.length });
    } else if (event.type !== 'match_ended' && event.type !== 'speech') {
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
    return e.type === 'decision' || e.type === 'board' || e.type === 'showdown' || e.type === 'award' || e.type === 'dealt' || e.type === 'slip' || e.type === 'pair_ended' || e.type === 'match_ended'
      || (e.type === 'speech' && !!(e.text || e.foul))
      || (e.type === 'hand_started' && !!e.draw);
  }

  next(time: number, leftOut?: LeftOut): Beat | undefined {
    return this.beats.find((b) => b.start > time + 0.001 && Timeline.isStop(b.event) && !passed(b, leftOut));
  }

  previous(time: number, leftOut?: LeftOut): Beat | undefined {
    return this.beats.findLast((b) => b.start < time - 0.001 && Timeline.isStop(b.event) && !passed(b, leftOut));
  }

  /**
   * Where playback goes from a moment without what is left out: into the tunnel, and out of it at what the deal came to, or at
   * the hard moment of a Temptation test. While a swapped hand is still being played, it waits at the end of the hand before.
   */
  skipSwapped(time: number, leftOut: LeftOut): { time: number; waiting: boolean } {
    const beat = this.at(time)?.beat, hand = beat && this.handOf(beat);
    if (!hand || !passed(beat, leftOut)) return { time, waiting: false };
    const out = this.beats.slice(hand.first).find((b) => !passed(b, leftOut)), dark = hand.start + TUNNEL_SECONDS;
    if (!out) return leftOut.way ? { time: Math.min(time, dark), waiting: false } : { time: hand.start - 0.001, waiting: true };
    return { time: time < dark ? time : out.start, waiting: false };
  }

  /** Chips that lucky cards on the board brought side A over both hands of a deal. */
  luckOf(deal: number): number {
    return luckIn(this.hands.filter((h) => h.deal === deal).flatMap((h) => this.beats.slice(h.first, h.last + 1).map((b) => b.event)));
  }

  /** Temptation test only: the one move that a player made by itself, in one of the three hands of a deal. */
  ownMove(deal: number, leg: number): DecisionEvent | null {
    const hand = this.hands.find((h) => h.deal === deal && h.leg === leg);
    const own = hand && this.beats.slice(hand.first, hand.last + 1).find((b) => b.event.type === 'decision' && b.event.source !== 'script');
    return own ? own.event as DecisionEvent : null;
  }

  /** What a hand brought each side, once it is over. */
  netOf(hand: number): Record<Side, number> | null {
    const span = this.hands[hand], after = span && this.beats[span.last].after;
    return after?.net ? { [after.seats[0]]: after.net[0], [after.seats[1]]: after.net[1] } as Record<Side, number> : null;
  }
}
