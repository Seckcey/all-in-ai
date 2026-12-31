import { cardsOf } from '../../shared/compare.ts';
import { COURSE } from '../../shared/ladder.ts';
import { isTest } from '../../shared/players.ts';
import { USUAL_STACK, type Leaderboard, type MatchSettings, type PlayerId, type Side, type SideTally, type Standing } from '../../shared/protocol.ts';
import { DEALS_FOR_RATING, isRobot, mean, measure, type Meeting } from '../../shared/rating.ts';

export interface MatchForLeaderboard { settings: MatchSettings; results: readonly { deal: number; net: number }[]; tally: Record<Side, Pick<SideTally, 'fouls'>> }

/**
 * Only one game counts, so that every number means the same: plain poker with 200 chips each, every deal played twice.
 * Being told gestures, talked to or asked for a win chance can change how a model plays, a test proves nothing about a player, and
 * a final table can hang on a single hand. A climb past robots that play differently by now is out of date.
 */
export const counts = ({ mode, format, stack, guess, talk, ladder, players }: MatchSettings): boolean =>
  mode === 'poker' && format === 'paired' && stack === USUAL_STACK.paired && !guess && !talk && !isTest(players) && (!ladder || ladder.course === COURSE);

/** Both ways of measuring a model on one scale. */
export function leaderboard(matches: readonly MatchForLeaderboard[]): Leaderboard {
  const meetings = new Map<string, Pick<Meeting, 'a' | 'b'> & { nets: Map<string, number[]> }>();
  const standings = new Map<PlayerId, Standing & { ids: Set<string> }>();
  matches.forEach(({ settings, results, tally }, i) => {
    if (!results.length || !counts(settings)) return;
    const { players: { A, B }, ladder } = settings, flip = A > B, [a, b] = flip ? [B, A] : [A, B], key = `${a}|${b}`;
    let meeting = meetings.get(key);
    if (!meeting) meetings.set(key, (meeting = { a, b, nets: new Map() }));
    for (const { deal, net } of results) {
      // An extra climb brings new cards. One with cards that the player has had before, after a climb that was ended early, is a second look at the same deals and not at new ones.
      const cards = ladder ? cardsOf(ladder, deal) : `${i} ${deal}`, same = meeting.nets.get(cards) ?? [];
      meeting.nets.set(cards, [...same, flip ? -net : net]);
    }
    for (const side of ['A', 'B'] as const) {
      const player = settings.players[side];
      let s = standings.get(player);
      if (!s) standings.set(player, (s = { player, deals: 0, climbs: 0, battles: 0, fouls: 0, ids: new Set() }));
      s.deals += results.length;
      s.fouls += tally[side].fouls;
      if (!ladder) s.battles++;
      else if (!s.ids.has(ladder.id)) { s.ids.add(ladder.id); s.climbs++; }
    }
  });
  const { players: rated, ties } = measure([...meetings.values()].map(({ a, b, nets }) => ({ a, b, deals: [...nets.values()].map(mean), cards: [...nets.keys()] })));
  const about = (player: PlayerId): Standing => { const { ids: _, ...s } = standings.get(player)!; return s; };
  return {
    players: rated.map((r) => ({ ...about(r.player), ...r })),
    ties: ties.map((t) => ({ ...t, chances: t.chances.map((c) => Number(c.toFixed(3))) })),
    waiting: [...standings.keys()].filter((p) => !isRobot(p) && !rated.some((r) => r.player === p)).map((p) => ({ ...about(p), why: about(p).deals < DEALS_FOR_RATING ? 'few' : 'unlinked' })),
  };
}
