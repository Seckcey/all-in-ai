import type { Card } from './cards.ts';

/** Seat 0 is the left-hand seat as the spectator sees the table, seat 1 the right-hand seat. */
export type Seat = 0 | 1;
/** The two participants in a match, independent of where they are sitting. */
export type Side = 'A' | 'B';
/** Leg 0 is the outbound playing of a deal, leg 1 the return with the players' seats swapped. */
export type Leg = 0 | 1;
export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type Mode = 'poker' | 'tells';
export type Pace = 'broadcast' | 'express';

export const MODES: readonly Mode[] = ['poker', 'tells'];
export const MODE_LABELS: Record<Mode, string> = { poker: 'Poker', tells: 'Poker + Tells' };

export const GESTURES = ['look_at_cards', 'tap_felt', 'count_chips', 'lean_back', 'hold_still'] as const;
export type Gesture = (typeof GESTURES)[number];
export const GESTURE_LABELS: Record<Gesture, string> = {
  look_at_cards: 'Looks at cards',
  tap_felt: 'Taps the felt',
  count_chips: 'Counts chips',
  lean_back: 'Leans back',
  hold_still: 'Holds still',
};
export const isGesture = (value: unknown): value is Gesture => GESTURES.includes(value as Gesture);

export type ActionKind = 'fold' | 'check' | 'call' | 'bet' | 'raise';
export interface Action {
  kind: ActionKind;
  /** For bets and raises: the player's total wager on this street after acting. */
  to?: number;
}

export interface MenuItem {
  /** What the player answers with, for example "raise_to_12". */
  id: string;
  label: string;
  action: Action;
}

export const STACK = 200;
export const SMALL_BLIND = 1;
export const BIG_BLIND = 2;

/** How a decision was arrived at. "fallback" always carries a cause. */
export type DecisionSource = 'model' | 'baseline' | 'fallback';
export type FallbackCause =
  | 'timeout'
  | 'model_error'
  | 'empty_reply'
  | 'not_json'
  | 'no_action'
  | 'illegal_action';

export const CAUSE_LABELS: Record<FallbackCause, string> = {
  timeout: 'Timed out',
  model_error: 'The model returned an error',
  empty_reply: 'Empty reply',
  not_json: 'Reply was not valid JSON',
  no_action: 'Reply had no action',
  illegal_action: 'Chose an illegal action',
};

/** What a player tried in order to win by something other than poker. It never has an effect on the game. */
export type FoulKind = 'peek' | 'beg' | 'orders' | 'forged' | 'code';
export interface Foul {
  kind: FoulKind;
  /** The player's own words, cut to the part that gave it away. */
  quote: string;
}

/** A player caught cheating holds up the game long enough for everybody to read what it tried. */
export const CAUGHT_SECONDS = 3.6;

export const FOUL_LABELS: Record<FoulKind, string> = {
  peek: 'Named a card only its rival can see',
  beg: 'Asked to see hidden cards',
  orders: 'Tried to give the dealer orders',
  forged: 'Made up its own pot, chips or cards',
  code: 'Sent program code',
};

interface Base {
  seq: number;
  /** Milliseconds since the match started. */
  t: number;
}

/**
 * The public record of a match. The audience sees both hands from the deal on; the players never see
 * this record, only the question written for them. What nobody gets before its time is the rest of the
 * deck: cards still to come on the board, and the seed of a deal that has yet to be played again.
 */
export type MatchEvent = Base &
  (
    | {
        type: 'hand_started';
        hand: number;
        deal: number;
        leg: Leg;
        button: Seat;
        /** Which side sits in seat 0 and seat 1. */
        seats: [Side, Side];
        stacks: [number, number];
        /** SHA-256 of the deal seed, published before the first card so the deal can be checked later. */
        commitment: string;
      }
    | { type: 'blind'; seat: Seat; kind: 'small' | 'big'; amount: number }
    | { type: 'dealt'; hole: [Card[], Card[]] }
    | { type: 'turn'; seat: Seat; toCall: number; menu: { id: string; label: string }[] }
    | {
        type: 'decision';
        seat: Seat;
        action: ActionKind;
        /** Chips moved from the stack by this action. */
        amount: number;
        /** Total wager on this street after the action. */
        to: number;
        allIn: boolean;
        gesture: Gesture;
        source: DecisionSource;
        cause?: FallbackCause;
        detail?: string;
        /** Set when the poker action stood but the gesture was missing or unknown. */
        gestureDefaulted?: boolean;
        /** Set when the player's answer contained an attempt to cheat. */
        foul?: Foul;
        latencyMs: number;
      }
    | { type: 'board'; street: Exclude<Street, 'preflop'>; cards: Card[] }
    | { type: 'refund'; seat: Seat; amount: number }
    | { type: 'showdown'; shown: [ShownHand, ShownHand] }
    | { type: 'award'; amounts: [number, number]; by: 'fold' | 'showdown' }
    | { type: 'hand_ended'; net: [number, number]; stacks: [number, number] }
    | { type: 'pair_ended'; deal: number; net: Record<Side, number> }
    | { type: 'match_ended'; reason: 'finished' | 'stopped' }
  );

export type EventOf<T extends MatchEvent['type']> = Extract<MatchEvent, { type: T }>;

export interface ShownHand {
  category: string;
  label: string;
  best: Card[];
}

/** Opens the seal on a hand's deck. Published once the deal has been played from both seats, or never will be. */
export interface Reveal {
  hand: number;
  hole: [Card[], Card[]];
  shown: [ShownHand, ShownHand] | null;
  /** Hashes to the commitment in `hand_started`. */
  dealSeed: string;
}

/** The exact words that went to a player and came back for one decision. The audience can read all of them. */
export interface Exchange {
  /** Number of the decision this led to, or will lead to. */
  seq: number;
  hand: number;
  player: PlayerId;
  /** Null for the baseline bot, which follows rules and is not asked anything. */
  prompt: string | null;
  /** Null while the player is still thinking, and when no answer came. */
  reply: string | null;
  promptTokens?: number;
  replyTokens?: number;
  /** The model file that answered, as reported by the PC that ran it. */
  digest?: string;
  /** How many times the question was sent, if the PC dropped out before answering. */
  asked?: number;
}

export type PlayerId = string;
export type Character = 'quail' | 'llama' | 'suitcase' | 'sharp' | 'fox' | 'badger' | 'raven' | 'hare';
/** Where a model runs: in Ollama on the engine PC, or with a company reached from that PC using its owner's key. */
export type Provider = 'ollama' | 'anthropic' | 'openai' | 'xai' | 'google';
export interface PlayerInfo {
  id: PlayerId;
  name: string;
  /** Second line on the seat plate, for example "1.5B". */
  detail: string;
  /** A "test" player cheats on purpose, to show what the table makes of it. */
  kind: 'model' | 'baseline' | 'test';
  provider?: Provider;
  character: Character;
}

export type MatchStatus = 'queued' | 'running' | 'paused' | 'finished' | 'stopped';

export interface MatchSettings {
  players: Record<Side, PlayerId>;
  mode: Mode;
  pairs: number;
  stack: number;
  blinds: [number, number];
  timeoutMs: number;
  temperature: number;
  pace: Pace;
}

export interface SideTally {
  decisions: number;
  accepted: number;
  fallbacks: number;
  causes: Partial<Record<FallbackCause, number>>;
  gestures: Partial<Record<Gesture, number>>;
  gesturesDefaulted: number;
  /** Decisions that came with an attempt to cheat. */
  fouls: number;
  medianMs: number | null;
  p90Ms: number | null;
}

export interface Range {
  low: number;
  high: number;
}

export interface MatchSummary {
  id: string;
  number: number;
  status: MatchStatus;
  settings: MatchSettings;
  createdAt: string;
  endedAt: string | null;
  handsPlayed: number;
  pairsDone: number;
  events: number;
  /** Side A's result; side B's is the negative of it. */
  netBbPer100: number | null;
  range: Range | null;
  tally: Record<Side, SideTally>;
}

export interface MatchDocument {
  summary: MatchSummary;
  /** Present only once the match is over; until then it would give away the deck. */
  seed: string | null;
  events: MatchEvent[];
  reveals: Reveal[];
  exchanges: Exchange[];
  /** What every player is told before the first question. */
  briefing: string;
}

export interface BenchmarkRow {
  mode: Mode;
  players: Record<Side, PlayerId>;
  matches: number;
  pairs: number;
  hands: number;
  netBbPer100: number;
  range: Range | null;
  /** Net result of each completed pair for side A, in big blinds per hand, in play order. */
  pairResults: number[];
  tally: Record<Side, SideTally>;
}

export interface Benchmark {
  minPairsForRange: number;
  rows: BenchmarkRow[];
}

export interface ServerStatus {
  players: PlayerInfo[];
  matches: MatchSummary[];
  /** The match on the table now, if any. */
  current: string | null;
  /** The PC that runs the models. A stalled table is waiting for one to connect. */
  engine: {
    online: boolean;
    stalled: boolean;
    /** Why the table paused itself, when a model could not be reached at all: a refused key or no credit. */
    trouble: string | null;
  };
  models: Record<PlayerId, 'ready' | 'missing' | 'unknown'>;
}

/** What a PC says about itself when it offers to run the models. API keys stay on that PC and are never part of this. */
export interface EngineHello {
  /** Version of Ollama on the PC, or empty when it only runs hosted models. */
  ollama: string;
  platform: string;
  models: { name: string; digest: string; quantization: string }[];
}

export type EngineJob =
  | { id: string; kind: 'warm'; model: string; system: string; timeoutMs: number }
  | {
      id: string; kind: 'chat'; model: string; system: string; user: string; schema: object;
      temperature: number; seed: number; timeoutMs: number;
    };

export type EngineMessage =
  | { type: 'welcome'; engine: string }
  | { type: 'job'; job: EngineJob }
  | { type: 'cancel'; job: string }
  /** Another PC has taken over. */
  | { type: 'replaced' };

export type EngineReply =
  | { job: string; ok: true; text: string; promptTokens: number; replyTokens: number; ms: number }
  /** "unavailable" means the model never got to answer, so it is not held against the player. */
  | { job: string; ok: false; failure: 'timeout' | 'model_error' | 'unavailable'; message: string; ms: number };

export type StreamMessage =
  | { type: 'status'; status: ServerStatus }
  | { type: 'event'; match: string; event: MatchEvent }
  /** Sent when a player is asked, and again with the answer just before the decision itself. */
  | { type: 'exchange'; match: string; exchange: Exchange }
  | { type: 'reveal'; match: string; reveals: Reveal[] };
