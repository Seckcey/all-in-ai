import type { Kind } from './graded.ts';
import { ROBOTS, setOf, STEPS, type Climb, type ClimbSummary } from './ladder.ts';
import { complete, isRight, sharedBy, type Answered } from './marks.ts';
import { BIG_BLIND, type PlayerId } from './protocol.ts';
import { mean, SURE, varianceAlone, varianceApart } from './rating.ts';

/**
 * Two climbers held against each other. On the present Ladder both of them answer the very same questions, and every answer is right
 * or wrong. How sure it is that one of them is better comes from `duel` in `marks.ts`, and this says which questions it was about.
 */

/** Which of the two were right. */
export type Outcome = 'both' | 'first' | 'second' | 'neither';
/** One question that both of them answered. Whoever was asked about first comes first everywhere. */
export interface SharedQuestion {
  kind: Kind;
  set: number;
  /** Its place on the step, counted from 0. */
  at: number;
  answers: [Answered, Answered];
  /** Where each of them answered it. */
  matches: [string, string];
  right: Outcome;
}

/** Every question that both have answered on a finished climb, step by step in the order in which they were asked. */
export function questionsIn(a: PlayerId, b: PlayerId, climbs: readonly ClimbSummary[]): SharedQuestion[] {
  // Where somebody has finished two climbs with one set, `sharedBy` goes by the older one, and so does this.
  const match = (player: PlayerId, { set, kind }: Answered) => climbs.findLast((c) => c.player === player && c.set === set && complete(c))!.steps.find((m) => m?.settings.graded?.kind === kind)!.id;
  const place = (kind: Kind) => STEPS.findIndex((s) => s.task === kind);
  return sharedBy(a, b, climbs).map(([x, y]): SharedQuestion => ({
    kind: x.kind, set: x.set, at: Number(x.id.split(' ')[2]), answers: [x, y], matches: [match(a, x), match(b, y)],
    right: isRight(x) ? (isRight(y) ? 'both' : 'first') : isRight(y) ? 'second' : 'neither',
  })).sort((x, y) => place(x.kind) - place(y.kind) || x.set - y.set || x.at - y.at);
}

/**
 * On the first Ladder they played whole hands with the same cards, so there they are held against each other deal by deal. In the same
 * spot a robot does the same whoever it plays, so whatever differs began with a move of one of the two. What the cards gave to both of
 * them drops out, and with it most of the luck.
 */

/** What one player won on one step of one climb: big blinds per hand for every deal, without lucky cards. */
export interface StepResults {
  match: string;
  player: PlayerId;
  step: number;
  set: number;
  /** The seal over all the cards of the step. Only deals under the same seal are the same. */
  cards: string;
  results: [deal: number, net: number][];
}

/** One deal that both of them played. Whoever was asked about first comes first everywhere. */
export interface SharedDeal {
  step: number;
  set: number;
  deal: number;
  /** What each of them won. Whoever played it more than once, after a climb that was ended early, gets the average. */
  nets: [number, number];
  /** Where each of them played it last, and how often. */
  matches: [string, string];
  looks: [number, number];
}

export interface Gap {
  /** How much more the first one wins, in big blinds per 100 hands. */
  lead: number;
  /** Give or take this much, with 95% confidence. */
  margin: number;
}

export interface Comparison {
  /** For every robot the deals that both have played, in the order they were dealt, and what they come to once there are enough. */
  robots: { deals: SharedDeal[]; gap: Gap | null }[];
  /** How many robots count so far. */
  over: number;
  /** All of those robots together, each for the same share. */
  gap: Gap | null;
  /** What the margin would be if each of them had been dealt cards of its own. */
  apart: number | null;
}

/** With fewer deals than this against a robot it is too early to count it. */
export const DEALS_FOR_GAP = 10;

/** What tells the cards of one deal on one step from all others. */
const cardsOf = (ladder: Pick<Climb, 'set' | 'cards'>, deal: number): string => `ladder ${setOf(ladder)} ${ladder.cards} ${deal}`;

/** How many more chips the first one won from a deal, over both of its hands. */
export const chipsApart = ({ nets: [a, b] }: Pick<SharedDeal, 'nets'>): number => (a - b) * 2 * BIG_BLIND;
/** Less than half a chip comes from taking out luck to the last fraction. Nobody would call that a difference. */
export const isSame = (deal: Pick<SharedDeal, 'nets'>): boolean => Math.abs(chipsApart(deal)) < 0.5;

export function compare(steps: readonly StepResults[], a: PlayerId, b: PlayerId): Comparison {
  const robots = ROBOTS.map((_, i) => {
    const [mine, theirs] = [a, b].map((player) => {
      const found = new Map<string, { set: number; deal: number; nets: number[]; match: string }>();
      for (const s of steps) if (s.player === player && s.step === i + 1) for (const [deal, net] of s.results) {
        const cards = cardsOf(s, deal);
        found.set(cards, { set: s.set, deal, nets: [...found.get(cards)?.nets ?? [], net], match: s.match });
      }
      return found;
    });
    const deals = [...mine].flatMap(([cards, x]): SharedDeal[] => {
      const y = theirs.get(cards);
      return y ? [{ step: i + 1, set: x.set, deal: x.deal, nets: [mean(x.nets), mean(y.nets)], matches: [x.match, y.match], looks: [x.nets.length, y.nets.length] }] : [];
    }).sort((x, y) => x.set - y.set || x.deal - y.deal);
    return { deals, gap: deals.length < DEALS_FOR_GAP ? null : gapOf(deals) };
  });
  const enough = robots.filter((r) => r.gap), over = enough.length;
  // Luck against one robot has nothing to do with luck against another, so the squares add up.
  const together = (margins: number[]) => Math.hypot(...margins) / over;
  return {
    robots, over,
    gap: over ? { lead: mean(enough.map((r) => r.gap!.lead)), margin: together(enough.map((r) => r.gap!.margin)) } : null,
    apart: over ? together(enough.flatMap(({ deals }) => [0, 1].map((i) => SURE * Math.sqrt(varianceAlone(deals.map((d) => d.nets[i])) / deals.length)))) : null,
  };
}

function gapOf(deals: readonly SharedDeal[]): Gap {
  const gaps = deals.map(({ nets: [a, b] }) => a - b);
  return { lead: mean(gaps) * 100, margin: SURE * Math.sqrt(varianceApart(gaps) / gaps.length) };
}

/** Who is ahead: the first, the second, or nobody while luck could still explain the difference. */
export const leaderIn = (gap: Gap | null): 0 | 1 | null => (!gap || Math.abs(gap.lead) <= gap.margin ? null : gap.lead > 0 ? 0 : 1);

/** Everybody who has climbed, in the order of their first climb. */
export const climbersIn = (steps: readonly StepResults[]): PlayerId[] => [...new Set(steps.map((s) => s.player))];
/** All the deals that two players have in common. */
export const dealsIn = ({ robots }: Pick<Comparison, 'robots'>): SharedDeal[] => robots.flatMap((r) => r.deals);
