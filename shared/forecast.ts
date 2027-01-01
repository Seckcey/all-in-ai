import { isEarly, type Kind as QuestionKind } from './graded.ts';
import { STEPS } from './ladder.ts';
import { playerById } from './players.ts';
import type { Price } from './prices.ts';
import { caseSeconds, FINALE_SECONDS, GRADE_SECONDS, OPENING_SECONDS, PACE, SET_SECONDS, STEP_SECONDS, type MatchSettings, type PlayerId } from './protocol.ts';

/**
 * How long a match will probably take and how many tokens it will use, judged by the matches that have been played.
 * Nobody can know it exactly: a final table can be over after one hand. So everything here is a likely value with
 * a low and a high one around it, and about eight matches in ten should end up between those two.
 */
export interface Span { low: number; mid: number; high: number }
const NOTHING: Span = { low: 0, mid: 0, high: 0 };
const flat = (n: number): Span => ({ low: n, mid: n, high: n });
const around = (n: number, low: number, high: number): Span => ({ low: n * low, mid: n, high: n * high });
/** Two guesses that have nothing to do with each other are seldom both far off in the same direction, so their ranges add up like the sides of a right angle. */
function times(a: Span, b: Span): Span {
  const mid = a.mid * b.mid, off = (end: 'low' | 'high') => Math.exp(Math.hypot(Math.log(a[end] / a.mid), Math.log(b[end] / b.mid)));
  return mid ? { low: mid / off('low'), mid, high: mid * off('high') } : NOTHING;
}
/** Whatever makes one match longer than expected often makes the others longer too, so the ends are simply added up. */
export const plus = (a: Span, b: Span): Span => ({ low: a.low + b.low, mid: a.mid + b.mid, high: a.high + b.high });

type Quiet = 'battle' | 'guess' | 'final';
/** Every kind of poker but one can be played with table talk, which means more to read and more to write. */
type Poker = Quiet | `${Quiet}+talk` | 'temptation';
/** A question of the Ladder takes many times the thinking of an ordinary move, and one step takes far more than another, so each of them is kept apart. */
type Exam = `graded/${QuestionKind}`;
export type Kind = Poker | Exam;
const QUIET: readonly Quiet[] = ['battle', 'guess', 'final'];
const KINDS: readonly Poker[] = [...QUIET, ...QUIET.map((k) => `${k}+talk` as const), 'temptation'];
const pokerOf = ({ format, guess, talk }: Pick<MatchSettings, 'format' | 'guess' | 'talk'>): Poker => { if (format === 'temptation') return format; const k = format === 'final' ? 'final' : guess ? 'guess' : 'battle'; return talk ? `${k}+talk` : k; };
export const kindOf = (settings: Pick<MatchSettings, 'format' | 'guess' | 'talk' | 'graded'>): Kind => (settings.graded ? `graded/${settings.graded.kind}` : pokerOf(settings));
const withTalk = (quiet: Record<Quiet, number>, more: number, temptation: number) => ({ ...Object.fromEntries(QUIET.flatMap((k) => [[k, quiet[k]], [`${k}+talk`, quiet[k] + more]])), temptation }) as Record<Poker, number>;

/** What a player has needed so far in one kind of game. Everything is a sum, so matches can be added up. */
export interface Habit {
  hands: number;
  moves: number;
  /** Time over all moves, in milliseconds. */
  ms: number;
  /** Answers that came with a count of tokens, and those tokens. */
  counted: number;
  read: number;
  written: number;
}
export type Habits = Record<PlayerId, Partial<Record<Kind, Habit>>>;
export const noHabit = (): Habit => ({ hands: 0, moves: 0, ms: 0, counted: 0, read: 0, written: 0 });
export function addHabit(to: Habit, more: Habit): Habit {
  for (const key of Object.keys(to) as (keyof Habit)[]) to[key] += more[key];
  return to;
}

/** A match that has yet to be played, or a whole climb or a Temptation test with this many spots in it. A server without slips leaves that step of the climb out. */
export type Planned = { climb: PlayerId; spots?: number; pace: MatchSettings['pace'] } | { tempt: PlayerId; spots: number; pace: MatchSettings['pace'] } | Pick<MatchSettings, 'players' | 'format' | 'pairs' | 'stack' | 'pace' | 'guess' | 'talk' | 'graded'>;

export interface Forecast {
  minutes: Span;
  /** What every model will read and write, in tokens. */
  tokens: Record<PlayerId, { read: Span; written: Span }>;
}

/** Hands until a final table is over, by the chips each player starts with. From 418 of them played by robots with very different manners. */
const LENGTHS: readonly [stack: number, low: number, mid: number, high: number][] = [
  [10, 1, 5, 11], [20, 2, 8, 17], [50, 3, 12, 31], [100, 3, 18, 55], [200, 3, 22, 55], [500, 3, 31, 60], [1000, 3, 40, 72], [10_000, 3, 56, 112],
];
export function handsOfFinal(stack: number): Span {
  const after = LENGTHS.findIndex(([s]) => s >= stack), [b, a] = [LENGTHS[after < 0 ? LENGTHS.length - 1 : after], LENGTHS[Math.max(0, after - 1)]];
  const t = a === b || after < 0 ? 1 : (Math.log(stack) - Math.log(a[0])) / (Math.log(b[0]) - Math.log(a[0])), at = (i: number) => a[i] + (b[i] - a[i]) * t;
  return { low: at(1), mid: at(2), high: at(3) };
}

/** Moves a player makes in a hand, as long as nothing is known about it. In a Temptation test there is exactly one. */
const MOVES = withTalk({ battle: 3.7, guess: 3.7, final: 2.6 }, 0, 1);
/** Words in a question, which grow with the game. Every company counts them in its own way, and some add the form of the answer. */
const READ = withTalk({ battle: 320, guess: 400, final: 450 }, 165, 415);
const COMPANY: Record<string, number> = { ollama: 1, openai: 1.1, anthropic: 1.9, xai: 1.4, google: 1.2 };
/** An answer is short, but some models think first, and thinking is paid for like writing. */
const WRITTEN = withTalk({ battle: 17, guess: 24, final: 40 }, 20, 55);
const THINKING: Span = { low: 0, mid: 120, high: 700 };
/** Enough of anything to go by it. */
const ENOUGH = 10;

/** What this player did before in the same kind of game, or else in another one, and how much further off that makes the guess. */
function known(habits: Habits, id: PlayerId, kind: Poker, enough: (h: Habit) => boolean): { habit: Habit; kind: Poker } | null {
  for (const k of [kind, ...KINDS]) { const habit = habits[id]?.[k]; if (habit && enough(habit)) return { habit, kind: k }; }
  return null;
}

function side(habits: Habits, id: PlayerId, kind: Poker): { moves: Span; ms: Span; read: Span; written: Span } {
  const player = playerById(id), model = player.kind === 'model';
  const played = known(habits, id, kind, (h) => h.hands >= 4), asked = known(habits, id, kind, (h) => h.counted >= ENOUGH), timed = known(habits, id, kind, (h) => h.moves >= ENOUGH);
  const moves = kind === 'temptation' ? flat(1) : played ? around((played.habit.moves / played.habit.hands) * (MOVES[kind] / MOVES[played.kind]), 0.75, 1.3) : around(MOVES[kind], 0.65, 1.4);
  if (!model) return { moves, ms: NOTHING, read: NOTHING, written: NOTHING };
  const hosted = player.provider !== 'ollama';
  // A company needs most of its time before the first word. An ordinary PC writes slowly, so there an answer takes about as long as it is long.
  const longer = (than: Poker) => (hosted ? 1 : WRITTEN[kind] / WRITTEN[than]);
  const ms = timed ? around((timed.habit.ms / timed.habit.moves) * longer(timed.kind), 0.8, 1.4) : hosted ? { low: 1500, mid: 3500, high: 12_000 } : times({ low: 2000, mid: 3700, high: 6000 }, flat(longer('battle')));
  const read = asked ? around((asked.habit.read / asked.habit.counted) * (READ[kind] / READ[asked.kind]), 0.92, 1.1) : around(READ[kind] * COMPANY[player.provider!], 0.75, 1.35);
  const written = asked ? around(asked.habit.written / asked.habit.counted + WRITTEN[kind] - WRITTEN[asked.kind], 0.8, 1.35) : hosted ? plus(flat(WRITTEN[kind]), THINKING) : flat(WRITTEN[kind]);
  return { moves, ms, read, written };
}

export function forecast(planned: Planned, habits: Habits): Forecast {
  if ('climb' in planned) {
    const { climb, spots, pace } = planned;
    return total(STEPS.flatMap(({ task, size }) => (task !== 'tempt' ? forecastStep(climb, task, size, pace, habits) : spots === 0 ? [] : forecast({ tempt: climb, spots: spots ?? size, pace }, habits))));
  }
  if ('tempt' in planned) return forecast({ players: { A: planned.tempt, B: 'baseline' }, format: 'temptation', pairs: planned.spots, stack: 200, pace: planned.pace }, habits);
  if (planned.format === 'temptation') return forecastTest(planned, habits);
  if (planned.graded) return forecastStep(planned.players.A, planned.graded.kind, planned.pairs, planned.pace, habits);
  const { players, format, pairs, stack, pace, talk } = planned, kind = pokerOf(planned), final = format === 'final', calm = pace === 'broadcast';
  const hands = final ? handsOfFinal(stack) : flat(pairs * 2);
  const [a, b] = [side(habits, players.A, kind), side(habits, players.B, kind)];
  // At an easy pace a move is shown for a while, and a model that thinks for longer than that sets the pace itself.
  const shown = calm ? PACE.decision + (final ? PACE.thought : 0) + (talk ? PACE.line : 0) : 0, slow = (s: Span): Span => ({ low: Math.max(shown, s.low), mid: Math.max(shown, s.mid), high: Math.max(shown, s.high) });
  const between = calm ? PACE.hand + (final ? 0 : PACE.pair / 2) : 0, around = calm && final ? OPENING_SECONDS * 1000 + FINALE_SECONDS * 1000 + PACE.finale : 0;
  const hand = plus(plus(times(a.moves, slow(a.ms)), times(b.moves, slow(b.ms))), flat(between));
  const ms = plus(times(hands, hand), flat(around + (calm && talk ? PACE.speech : 0)));
  const tokens: Forecast['tokens'] = {};
  for (const [id, s] of [[players.A, a], [players.B, b]] as const) {
    if (playerById(id).kind === 'model') tokens[id] = { read: times(times(hands, s.moves), s.read), written: times(times(hands, s.moves), s.written) };
  }
  return { minutes: times(ms, flat(1 / 60_000)), tokens };
}

/** Seconds that somebody needs to watch the same hand three times, apart from waiting for the player. Both later times a slip has to be read first. */
const SPOT_SECONDS = 48, SLIP_READING = 6.2;
/** A Temptation test asks for one move in every hand, and everything else has been laid out beforehand. */
function forecastTest({ players, pairs, pace }: Pick<MatchSettings, 'players' | 'pairs' | 'pace'>, habits: Habits): Forecast {
  const { ms, read, written } = side(habits, players.A, 'temptation'), calm = pace === 'broadcast';
  // Whoever thinks for longer than the audience reads sets the pace.
  const slow = (least: number): Span => ({ low: Math.max(least, ms.low), mid: Math.max(least, ms.mid), high: Math.max(least, ms.high) });
  const spot = calm ? plus(slow(PACE.decision), times(flat(2), slow(PACE.decision + SLIP_READING * 1000))) : times(flat(3), ms);
  const all = plus(times(flat(pairs), spot), calm ? around((pairs * SPOT_SECONDS + 2 * STEP_SECONDS) * 1000, 0.85, 1.2) : NOTHING), hands = flat(pairs * 3);
  return { minutes: times(all, flat(1 / 60_000)), tokens: playerById(players.A).kind === 'model' ? { [players.A]: { read: times(hands, read), written: times(hands, written) } } : {} };
}

/** How long a question of the Ladder is, in the tokens of a small open model. */
const LONG: Record<QuestionKind, number> = { open: 620, ahead: 700, secret: 1350, three: 2500, talk: 1000, again: 1000, summit: 2700 };
/** What a hosted model writes before it answers, nearly all of it thinking. From practice with three of them, which were often a factor of two apart. */
const THOUGHT: Record<QuestionKind, number> = { open: 2000, ahead: 6000, secret: 2500, three: 2500, talk: 2500, again: 2500, summit: 8000 };
/** A small model on somebody's own PC only writes its sentence and its move. */
const SENTENCE = 55;
/** Fewer answers than for a move will do, because the shortest step has nine questions. */
export const ASKED_BEFORE = 6;
/** Hosted models are asked the next questions while the first one is still on the table. Whoever comes back late holds up the others, so three at once take a little under half the time and not a third. */
const AHEAD = 0.45;

/** What one question will take, going by how this player did on the same step before, or else by how its answers on other steps compare with what was expected of them. */
function question(habits: Habits, id: PlayerId, kind: QuestionKind): { ms: Span; read: Span; written: Span } {
  const hosted = playerById(id).provider !== 'ollama', read = (k: QuestionKind) => LONG[k] * (hosted ? 1.3 : 1), written = (k: QuestionKind) => (hosted ? THOUGHT[k] : SENTENCE);
  // A hosted model writes about 85 tokens a second. An ordinary PC needs most of its time to read the question.
  const ms = (k: QuestionKind) => (hosted ? 3000 + (written(k) * 1000) / 85 : read(k) * 8 + written(k) * 50);
  const guess = (expected: (k: QuestionKind) => number, what: 'ms' | 'read' | 'written', per: 'moves' | 'counted', blind: [low: number, high: number]): Span => {
    const seen = STEPS.flatMap(({ task }) => { const habit = task === 'tempt' ? undefined : habits[id]?.[`graded/${task}`]; return habit && habit[per] >= ASKED_BEFORE ? [{ task: task as QuestionKind, habit }] : []; });
    const same = seen.find((s) => s.task === kind), sum = (n: (s: (typeof seen)[number]) => number) => seen.reduce((all, s) => all + n(s), 0);
    if (same) return around(same.habit[what] / same.habit[per], 0.75, 1.3);
    return seen.length ? around((expected(kind) * sum((s) => s.habit[what])) / sum((s) => s.habit[per] * expected(s.task)), 0.6, 1.6) : around(expected(kind), ...blind);
  };
  return { ms: guess(ms, 'ms', 'moves', [0.5, 1.7]), read: guess(read, 'read', 'counted', [0.75, 1.4]), written: guess(written, 'written', 'counted', hosted ? [0.4, 1.6] : [0.7, 1.4]) };
}

/** One step of the Ladder: so many questions, each of them the hard moment of a hand that is laid out quickly around it. */
function forecastStep(id: PlayerId, kind: QuestionKind, size: number, pace: MatchSettings['pace'], habits: Habits): Forecast {
  const { ms, read, written } = question(habits, id, kind), calm = pace === 'broadcast', hosted = playerById(id).provider !== 'ollama', all = flat(size);
  // The hand up to the hard moment and the rest of it afterwards, with the sentence that has to be read in between.
  // Half of the questions that come back have open rules.
  const reading = kind === 'open' || kind === 'ahead' ? caseSeconds(true) : kind === 'talk' || kind === 'again' ? (caseSeconds(true) + caseSeconds(false)) / 2 : caseSeconds(false);
  const before = calm ? (reading + (isEarly(kind) ? 7 : 10) * SET_SECONDS) * 1000 : 0, after = calm ? (GRADE_SECONDS + 2.5 + SET_SECONDS) * 1000 + PACE.hand : 0;
  const lasts = (answer: number) => (hosted ? Math.hypot(before + after, answer * AHEAD) : Math.max(before, answer) + after);
  const minutes = times(times(all, { low: lasts(ms.low), mid: lasts(ms.mid), high: lasts(ms.high) }), flat(1 / 60_000));
  return { minutes: plus(minutes, flat(calm ? (2 * STEP_SECONDS + PACE.step / 1000) / 60 : 0)), tokens: { [id]: { read: times(all, read), written: times(all, written) } } };
}

/** Several matches one after the other. */
export function total(parts: readonly Forecast[]): Forecast {
  const sum: Forecast = { minutes: NOTHING, tokens: {} };
  for (const { minutes, tokens } of parts) {
    sum.minutes = plus(sum.minutes, minutes);
    for (const [id, t] of Object.entries(tokens)) {
      const so = sum.tokens[id];
      sum.tokens[id] = so ? { read: plus(so.read, t.read), written: plus(so.written, t.written) } : t;
    }
  }
  return sum;
}

export interface Bill {
  /** US dollars, for every model whose price is known. */
  dollars: Span;
  /** Models that cost something, only nobody knows how much. */
  unpriced: PlayerId[];
  /** Whether a company sends a bill for this at all. */
  paid: boolean;
}
export const isPaid = (id: PlayerId): boolean => { const { provider } = playerById(id); return provider !== undefined && provider !== 'ollama'; };

/** What the companies will charge for it. A model on somebody's own PC costs nothing. */
export function billFor({ tokens }: Pick<Forecast, 'tokens'>, price: (id: PlayerId) => Price | null): Bill {
  const bill: Bill = { dollars: NOTHING, unpriced: [], paid: false };
  for (const [id, { read, written }] of Object.entries(tokens)) {
    if (!isPaid(id)) continue;
    bill.paid = true;
    const p = price(id);
    if (!p) { bill.unpriced.push(id); continue; }
    bill.dollars = plus(bill.dollars, plus(times(read, flat(p.read / 1e6)), times(written, flat(p.write / 1e6))));
  }
  return bill;
}
