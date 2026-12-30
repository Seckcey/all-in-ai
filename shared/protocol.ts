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

interface Base {
  seq: number;
  /** Milliseconds since the match started. */
  t: number;
}

/**
 * The public record of a match. Nothing in here depends on a card that has not been turned
 * over on the board: hole cards live in `Reveal` records, which the server only publishes
 * once both legs of a deal are complete.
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
    | { type: 'dealt' }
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
        latencyMs: number;
      }
    | { type: 'board'; street: Exclude<Street, 'preflop'>; cards: Card[] }
    | { type: 'refund'; seat: Seat; amount: number }
    | { type: 'showdown' }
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

/** Published for a hand only once its deal has been played from both seats. */
export interface Reveal {
  hand: number;
  hole: [Card[], Card[]];
  shown: [ShownHand, ShownHand] | null;
  /** Hashes to the commitment in `hand_started`. */
  dealSeed: string;
}

export type PlayerId = string;
export type Character = 'quail' | 'llama' | 'suitcase' | 'fox' | 'badger' | 'raven' | 'hare';
/** Where a model runs: in Ollama on the engine PC, or with a company reached from that PC using its owner's key. */
export type Provider = 'ollama' | 'anthropic' | 'openai' | 'xai' | 'google';
export interface PlayerInfo {
  id: PlayerId;
  name: string;
  /** Second line on the seat plate, for example "1.5B". */
  detail: string;
  kind: 'model' | 'baseline';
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
  | { type: 'reveal'; match: string; reveals: Reveal[] };
