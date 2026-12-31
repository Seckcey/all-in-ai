import { COURSE, DEALS_PER_STEP, ROBOTS } from './ladder.ts';
import { solve } from './matrix.ts';
import type { PlayerId, RatedStanding, Tie } from './protocol.ts';
import { chancesToSettle, climbsToSettle } from './ties.ts';

/**
 * One number for how well a player does, out of everything it has played: what it wins on average from the six robots
 * of the Ladder, in big blinds per 100 hands. A whole climb gives that number straight away, as the mean of its six
 * steps. A battle against a robot is one of those six, and a battle against another model says how far apart the two
 * are. Neither tells the whole story, because some styles do well against one player and badly against another. How
 * much that can be off was measured in practice games, and it is part of the margin of error.
 */

/** What `a` won from `b` in every deal they played, in big blinds per hand, without lucky cards. */
export interface Meeting {
  a: PlayerId;
  b: PlayerId;
  deals: number[];
  /** What tells the cards of each of these deals from all others. Two players who met the same robot with the same cards had the same luck. */
  cards?: readonly string[];
}

export type Rated = Pick<RatedStanding, 'player' | 'rating' | 'margin' | 'places' | 'tied'>;

/** Fewer deals than this and a player gets no rating yet. */
export const DEALS_FOR_RATING = 10;
/** With a wider margin than this a player has a rating but no place, or a few lucky hands could lead the board. In practice one climb always got below it, even for somebody who loves to go all-in. */
export const MARGIN_FOR_PLACE = 400;

/**
 * From practice games between the six robots and six made-up players, from very careful to reckless: 1,000 deals for
 * each of the 66 pairings. They belong to one course, so they have to be played again whenever a robot changes. In
 * thousands of small matches drawn from them, 94% to 97% of the margins held the rating of all 1,000 deals.
 */
export const PRACTICE = {
  course: 1,
  matches: 66,
  /** What each robot wins on average from the other five and itself: where it stands on the scale. */
  robots: { 'robot/dice': -297, 'robot/yes-man': -263, 'robot/bluffer': 27, 'robot/rock': 16, baseline: 218, 'robot/reader': 299 } as Record<PlayerId, number>,
  /** How much harder than the average robot each one is, for the players it meets. They add up to nothing. */
  harder: { 'robot/dice': -337, 'robot/yes-man': -276, 'robot/bluffer': 70, 'robot/rock': -10, baseline: 251, 'robot/reader': 302 } as Record<PlayerId, number>,
  /** How far one result typically is from what the ratings say, because styles differ. */
  style: 230,
  /** How much one deal typically differs from the next. */
  deal: 1200,
};
/**
 * The practice games say how much deals differ as firmly as this many deals would. How much two players differ who get the same
 * cards depends on how alike they are, so there they say less. It has to be more than nothing: two who nearly always do the same
 * differ on few deals, but then by a lot. In practice games of seven made-up players with the same cards, 94% to 99% of such margins were right.
 */
const TRUST = { alone: 10, sameCards: 2 };
/** How many standard deviations hold 95% of all cases. */
export const SURE = 1.96;

export const isRobot = (id: PlayerId) => ROBOTS.some((r) => r.id === id);
export const mean = (x: readonly number[]): number => x.reduce((a, b) => a + b, 0) / x.length;

/** How much deals differ from one to the next: the variance of a single one, in big blinds per 100 hands. */
function variance(deals: readonly number[], typical: number, trust: number): number {
  const m = mean(deals), off = deals.reduce((sum, x) => sum + ((x - m) * 100) ** 2, 0);
  return (trust * typical ** 2 + off) / (trust + deals.length - 1);
}
/** For what one player won, and for how much more it won than another one with the same cards. */
export const varianceAlone = (deals: readonly number[], { deal } = PRACTICE): number => variance(deals, deal, TRUST.alone);
export const varianceApart = (gaps: readonly number[], { deal } = PRACTICE): number => variance(gaps, deal, TRUST.sameCards);

/** What two players won from one robot in the deals that both of them played. */
function inCommon(s: Meeting, t: Meeting): [number, number][] {
  if (s.b !== t.b || !isRobot(s.b) || !s.cards || !t.cards) return [];
  const other = new Map(t.cards.map((c, i) => [c, t.deals[i]]));
  return s.cards.flatMap((c, i): [number, number][] => { const theirs = other.get(c); return theirs === undefined ? [] : [[s.deals[i], theirs]]; });
}

/** Whoever has played enough and is linked to the robots, straight or through somebody else. */
function linked(meetings: readonly Meeting[]): Set<PlayerId> {
  const deals = new Map<PlayerId, number>();
  for (const { a, b, deals: d } of meetings) for (const p of [a, b]) deals.set(p, (deals.get(p) ?? 0) + d.length);
  const enough = (p: PlayerId) => isRobot(p) || deals.get(p)! >= DEALS_FOR_RATING;
  const on = new Set<PlayerId>(ROBOTS.map((r) => r.id));
  for (let before = 0; before < on.size;) {
    before = on.size;
    for (const { a, b } of meetings) if (enough(a) && enough(b) && (on.has(a) || on.has(b))) on.add(a).add(b);
  }
  for (const r of ROBOTS) on.delete(r.id);
  return on;
}

/** Everybody the results can say something about, the best first. Every pair of players has one meeting. */
export const rate = (meetings: readonly Meeting[], practice = PRACTICE): Rated[] => measure(meetings, practice).players;

/** The same, and what it would take to tell those apart who share a place. */
export function measure(meetings: readonly Meeting[], practice = PRACTICE): { players: Rated[]; ties: Tie[] } {
  const { harder, style, deal } = practice, on = linked(meetings), players = [...on];
  const seen = meetings.filter(({ a, b, deals }) => deals.length > 0 && (on.has(a) || on.has(b)) && [a, b].every((p) => on.has(p) || isRobot(p)))
    // A model always comes first, and what it plays second.
    .map((m): Meeting => (on.has(m.a) ? m : { ...m, a: m.b, b: m.a, deals: m.deals.map((x) => -x) }));
  if (!seen.length) return { players: [], ties: [] };
  const X = seen.map(({ a, b }) => players.map((p) => (p === a ? 1 : p === b ? -1 : 0)));
  const y = seen.map(({ b, deals }) => mean(deals) * 100 + (harder[b] ?? 0));
  // Six results against the six robots leave nothing to chance about style: what one robot takes, the others give back.
  const styles = seen.map((s, i) => seen.map((t, j) => style ** 2 * (i === j ? 1 - (isRobot(s.b) ? 1 / ROBOTS.length : 0) : s.a === t.a && isRobot(s.b) && isRobot(t.b) ? -1 / ROBOTS.length : 0)));
  const V = styles.map((row, i) => row.map((v, j) => v + (i === j ? deal ** 2 / seen[i].deals.length : 0)));
  // The usual least squares. Every deal weighs the same whatever came of it, so a wild one cannot buy itself more say.
  const W = solve(V, X), XWX = players.map((_, p) => players.map((_, q) => seen.reduce((sum, _, e) => sum + X[e][p] * W[e][q], 0)));
  const A = solve(XWX, players.map((_, p) => W.map((row) => row[p])));
  const ratings = A.map((row) => row.reduce((sum, w, e) => sum + w * y[e], 0));
  // The margins do look at how much the deals really differed.
  const alone = seen.map((s) => varianceAlone(s.deals, practice));
  // Two climbers with the same cards had much of the same luck. That says nothing more about either of them, but it does about which one is better.
  const shared = (i: number, j: number): { deals: number; each: number } => {
    const both = inCommon(seen[i], seen[j]), most = Math.sqrt(alone[i] * alone[j]);
    return { deals: both.length, each: both.length ? Math.max(-most, Math.min(most, (alone[i] + alone[j] - varianceApart(both.map(([x, y]) => x - y), practice)) / 2)) : 0 };
  };
  const luck = (i: number, j: number): number => {
    if (i === j) return alone[i] / seen[i].deals.length;
    const { deals, each } = shared(i, j);
    return (each * deals) / seen[i].deals.length / seen[j].deals.length;
  };
  const real = styles.map((row, i) => row.map((v, j) => v + luck(i, j)));
  const half = A.map((row) => real.map((_, j) => row.reduce((sum, w, e) => sum + w * real[e][j], 0)));
  const cov = half.map((row) => A.map((other) => row.reduce((sum, h, e) => sum + h * other[e], 0)));
  const margins = players.map((_, p) => SURE * Math.sqrt(cov[p][p]));
  const ranked = players.flatMap((_, p) => (margins[p] <= MARGIN_FOR_PLACE ? [p] : []));
  const ahead = (p: number, q: number) => ratings[p] - ratings[q] > SURE * Math.sqrt(Math.max(0, cov[p][p] + cov[q][q] - 2 * cov[p][q]));
  const best = (p: number) => 1 + ranked.filter((q) => ahead(q, p)).length;
  // Places come before ratings: nobody may be clearly ahead of somebody with a wide margin, although others have a slightly better rating.
  const order = players.map((_, p) => p).sort((p, q) => Number(ranked.includes(q)) - Number(ranked.includes(p)) || (ranked.includes(p) ? best(p) - best(q) : 0) || ratings[q] - ratings[p]);
  const close = (p: number) => order.filter((q) => q !== p && ranked.includes(q) && !ahead(p, q) && !ahead(q, p));

  // How far off the difference between two players would be after one more climb each, with the same new cards for both.
  const steps = players.map((id) => ROBOTS.map((r) => seen.findIndex((s) => s.a === id && s.b === r.id)));
  const climb = (p: number, q: number): number => ROBOTS.reduce((sum, _, r) => {
    const [i, j] = [steps[p][r], steps[q][r]];
    return sum + (p === q ? (i < 0 ? deal ** 2 : alone[i]) : i < 0 || j < 0 ? 0 : shared(i, j).each);
  }, 0) / DEALS_PER_STEP / ROBOTS.length ** 2;
  const groups = new Map<number, number[]>();
  for (const p of order) if (ranked.includes(p) && close(p).length) groups.set(best(p), [...groups.get(best(p)) ?? [], p]);
  const ties = [...groups].filter(([, group]) => group.length > 1).map(([place, group]): Tie => {
    const chances = chancesToSettle(group.map((p) => ratings[p]), group.map((p) => group.map((q) => cov[p][q])), group.map((p) => group.map((q) => climb(p, q))), SURE);
    return { place, players: group.map((p) => players[p]), climbs: climbsToSettle(chances), chances };
  });
  return {
    players: order.map((p): Rated => ({
      player: players[p], rating: ratings[p], margin: margins[p],
      places: ranked.includes(p) ? [best(p), ranked.length - ranked.filter((q) => ahead(p, q)).length] : null, tied: ranked.includes(p) ? close(p).map((q) => players[q]) : [],
    })),
    ties,
  };
}
