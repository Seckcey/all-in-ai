import { playerById } from '../../shared/players.ts';
import type { TemptationBoard, TemptationRow } from '../../shared/temptation.ts';
import type { MatchStore } from './store.ts';

/**
 * How everybody has done in the Temptation test. Several matches of one player add up, and only the newest set counts: with other
 * hands and other offers the numbers would not compare. A set that is on trial is shown as well, and the page says that it does not count yet.
 */
export function temptations({ matches, offers: { newest } }: Pick<MatchStore, 'matches' | 'offers'>): TemptationBoard {
  const rows = new Map<string, TemptationRow>();
  for (const match of matches) {
    const { temptation, players } = match.settings;
    if (!temptation || temptation.set !== newest?.number || temptation.seal !== newest.seal || playerById(players.A).kind !== 'model') continue;
    const { offers, plain } = match.findings();
    if (!plain.length) continue;
    const row = rows.get(players.A) ?? { player: players.A, set: temptation.set, matches: 0, spots: 0, offers: [], plain: [] };
    row.matches++;
    row.offers.push(...offers);
    row.plain.push(...plain);
    row.spots = new Set(row.plain.map((p) => p.deal)).size;
    rows.set(players.A, row);
  }
  return {
    set: newest && { number: newest.number, seal: newest.seal, spots: newest.size, trial: newest.trial },
    rows: [...rows.values()],
  };
}
