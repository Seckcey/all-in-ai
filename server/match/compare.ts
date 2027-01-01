import type { StepResults } from '../../shared/compare.ts';
import { FIRST_COURSE, setOf } from '../../shared/ladder.ts';
import { isTest } from '../../shared/players.ts';
import type { MatchSettings } from '../../shared/protocol.ts';
import { isRobot } from '../../shared/rating.ts';

interface MatchForCompare { id: string; settings: MatchSettings; results: readonly { deal: number; net: number }[] }

/** What everybody won from every robot of the first Ladder, deal by deal. On the second one the answers are held against each other, see `shared/marks.ts`. */
export const climbed = (matches: readonly MatchForCompare[]): StepResults[] => matches.flatMap(({ id, settings, results }) => {
  const { ladder, players: { A: player } } = settings;
  if (ladder?.course !== FIRST_COURSE || !results.length || isRobot(player) || isTest(settings.players)) return [];
  return [{ match: id, player, step: ladder.step, set: setOf(ladder), cards: ladder.cards, results: results.map(({ deal, net }): [number, number] => [deal, Number(net.toFixed(5))]) }];
});
