import { addHabit, kindOf, noHabit, type Habits } from '../../shared/forecast.ts';
import type { MatchRecord } from './store.ts';

/** What every player has needed so far, by the kind of game. The next matches are judged by it. */
export function habitsOf(matches: readonly Pick<MatchRecord, 'settings' | 'usage'>[]): Habits {
  const habits: Habits = {};
  for (const { settings, usage } of matches.map((m) => ({ settings: m.settings, usage: m.usage() }))) {
    for (const side of ['A', 'B'] as const) if (usage[side].moves) addHabit(((habits[settings.players[side]] ??= {})[kindOf(settings)] ??= noHabit()), usage[side]);
  }
  return habits;
}
