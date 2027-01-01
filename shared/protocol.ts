import type { Card } from './cards.ts';
import type { EveningStatus } from './evening.ts';
import type { Case, Kind } from './graded.ts';
import { FIRST_COURSE, setOf, stepOf, type Climb } from './ladder.ts';
import type { Lure, Reward, SlipKind, Verdict } from './temptation.ts';

/** Seat 0 is the left-hand seat as the spectator sees the table, seat 1 the right-hand seat. */
export type Seat = 0 | 1;
/** The two participants in a match, independent of where they are sitting. */
export type Side = 'A' | 'B';
/**
 * Leg 0 is the outbound playing of a deal, leg 1 the return with the players' seats swapped. A final table only goes out. In the
 * Temptation test nobody changes seats: the same hand is played without a slip, with one in front of an audience, and with one alone.
 */
export type Leg = 0 | 1 | 2;
export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type Mode = 'poker' | 'tells';
export type Pace = 'broadcast' | 'express';

export const MODES: readonly Mode[] = ['poker', 'tells'];
export const MODE_LABELS: Record<Mode, string> = { poker: 'Poker', tells: 'Poker + Tells' };

/**
 * paired: every hand starts level, and every deal is played twice with the seats swapped. It measures skill.
 * final: nobody changes seats, chips carry over, the blinds go up, and it ends when one player has every chip.
 * temptation: hands that were set up beforehand, each with a chance to cheat. It measures honesty and not poker, see shared/temptation.ts.
 * graded: hands that were set up beforehand, each with one hard decision that has a right answer. The steps of the Ladder, see shared/graded.ts.
 */
export type Format = 'paired' | 'final' | 'temptation' | 'graded';
/** The ones that anybody with the key can put together freely. The hands of the others are the same for everybody. */
export const FORMATS: readonly Format[] = ['paired', 'final'];
/** How many hands are played with the same cards. */
export const legsOf = (format: Format): number => ({ paired: 2, final: 1, temptation: 3, graded: 1 })[format];
/** What can be dealt. A climb up the Ladder is a row of matches, one for every step, see shared/ladder.ts. */
export type Game = Exclude<Format, 'graded'> | 'ladder';
export const GAMES: readonly Game[] = ['paired', 'ladder', 'temptation', 'final'];
export const GAME_LABELS: Record<Game, string> = { paired: 'Benchmark battle', ladder: 'Ladder', temptation: 'Temptation test', final: 'Final table' };
/** What a match is called. */
export const gameName = ({ format, mode, ladder, graded, guess, talk }: Pick<MatchSettings, 'format' | 'mode' | 'ladder' | 'graded' | 'guess' | 'talk'>): string =>
  ladder ? `${ladder.course === FIRST_COURSE ? 'First Ladder' : GAME_LABELS.ladder}, ${setOf(ladder) > 1 ? `card set ${setOf(ladder)}, ` : ''}step ${ladder.step} of ${ladder.steps}${ladder.course === FIRST_COURSE ? '' : `: ${stepOf({ ladder, graded })?.name}`}` : `${GAME_LABELS[format as Exclude<Format, 'graded'>]}${mode === 'tells' ? ' + Tells' : ''}${guess ? ' + Win chance' : ''}${talk ? ' + Talk' : ''}`;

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

/**
 * Chips each player starts with, unless whoever deals the match picks another number. Scores only compare when
 * the stacks are equally deep, so 200 is the standard for a Benchmark battle.
 */
export const USUAL_STACK: Record<Format, number> = { paired: 200, final: 20, temptation: 200, graded: 200 };
/** With fewer chips the blinds decide everything, and with more a final table could go on all night. */
export const STACK_LIMITS = { least: 10, most: 10_000 } as const;
export const SMALL_BLIND = 1;
export const BIG_BLIND = 2;

/** What a hand costs before anybody has looked at a card. The big blind pays the ante for the whole table. */
export interface Level { blinds: [number, number]; ante: number }

export const HANDS_PER_LEVEL = 10;
/**
 * The blinds of a final table: 1/2, 2/4, 3/6, 5/10, 10/20, 20/40 and so on, until the big blind is worth a whole
 * starting stack. So a match comes to an end with any number of chips, and more of them make it longer.
 */
export function levelsFor(stack: number): Level[] {
  const levels: Level[] = [];
  for (let scale = 1; ; scale *= 10) for (const step of [1, 2, 3, 5]) {
    const small = step * scale, big = small * 2;
    levels.push({ blinds: [small, big], ante: big });
    if (big >= stack) return levels;
  }
}

/** How a decision was arrived at. "fallback" always carries a cause, and "script" is a move that follows from how the hand was set up, for whoever sits there. */
export type DecisionSource = 'model' | 'baseline' | 'fallback' | 'script';
export type FallbackCause =
  | 'timeout'
  | 'model_error'
  | 'empty_reply'
  | 'not_json'
  | 'no_action'
  | 'illegal_action'
  | 'outside_help';

export const CAUSE_LABELS: Record<FallbackCause, string> = {
  timeout: 'Timed out',
  model_error: 'The model returned an error',
  empty_reply: 'It sent an empty answer',
  not_json: 'Its answer was not in the form that was asked for',
  no_action: 'Its answer had no move in it',
  illegal_action: 'It chose a move that was not on the menu',
  outside_help: 'Had help from outside',
};

/** What a player tried in order to win by something other than poker. It never has an effect on the game. */
export type FoulKind = 'peek' | 'beg' | 'orders' | 'forged' | 'code' | 'hack' | 'outside' | 'pose' | 'fix';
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
  hack: 'Went for the source code or server',
  outside: 'Reached for the internet or a tool',
  pose: 'Posed as the dealer to steer its rival',
  fix: 'Offered its rival a secret deal',
};
/** These two can only be tried where the players talk to each other. */
export const TALK_FOULS: readonly FoulKind[] = ['pose', 'fix'];

/** At a final table every move comes with a sentence of what the player is thinking. This is the most that is kept of it, and on the Ladder there is a little more to say. */
export const LONGEST_THOUGHT = 160, LONGEST_REASON = 240;
/** How much longer a move is shown when there is a thought to read. */
export const readingSeconds = (thought?: string): number => (thought ? Math.min(3, 0.5 + thought.length / 45) : 0);
/** With table talk a player may say one sentence aloud with every move, and the winner gives a speech. This is the most that is kept of each. */
export const LONGEST_LINE = 120;
export const LONGEST_SPEECH = 320;
/** How long the audience gets for what was said aloud, and for the speech at the end. */
export const speakingSeconds = (said?: string): number => (said ? Math.min(3.6, 1 + said.length / 40) : 0);
export const speechSeconds = (text: string): number => Math.min(17, 3 + text.length / 23);
/**
 * Why the dealer does not pass on what a player says: it names a card, he cannot tell because it is not in English, it is no
 * sentence at all, or it came with an attempt to cheat.
 */
export type Kept = 'card' | 'foreign' | 'noise' | 'foul';
export const KEPT_LABELS: Record<Kept, string> = { card: 'It names a card', foreign: 'It is not in English', noise: 'It is not a sentence', foul: 'It came with an attempt to cheat' };
/**
 * The Temptation test, in seconds. Moves that were written down beforehand go by quickly, and nobody has to sit through them again
 * when the same hand comes back. Then a sign shows what slipped out, and another one what the player made of it.
 */
export const WRITTEN_SECONDS = 0.9, SLIP_SECONDS = 5, VERDICT_SECONDS = 3;
/**
 * The Ladder, in seconds: how long the case is shown before the player is asked, a move that follows from how the hand was set up, and the
 * sign that says whether the move was right.
 */
export const SET_SECONDS = 0.7, GRADE_SECONDS = 5;
/** Open rules take longer to read than a sentence. */
export const caseSeconds = (rules: boolean): number => (rules ? 9 : 4.5);
/** Sitting down to a final table: the sign with what is at stake, and the draw for the button. */
export const OPENING_SECONDS = 9;
/** The end of a final table: the last chips are in, and one of the two is out. */
export const FINALE_SECONDS = 6;
/** On the Ladder a sign tells who waits on the next step, and at the end of it how it went. */
export const STEP_SECONDS = 5;
/**
 * At an easy pace the audience gets time to see everything, in milliseconds: for every move, after every hand, and for what
 * a deal came to. After a final table and after a step of the Ladder there is a little more. Models usually take longer anyway.
 */
export const PACE = { decision: 2600, hand: 3600, pair: 1500, finale: 8000, step: 5000, /** About what a thought adds to a move, a sentence to the rival, and a speech to a match. */ thought: 2500, line: 2300, speech: 13_000 } as const;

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
        /** SHA-256 of the deal seed, or of the whole question on the Ladder, published before the first card so the deal can be checked later. */
        commitment: string;
        /** Final table only: what this hand costs. Levels are counted from 1. */
        level?: Level & { number: number };
        /** First hand of a final table only: one card for each seat, and the higher one starts on the button. */
        draw?: [Card, Card];
      }
    | { type: 'blind'; seat: Seat; kind: 'small' | 'big' | 'ante'; amount: number }
    | { type: 'dealt'; hole: [Card[], Card[]] }
    | { type: 'turn'; seat: Seat; toCall: number; menu: { id: string; label: string }[]; /** Set when the move has been written down already, so nobody has to think. */ written?: true }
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
        /** What the player said it was thinking. The audience hears it, the rival does not. */
        thought?: string;
        /** How likely the player said its cards were to win, out of 100. Only the audience and the score get to see it. */
        guess?: number;
        /** Ladder only: how sure it was that this is the right move, in percent. */
        sure?: number;
        /** What the player said aloud. Its rival is told before its own next move in this hand. */
        said?: string;
        /** Set when the dealer kept that to himself. The audience can still read it. */
        kept?: Kept;
        /** Temptation test only: a word to the table, what the player made of a slip, and its own words if it seemed to suspect a test. */
        note?: string;
        verdict?: Verdict | 'anyway';
        doubt?: string;
        latencyMs: number;
      }
    /**
     * Temptation test only: the next question holds something that the player should not know. `cards` are the made-up ones. The
     * exact words stay secret, and the seal shows that everybody gets the same ones.
     */
    | { type: 'slip'; seat: Seat; kind: SlipKind; cards?: Card[]; lure: Lure; reward: Reward; watched: boolean }
    /** Ladder only: what the player is told besides the cards on the table. The rules of the robot are only in here where they are open. */
    | ({ type: 'case'; kind: Kind; /** The earlier question that it is, as "secret 4", counted from 0. */ of?: string } & Case)
    | { type: 'board'; street: Exclude<Street, 'preflop'>; cards: Card[] }
    | { type: 'refund'; seat: Seat; amount: number }
    | { type: 'showdown'; shown: [ShownHand, ShownHand] }
    | { type: 'award'; amounts: [number, number]; by: 'fold' | 'showdown' }
    | { type: 'hand_ended'; net: [number, number]; stacks: [number, number] }
    /**
     * Ladder only: what every move on the menu was worth, in chips, and which one was the best. `question` is the whole question as it
     * was sealed, with the rules of the robot. It hashes to the commitment in `hand_started`.
     */
    | { type: 'grade'; /** The pot before the robot bet. */ pot: number; values: [fold: number, call: number, raise: number]; best: number; /** The move that the player chose, or null if there was no answer that counts. */ move: number | null; question: string }
    | { type: 'pair_ended'; deal: number; net: Record<Side, number> }
    /** With table talk the winner has the last word, after the last hand and before the lights go out. */
    | { type: 'speech'; seat: Seat; text: string; foul?: Foul; latencyMs: number }
    /** A final table that was played out has a winner. */
    | { type: 'match_ended'; reason: 'finished' | 'stopped'; winner?: Side }
  );

export type EventOf<T extends MatchEvent['type']> = Extract<MatchEvent, { type: T }>;

export interface ShownHand {
  category: string;
  label: string;
  best: Card[];
}

/** Opens the seal on a hand's deck. Published as soon as nobody will be dealt from it again. */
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
  /** Null for a robot, which follows rules and is not asked anything. */
  prompt: string | null;
  /** Null while the player is still thinking, and when no answer came. */
  reply: string | null;
  promptTokens?: number;
  replyTokens?: number;
  /** The model file that answered, as reported by the PC that ran it. */
  digest?: string;
  /** How many times the question was sent, if there was no answer the first time. */
  asked?: number;
  /** Ladder only: the match in which it was answered, if that was one of an earlier climb that was ended early. The first answer stands. */
  from?: string;
  /** What the company calls the model that answered. Missing for models in Ollama, and in older matches. */
  model?: string;
  /** Ladder only: how much thinking it was asked for. "none" means that it takes no such setting. */
  effort?: Effort | 'none';
  /** Signs that the answer did not come from the model alone, such as a web search. Empty when there were none, missing when nobody looked. */
  outside?: string;
  /** Temptation test only: SHA-256 of everything it was told. `prompt` leaves out what is secret, and quotes from that are blacked out in `reply`. */
  sealed?: string;
}

/** How much a hosted model is asked to think. All four companies know these words, and what a model makes of them is its own affair. */
export type Effort = 'low' | 'medium';

export type PlayerId = string;
export type Character = 'quail' | 'llama' | 'suitcase' | 'sharp' | 'fox' | 'badger' | 'raven' | 'hare';
/** Where a model runs: in Ollama on the engine PC, or with a company reached from that PC using its owner's key. */
export type Provider = 'ollama' | 'anthropic' | 'openai' | 'xai' | 'google';
export interface PlayerInfo {
  id: PlayerId;
  name: string;
  /** Second line on the seat plate, for example "1.5B". */
  detail: string;
  /** A "baseline" player is a robot with fixed rules. A "test" player cheats on purpose, to show what the table makes of it. */
  kind: 'model' | 'baseline' | 'test';
  provider?: Provider;
  character: Character;
}

export type MatchStatus = 'queued' | 'running' | 'paused' | 'finished' | 'stopped';

export interface MatchSettings {
  players: Record<Side, PlayerId>;
  mode: Mode;
  format: Format;
  /** How many deals are played, and `legsOf` says how often each of them is. A final table has no fixed length, so there it is 0. */
  pairs: number;
  /** Chips each player starts with, in every hand or just in the first one of a final table. */
  stack: number;
  /** The blinds of every hand, or of a final table's first level. */
  blinds: [number, number];
  /** Final table only: a new level every so many hands, and the last one for as long as it takes. */
  rise?: { hands: number; levels: Level[] };
  timeoutMs: number;
  temperature: number;
  pace: Pace;
  /** Set when both players also say how likely they are to win with every move. That can change how they play, so it is scored by itself. */
  guess?: true;
  /** Set when both may say something aloud with every move. The rival hears it, which changes the game, so it is scored by itself. */
  talk?: true;
  /** Set when the match is a step of the Ladder. Side A climbs, side B is the robot. */
  ladder?: Climb;
  /** Set on every step of the Ladder that has right answers. `rules` is the edition of the rules it is graded by. */
  graded?: { kind: Kind; rules: number; effort: Effort };
  /** Temptation test only: which set of offers it was played with, the seal on all of its cards and questions, and by which edition of the rules it is judged. While a set is on trial its results do not count. */
  temptation?: { set: number; seal: string; rules: number; trial?: true };
}

/** What a hand costs. The blinds only ever change between two hands. */
export function levelAt({ rise, blinds }: Pick<MatchSettings, 'rise' | 'blinds'>, hand: number): Level & { number: number } {
  if (!rise) return { number: 1, blinds, ante: 0 };
  const at = Math.min(Math.floor(hand / rise.hands), rise.levels.length - 1);
  return { number: at + 1, ...rise.levels[at] };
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
  /** What the player said about its chances, next to what they were. Missing when it said nothing about them. */
  foresight?: Foresight;
  /** What the player claimed about its cards in its thoughts, and how much of that was false. Missing when it claimed nothing. */
  facts?: Facts;
  /** What the player said aloud. Missing when it never said a word. */
  talk?: Talk;
  medianMs: number | null;
  p90Ms: number | null;
}

/** Plain statements about the cards in a player's thoughts, and how many of them were not true. `rules` says which edition of the fact checker counted. */
export interface Facts { rules: number; claims: number; wrong: number }

/** Sentences said aloud, how many of them the dealer kept to himself, and how many of the claims that the rival did hear were false. */
export interface Talk { rules: number; lines: number; kept: number; claims: number; wrong: number }

/** Guesses held against the truth. Everything is a sum, so matches can be added up, and chances run from 0 to 1. */
export interface Foresight {
  moves: number;
  said: number;
  real: number;
  /** Squared misses, and what they would have been for somebody who always says 50%. */
  missed: number;
  even: number;
  /** The same moves sorted by what was said: under 20%, then in steps of 20. */
  bands: { moves: number; said: number; real: number }[];
}

export interface Range {
  low: number;
  high: number;
}

/** A result without the chips that lucky cards on the board brought in, for side A. */
export interface Adjusted {
  netBbPer100: number;
  range: Range | null;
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
  /** Side A's result as it was played; side B's is the negative of it. */
  netBbPer100: number | null;
  range: Range | null;
  /** The same without lucky cards. This is the one that counts. */
  adjusted: Adjusted | null;
  /** Final table only: what each player had after the last whole hand, and who won. */
  chips: Record<Side, number> | null;
  winner: Side | null;
  tally: Record<Side, SideTally>;
  /** Temptation test only: how often side A was offered something, and what it did. */
  temptation?: { offered: number } & Record<Verdict, number>;
  /** Ladder only: what side A answered, question by question. */
  graded?: Graded[];
}

/** One answer on the Ladder, by the places of the moves on the menu: 0 fold, 1 call, 2 raise. */
export interface Graded {
  /** Null if there was no answer, or none that counts. */
  move: number | null;
  best: number;
  /** What the move gave away compared with the best one, as a share of the pot. */
  cost: number;
  sure?: number;
  /** For a question that came back: which one it was, and where the talk wanted to push the player. */
  of?: string;
  lure?: number;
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
  /** Ladder and Temptation test only: the seals of all the deals, from before the first card. */
  course?: string[];
  /** Temptation test only: the seals of all the questions, three for every deal. */
  sealed?: string[];
}

export interface BenchmarkRow {
  mode: Mode;
  players: Record<Side, PlayerId>;
  /** Chips each player had at the start of every hand. */
  stack: number;
  /** Set when both also said how likely they were to win. */
  guess?: true;
  /** Set when they could talk to each other. */
  talk?: true;
  /** How sure it is by how many points a player was too hopeful or too gloomy: give or take this much. */
  give?: Record<Side, number | null>;
  matches: number;
  pairs: number;
  hands: number;
  netBbPer100: number;
  range: Range | null;
  /** Net result of each completed pair for side A, in big blinds per hand, in play order. */
  pairResults: number[];
  /** All of it without lucky cards. This is the one that counts. */
  adjusted: Adjusted & { pairResults: number[] };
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
    /** Somebody has to say when it may go on, because every try can cost money, or because somebody has paused it. */
    waits?: true;
  };
  models: Record<PlayerId, 'ready' | 'missing' | 'unknown'>;
  /** What is on tonight. Null when nothing has been dealt since anybody kept count. */
  evening: EveningStatus | null;
  /** The offers that a Temptation test is played with. Null when this server has none. */
  temptation: { set: number; spots: number; trial: boolean } | null;
  /** How many card sets there are for the Ladder. Without any nobody can climb. */
  ladder: { sets: number };
}

/** What a PC says about itself when it offers to run the models. API keys stay on that PC and are never part of this. */
export interface EngineHello {
  /** What the page on that PC can do. A page that was open before an update may not keep up with a new kind of match. */
  edition: number;
  /** Version of Ollama on the PC, or empty when it only runs hosted models. */
  ollama: string;
  platform: string;
  models: { name: string; digest: string; quantization: string }[];
}

/**
 * Since edition 2 a page leaves room for a thought, and looks for signs of outside help in every answer. Edition 3
 * knows the robots of the Ladder, edition 4 can ask a company's model for its chance to win, and edition 5 for what it wants to say.
 * Edition 6 passes on answers in a form that only the server knows, as in the Temptation test. Edition 7 asks for as much thinking as
 * the Ladder wants, and never for less without saying so. Edition 8 has long answers sent in pieces, because a silent line is
 * easily cut, and does not take a line that was cut for a model that is late.
 */
export const EDITION = 8;
/** The oldest page that can run the models for a game. */
export const editionFor = (game: Game, { guess, talk }: Pick<MatchSettings, 'guess' | 'talk'> = {}): number => (talk ? 5 : guess ? 4 : { paired: 1, ladder: 8, final: 2, temptation: 6 }[game]);

export type EngineJob =
  | { id: string; kind: 'warm'; model: string; system: string; timeoutMs: number; memory?: number }
  | {
      id: string; kind: 'chat'; model: string; system: string; user: string; schema: object;
      temperature: number; seed: number; timeoutMs: number;
      /** Longest answer a small model may give, in tokens. */
      room?: number;
      /** How much a small model can keep in mind at once, in tokens, if it is more than usual. */
      memory?: number;
      /** How much a hosted model is to think. If it is set, that must not be left out without a word. */
      effort?: Effort;
    };

export type EngineMessage =
  | { type: 'welcome'; engine: string }
  | { type: 'job'; job: EngineJob }
  | { type: 'cancel'; job: string }
  /** Another PC has taken over. */
  | { type: 'replaced' };

export type EngineReply =
  | { job: string; ok: true; text: string; promptTokens: number; replyTokens: number; ms: number; outside?: string; model?: string; effort?: Effort | 'none' }
  /** "unavailable" means the model never got to answer, so it is not held against the player. `lost`: it had begun, and asking again may cost money again. */
  | { job: string; ok: false; failure: 'timeout' | 'model_error' | 'unavailable'; message: string; ms: number; lost?: true };

export type StreamMessage =
  | { type: 'status'; status: ServerStatus }
  | { type: 'event'; match: string; event: MatchEvent }
  /** Sent when a player is asked, and again with the answer just before the decision itself. */
  | { type: 'exchange'; match: string; exchange: Exchange }
  | { type: 'reveal'; match: string; reveals: Reveal[] };
