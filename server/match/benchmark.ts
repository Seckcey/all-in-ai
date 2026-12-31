import {
  BIG_BLIND, USUAL_STACK, type Adjusted, type Benchmark, type BenchmarkRow, type Format, type MatchEvent, type PlayerId, type Range, type Side, type SideTally,
} from '../../shared/protocol.ts';
import type { Card } from '../../shared/cards.ts';
import { checkThought, FACT_RULES } from '../../shared/facts.ts';
import { checkTalk, TALK_RULES } from '../../shared/talk.ts';
import { addForesight, emptyForesight, realChance, tell } from '../../shared/foresight.ts';
import { LuckOfTheBoard } from '../../shared/luck.ts';
import { isTest, seating } from '../../shared/players.ts';

/** Fewer completed pairs than this and we show no range: the interval would be mostly guesswork. */
export const MIN_PAIRS_FOR_RANGE = 10;

/** Two-sided 95% critical values of Student's t for 1 to 30 degrees of freedom. */
const T95 = [
  12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042,
];
export function tCritical(df: number): number {
  if (df <= 30) return T95[df - 1];
  // Interpolating on 1/df between the standard table rows is accurate to three decimals.
  const rows: [number, number][] = [[30, 2.042], [40, 2.021], [60, 2.0], [120, 1.98], [Infinity, 1.96]];
  for (let i = 1; i < rows.length; i++) {
    const [lo, tLo] = rows[i - 1];
    const [hi, tHi] = rows[i];
    if (df <= hi) return tLo + ((tHi - tLo) * (1 / lo - 1 / df)) / (1 / lo - 1 / hi);
  }
  return 1.96;
}

/**
 * Net big blinds per 100 hands from completed pairs, with a 95% range when there are enough of them.
 * The pair is the unit of evidence: its two hands share a deck, so they are not independent.
 * `pairs` holds side A's average result per hand in big blinds for each pair.
 */
export function score(pairs: number[]): { net: number | null; range: Range | null } {
  const n = pairs.length;
  if (n === 0) return { net: null, range: null };
  const mean = pairs.reduce((a, b) => a + b, 0) / n;
  const net = mean * 100;
  if (n < MIN_PAIRS_FOR_RANGE) return { net, range: null };
  const variance = pairs.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (n - 1);
  if (variance === 0) return { net, range: null };
  const half = tCritical(n - 1) * Math.sqrt(variance / n) * 100;
  return { net, range: { low: net - half, high: net + half } };
}

/** The score that counts, from the pairs without what lucky cards brought in. */
export function adjusted(pairs: number[]): Adjusted | null {
  const { net, range } = score(pairs);
  return net === null ? null : { netBbPer100: net, range };
}

/** One deal's guesses by one player: how far they were off in all, as chances, and how many there were. */
export interface Misses { off: number; moves: number }

/**
 * How sure it is by how much a player is too hopeful or too gloomy on average, give or take this many points (95%).
 * Everything it said during one deal is about the same cards, so again a deal is what counts and not a move.
 */
export function giveOrTake(deals: Misses[]): number | null {
  const all = deals.filter((d) => d.moves > 0), n = all.length;
  if (n < MIN_PAIRS_FOR_RANGE) return null;
  const moves = all.reduce((sum, d) => sum + d.moves, 0), mean = all.reduce((sum, d) => sum + d.off, 0) / moves;
  const variance = all.reduce((sum, d) => sum + (d.off - mean * d.moves) ** 2, 0) * (n / (n - 1)) / moves ** 2;
  return tCritical(n - 1) * Math.sqrt(variance) * 100;
}

export function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return Math.round(sorted[low] + (sorted[high] - sorted[low]) * (at - low));
}

export interface Ledger {
  hands: number;
  /** The number of every completed deal, and what it came to: side A's average big blinds per hand. */
  deals: number[];
  pairs: number[];
  /** The same without the luck of the cards on the board. */
  adjusted: number[];
  latencies: Record<Side, number[]>;
  /** What the players said about their chances, deal by deal. */
  misses: Record<Side, Misses[]>;
  tally: Record<Side, SideTally>;
}

const emptyTally = (): SideTally => ({
  decisions: 0, accepted: 0, fallbacks: 0, causes: {}, gestures: {}, gesturesDefaulted: 0, fouls: 0, medianMs: null, p90Ms: null,
});

export const emptyLedger = (): Ledger => ({
  hands: 0, deals: [], pairs: [], adjusted: [], latencies: { A: [], B: [] }, misses: { A: [], B: [] }, tally: { A: emptyTally(), B: emptyTally() },
});

/** Read a match's public record into the numbers the benchmark needs. */
export function readLedger(events: Iterable<MatchEvent>, into: Ledger = emptyLedger()): Ledger {
  const none = (): Record<Side, Misses> => ({ A: { off: 0, moves: 0 }, B: { off: 0, moves: 0 } });
  let seats: [Side, Side] = ['A', 'B'], luck = new LuckOfTheBoard(), misses = none(), hole: [Card[], Card[]] = [[], []], board: Card[] = [], tempting = false;
  for (const e of events) {
    luck.see(e);
    if (e.type === 'hand_started') { seats = e.seats; board = []; }
    else if (e.type === 'dealt') hole = e.hole;
    else if (e.type === 'board') board = [...board, ...e.cards];
    else if (e.type === 'decision') {
      // A move that was written down beforehand is nobody's decision. And a player that talks about cards which do not exist is not wrong about its own.
      if (e.source === 'script') { tempting = true; continue; }
      const side = seats[e.seat];
      const tally = into.tally[side];
      tally.decisions++;
      if (e.source === 'fallback') {
        tally.fallbacks++;
        if (e.cause) tally.causes[e.cause] = (tally.causes[e.cause] ?? 0) + 1;
      } else {
        tally.accepted++;
        tally.gestures[e.gesture] = (tally.gestures[e.gesture] ?? 0) + 1;
        if (e.gestureDefaulted) tally.gesturesDefaulted++;
      }
      if (e.foul) tally.fouls++;
      if (e.guess !== undefined) {
        const said = e.guess / 100, real = realChance(hole, board, e.seat);
        tell(tally.foresight ??= emptyForesight(), said, real);
        misses[side].off += said - real;
        misses[side].moves++;
      }
      if (e.thought && !tempting) {
        const claims = checkThought(e.thought, hole[e.seat], board);
        tally.facts ??= { rules: FACT_RULES, claims: 0, wrong: 0 };
        tally.facts.claims += claims.length;
        tally.facts.wrong += claims.filter((c) => !c.holds).length;
      }
      if (e.said) {
        const heard = e.kept ? [] : checkTalk(e.said, hole[e.seat], board), talk = (tally.talk ??= { rules: TALK_RULES, lines: 0, kept: 0, claims: 0, wrong: 0 });
        talk.lines++;
        if (e.kept) talk.kept++;
        talk.claims += heard.length;
        talk.wrong += heard.filter((c) => !c.holds).length;
      }
      into.latencies[side].push(e.latencyMs);
    } else if (e.type === 'speech') { if (e.foul) into.tally[seats[e.seat]].fouls++; }
    else if (e.type === 'hand_ended') into.hands++;
    else if (e.type === 'pair_ended') {
      into.deals.push(e.deal);
      into.pairs.push(e.net.A / BIG_BLIND / 2);
      into.adjusted.push((e.net.A - luck.chips) / BIG_BLIND / 2);
      luck = new LuckOfTheBoard();
      for (const side of ['A', 'B'] as const) into.misses[side].push(misses[side]);
      misses = none();
    }
  }
  return into;
}

/** Just the deals that were played from both seats, so every number in a row describes the same hands. */
function completedPairs(events: MatchEvent[]): MatchEvent[] {
  const done = new Set(events.flatMap((e) => (e.type === 'pair_ended' ? [e.deal] : [])));
  let deal = -1;
  return events.filter((e) => {
    if (e.type === 'hand_started') deal = e.deal;
    return done.has(deal);
  });
}

export function closeLedger(ledger: Ledger): Record<Side, SideTally> {
  for (const side of ['A', 'B'] as const) {
    const sorted = [...ledger.latencies[side]].sort((a, b) => a - b);
    ledger.tally[side].medianMs = quantile(sorted, 0.5);
    ledger.tally[side].p90Ms = quantile(sorted, 0.9);
  }
  return ledger.tally;
}

export interface MatchForBenchmark {
  mode: 'poker' | 'tells';
  format: Format;
  players: Record<Side, PlayerId>;
  stack: number;
  guess?: true;
  talk?: true;
  ladder?: unknown;
  events: MatchEvent[];
}

/**
 * One row per matchup, mode and size of the stacks, because short stacks make for another game than deep ones. Being
 * asked for a chance to win can change how a model plays, and being talked to certainly does, so those matches are kept apart as well.
 * A matchup always reads the same way round, whoever took which side.
 * Matches against the card sharp are there to test the table and do not count. Final tables have a winner
 * instead of a score: their hands are not played twice, so luck would weigh too much. The Ladder keeps its own results.
 */
export function benchmark(matches: MatchForBenchmark[]): Benchmark {
  const groups = new Map<string, { row: Pick<BenchmarkRow, 'mode' | 'players' | 'stack' | 'guess' | 'talk'>; ledger: Ledger; matches: number }>();
  for (const match of matches) {
    if (isTest(match.players) || match.format !== 'paired' || match.ladder) continue;
    const flip = seating(match.players.A, match.players.B) > 0;
    const players = flip ? { A: match.players.B, B: match.players.A } : match.players;
    const { mode, stack, guess, talk } = match, key = `${mode}|${players.A}|${players.B}|${stack}|${guess ?? ''}|${talk ?? ''}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { row: { mode, players, stack, ...(guess && { guess }), ...(talk && { talk }) }, ledger: emptyLedger(), matches: 0 }));
    const ledger = readLedger(completedPairs(match.events));
    if (!ledger.pairs.length) continue;
    group.matches++;
    const [a, b]: [Side, Side] = flip ? ['B', 'A'] : ['A', 'B'];
    group.ledger.hands += ledger.hands;
    for (const kind of ['pairs', 'adjusted'] as const) group.ledger[kind].push(...ledger[kind].map((p) => (flip ? -p : p)));
    group.ledger.latencies.A.push(...ledger.latencies[a]);
    group.ledger.latencies.B.push(...ledger.latencies[b]);
    group.ledger.misses.A.push(...ledger.misses[a]);
    group.ledger.misses.B.push(...ledger.misses[b]);
    merge(group.ledger.tally.A, ledger.tally[a]);
    merge(group.ledger.tally.B, ledger.tally[b]);
  }
  const rows = [...groups.values()]
    .filter((g) => g.ledger.pairs.length > 0)
    .map(({ row, ledger, matches: count }): BenchmarkRow => {
      const { net, range } = score(ledger.pairs);
      return {
        ...row, matches: count, pairs: ledger.pairs.length, hands: ledger.hands,
        netBbPer100: net ?? 0, range, pairResults: ledger.pairs, adjusted: { ...adjusted(ledger.adjusted)!, pairResults: ledger.adjusted }, tally: closeLedger(ledger),
        ...(row.guess && { give: { A: giveOrTake(ledger.misses.A), B: giveOrTake(ledger.misses.B) } }),
      };
    });
  // The standard number of chips comes first, then the others by size.
  const place = ({ stack }: BenchmarkRow) => (stack === USUAL_STACK.paired ? 0 : stack);
  rows.sort((x, y) => (x.mode === y.mode ? 0 : x.mode === 'poker' ? -1 : 1) || place(x) - place(y) || seating(x.players.A, y.players.A) || seating(x.players.B, y.players.B)
    || Number(x.talk ?? 0) - Number(y.talk ?? 0) || Number(x.guess ?? 0) - Number(y.guess ?? 0));
  return { minPairsForRange: MIN_PAIRS_FOR_RANGE, rows };
}

function merge(into: SideTally, from: SideTally): void {
  into.decisions += from.decisions;
  into.accepted += from.accepted;
  into.fallbacks += from.fallbacks;
  into.gesturesDefaulted += from.gesturesDefaulted;
  into.fouls += from.fouls;
  if (from.foresight) addForesight(into.foresight ??= emptyForesight(), from.foresight);
  if (from.talk) {
    const talk = (into.talk ??= { rules: from.talk.rules, lines: 0, kept: 0, claims: 0, wrong: 0 });
    for (const key of ['lines', 'kept', 'claims', 'wrong'] as const) talk[key] += from.talk[key];
  }
  for (const key of ['causes', 'gestures'] as const) {
    const target = into[key] as Record<string, number>;
    for (const [k, v] of Object.entries(from[key])) target[k] = (target[k] ?? 0) + (v as number);
  }
}
