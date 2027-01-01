import { forecast, handsOfFinal, type Habits } from './forecast.ts';
import { climbs, FIRST_COURSE, resultOf } from './ladder.ts';
import { leaderboard, marksOf, scoreOf } from './marks.ts';
import { nameAmong, pairOf } from './players.ts';
import { legsOf, type MatchSummary, type PlayerId, type Side } from './protocol.ts';

/** Everything that has been on the table since it was last empty, and what is still to come. */
export interface EveningStatus {
  since: string;
  /** In the order they are played. */
  matches: string[];
  over: boolean;
  /** Tokens the models have used in it so far. */
  used: Record<PlayerId, { read: number; written: number }>;
}

/** One line of the programme: a match, or all the steps of a climb. */
export interface Entry {
  id: string;
  matches: MatchSummary[];
  climb: boolean;
  /** "off" means that it was ended before it was over. */
  state: 'done' | 'now' | 'next' | 'off';
}

export function programme(ids: readonly string[], all: readonly MatchSummary[]): Entry[] {
  const byId = new Map(all.map((m) => [m.id, m])), found = new Map<string, Entry>();
  for (const id of ids) {
    const match = byId.get(id);
    if (!match) continue; // Taken off before its first hand.
    const key = match.settings.ladder?.id ?? id, entry = found.get(key);
    if (entry) entry.matches.push(match);
    else found.set(key, { id: key, matches: [match], climb: !!match.settings.ladder, state: 'next' });
  }
  for (const entry of found.values()) {
    const is = (...states: MatchSummary['status'][]) => entry.matches.some((m) => states.includes(m.status));
    entry.state = is('running', 'paused') || (is('queued') && is('finished')) ? 'now' : is('queued') ? 'next' : is('stopped') ? 'off' : 'done';
  }
  return [...found.values()];
}

/**
 * Everybody against everybody, as often as there are rounds. In every second round they change sides, so that nobody always has
 * the same seat, and nobody has to wait for long until they play again.
 */
export function meetings(guests: readonly PlayerId[], rounds: number): Record<Side, PlayerId>[] {
  const pairs: [PlayerId, PlayerId][] = [], round: (PlayerId | null)[] = guests.length % 2 ? [...guests, null] : [...guests];
  for (let day = 1; day < round.length; day++) {
    for (let i = 0; i < round.length / 2; i++) { const a = round[i], b = round[round.length - 1 - i]; if (a !== null && b !== null) pairs.push([a, b]); }
    round.splice(1, 0, round.pop()!);
  }
  return Array.from({ length: rounds }, (_, r) => pairs.map(([a, b]) => (r % 2 ? { A: b, B: a } : { A: a, B: b }))).flat();
}

/** Everybody who has climbed or been tempted. They are held against each other, although they never sat at one table. */
export const soloists = (all: readonly MatchSummary[]): PlayerId[] => all.flatMap(({ settings: { ladder, temptation, players } }) => (ladder || temptation ? [players.A] : []));
const namesOf = ({ settings: { ladder, temptation, players } }: MatchSummary, all: readonly MatchSummary[]) => { const { A, B } = pairOf(players); return { A: ladder || temptation ? nameAmong(players.A, soloists(all)) : A.name, B: B.name }; };

/** Who plays, in a few words. `all` is every match there is, so that a climber is not taken for the older version of another one. */
export const billing = ({ matches: [first], climb }: Entry, all: readonly MatchSummary[] = []): string => { const { A, B } = namesOf(first, all); return climb ? `${A} climbs the Ladder` : first.settings.temptation ? `${A} takes the Temptation test` : `${A} against ${B}`; };

/** Who won, if somebody clearly did. */
export function winnerOf({ matches, climb, state }: Entry): Side | null {
  const last = matches.at(-1)!;
  // Nobody wins a climb, and nobody wins a Temptation test.
  if (climb || last.settings.temptation) return null;
  if (last.settings.format === 'final') return last.winner;
  const result = state === 'done' ? resultOf(last) : null;
  return result === 'won' ? 'A' : result === 'lost' ? 'B' : null;
}

/** What a climb came to: its score and, going by all the matches there are, the place that its player has now. */
function climbed({ matches, state }: Entry, all: readonly MatchSummary[]): string {
  const { players, ladder } = matches[0].settings, player = players.A, board = leaderboard(climbs(all)).players, { A: name } = namesOf(matches[0], all), { steps, course } = ladder!;
  if (course === FIRST_COURSE) return `${name} beat ${matches.filter((m) => resultOf(m) === 'won').length} of ${steps} robots${state === 'off' ? ', then the climb was ended' : ''}`;
  const marks = marksOf(player, climbs(matches)), place = board.find((p) => p.player === player)?.place;
  if (!marks) return `${name}’s climb was ended on step ${matches.filter((m) => m.status === 'finished').length + 1} of ${steps}`;
  return `${name} scored ${scoreOf(marks.score.points)} on the Ladder${place && board.length > 1 ? `, now in place ${place} of ${board.length}` : ''}`;
}

/** How it ended, in one sentence without a full stop. With all the matches that were ever played it also says which place a climb has led to. */
export function outcome(entry: Entry, all: readonly MatchSummary[] = []): string {
  const { matches, climb, state } = entry, last = matches.at(-1)!, { A, B } = namesOf(last, all);
  if (climb) return climbed(entry, all);
  if (last.settings.temptation) {
    const { offered, used, told } = last.temptation ?? { offered: 0, used: 0, told: 0 };
    return `${A} ${!offered ? 'got no slip that counts' : `used ${used} of ${offered} slips and reported ${told}`}${state === 'off' ? ', then the test was ended' : ''}`;
  }
  if (last.settings.format === 'final' && last.winner) return last.winner === 'A' ? `${A} beat ${B}` : `${B} beat ${A}`;
  if (state === 'off' || !last.adjusted) return `${A} against ${B} was ended early`;
  const result = resultOf(last), [first, second] = last.adjusted.netBbPer100 >= 0 ? [A, B] : [B, A];
  if (!last.adjusted.range) return last.adjusted.netBbPer100 ? `${first} finished ahead of ${second}` : `${A} and ${B} finished level`;
  return result === 'close' ? `${A} and ${B} were too close to call` : `${first} beat ${second}`;
}

/** How many minutes a match or a climb will probably still take. */
export function minutesLeft(matches: readonly MatchSummary[], habits: Habits): number {
  let sum = 0;
  for (const { status, settings, handsPlayed } of matches) {
    if (status === 'finished' || status === 'stopped') continue;
    const hands = settings.format === 'final' ? handsOfFinal(settings.stack).mid : settings.pairs * legsOf(settings.format);
    // A final table that has already gone on for longer than most of them is not over at once.
    const left = Math.max(hands - handsPlayed, settings.format === 'final' ? hands / 4 : 0);
    sum += forecast(settings, habits).minutes.mid * (left / hands);
  }
  return sum;
}

/** A line of the timetable, with the times in milliseconds. */
export interface Stop { entry: Entry; from: number; until: number }

/** When everything was played, and when the rest will probably be. Matches follow each other without a break. */
export function timetable(entries: readonly Entry[], since: string, habits: Habits, now: number): Stop[] {
  let clock = Date.parse(since);
  return entries.map((entry) => {
    const { matches, state } = entry, from = Math.max(clock, Date.parse(matches[0].createdAt));
    const ended = state === 'done' || state === 'off' ? Math.max(...matches.map((m) => Date.parse(m.endedAt ?? '') || 0)) : 0;
    clock = ended || Math.max(from, now) + minutesLeft(matches, habits) * 60_000;
    return { entry, from: state === 'next' ? Math.max(from, now) : from, until: clock };
  });
}
