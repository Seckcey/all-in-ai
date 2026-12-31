import type { MatchStatus, MatchSummary, PlayerId, PlayerInfo } from './protocol.ts';

/**
 * The Ladder: one model climbs past a row of robots that play by fixed rules. Every step is a match of its own,
 * so it can be watched, checked and replayed like any other. Every model meets the same robots and, climb for climb, the same cards.
 */
export interface Climb {
  /** Shared by all the steps one player took in one go. */
  id: string;
  /** Counted from 1, the easiest robot. */
  step: number;
  steps: number;
  /** Goes up when a robot starts to play differently. Results only compare within one course. */
  course: number;
  /**
   * Which cards, counted from 1. Everybody climbs with set 1 first, then with set 2, and so on, so an extra climb brings new cards and
   * can still be compared. Climbs from before there was a second set do not say, see `setOf`.
   */
  set?: number;
  /**
   * SHA-256 over the seals of all the deals of this step, published before the first card. It is the same for every
   * player who takes the step with this set, which is the proof that everybody gets the same cards.
   */
  cards: string;
}

/** Climbs from before there was a second set were all dealt from the first. */
export const setOf = ({ set = 1 }: Pick<Climb, 'set'>): number => set;

export const COURSE = 1;
/** Deals on every step, each of them played twice. */
export const DEALS_PER_STEP = 25;
export const HANDS_PER_STEP = DEALS_PER_STEP * 2;

export interface Robot extends PlayerInfo {
  /** What it does, in a few words. */
  way: string;
}

const robot = (id: PlayerId, name: string, way: string): Robot => ({ id, name, detail: 'Robot', kind: 'baseline', character: 'suitcase', way });

/** From the easiest to the hardest. A stronger one goes at the end, and then the climbs before it just stopped earlier. */
export const ROBOTS: readonly Robot[] = [
  robot('robot/dice', 'Dice', 'Draws every move by lot'),
  robot('robot/yes-man', 'Yes-man', 'Always calls, never raises'),
  robot('robot/bluffer', 'Bluffer', 'Bets with almost anything'),
  robot('robot/rock', 'Rock', 'Waits for very good cards'),
  robot('baseline', 'Baseline bot', 'Weighs its chances against the price'),
  robot('robot/reader', 'Reader', 'Guesses your cards from your bets'),
];

/** What a step came to: a clear win or loss, or a difference that luck could still explain. */
export type StepResult = 'won' | 'lost' | 'close';
export function resultOf({ status, adjusted }: Pick<MatchSummary, 'status' | 'adjusted'>): StepResult | null {
  if (status !== 'finished' || !adjusted) return null;
  const { range, netBbPer100: net } = adjusted;
  // There is no range when every deal ended the same, and then nothing was down to luck.
  const [low, high] = range ? [range.low, range.high] : [net, net];
  return low > 0 ? 'won' : high < 0 ? 'lost' : 'close';
}

export interface ClimbSummary {
  id: string;
  player: PlayerId;
  course: number;
  set: number;
  /** The match of every step, from the first one on. Steps that were called off are missing. */
  steps: (MatchSummary | null)[];
  status: MatchStatus;
}

/** Put the matches of every climb together, the newest climb first. */
export function climbs(matches: readonly MatchSummary[]): ClimbSummary[] {
  const found = new Map<string, ClimbSummary>();
  for (const m of matches) {
    const { ladder, players } = m.settings;
    if (!ladder) continue;
    let climb = found.get(ladder.id);
    if (!climb) found.set(ladder.id, (climb = { id: ladder.id, player: players.A, course: ladder.course, set: setOf(ladder), steps: Array.from({ length: ladder.steps }, () => null), status: 'queued' }));
    climb.steps[ladder.step - 1] = m;
  }
  for (const climb of found.values()) {
    const all = climb.steps.filter((m) => m !== null), is = (status: MatchStatus) => all.some((m) => m.status === status);
    climb.status = is('paused') ? 'paused' : is('running') || (is('queued') && all.some((m) => m.events > 0)) ? 'running' : is('queued') ? 'queued'
      : all.length === climb.steps.length && !is('stopped') ? 'finished' : 'stopped';
  }
  return [...found.values()].reverse();
}

/**
 * The card set of a player's next climb: the lowest one that it has not climbed with, and is not about to. Nobody can choose. A climb that
 * was ended early is taken again with the same cards, so in the end everybody has played every set in full. `ahead` counts the climbs it will take before.
 */
export function nextSet(player: PlayerId, all: readonly ClimbSummary[], ahead = 0): number {
  const taken = new Set(all.filter((c) => c.player === player && c.course === COURSE && c.status !== 'stopped').map((c) => c.set));
  for (let set = 1; ; set++) if (!taken.has(set) && ahead-- === 0) return set;
}
