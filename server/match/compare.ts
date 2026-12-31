import type { StepResults } from '../../shared/compare.ts';
import { setOf } from '../../shared/ladder.ts';
import { isRobot } from '../../shared/rating.ts';
import { counts, type MatchForLeaderboard } from './leaderboard.ts';

/** What everybody won from every robot, deal by deal. A climb that does not count for the leaderboard does not count here either. */
export const climbed = (matches: readonly (Pick<MatchForLeaderboard, 'settings' | 'results'> & { id: string })[]): StepResults[] => matches.flatMap(({ id, settings, results }) => {
  const { ladder, players: { A: player } } = settings;
  if (!ladder || !results.length || !counts(settings) || isRobot(player)) return [];
  return [{ match: id, player, step: ladder.step, set: setOf(ladder), cards: ladder.cards, results: results.map(({ deal, net }): [number, number] => [deal, Number(net.toFixed(5))]) }];
});
