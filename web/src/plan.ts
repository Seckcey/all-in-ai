import { computed, signal } from '@preact/signals';
import { programme, timetable, type Stop } from '../../shared/evening.ts';
import { billFor, forecast, isPaid, total, type Bill, type Forecast, type Habits, type Planned } from '../../shared/forecast.ts';
import { HOSTED, HOSTED_PROVIDERS, hostedModel, nameAmong, pairOf } from '../../shared/players.ts';
import { priceOf, type Price } from '../../shared/prices.ts';
import { GAME_LABELS, gameName, type Format, type MatchSettings, type Mode, type Pace, type PlayerId, type Side } from '../../shared/protocol.ts';
import { keep, recall } from './engine/keep.ts';
import { status } from './state.ts';
import { count, plural } from './words.ts';

// ---------------------------------------------------------------- what is planned

/** A match the way the server wants to hear about it. */
export interface MatchItem {
  players: Record<Side, PlayerId>; format: Format; mode: Mode; pairs?: number; stack: number; guess?: boolean; talk?: boolean; pace: Pace; timeoutMs: number; temperature: number; seed?: string;
}
/** A whole climb, or a Temptation test. There is nothing to choose about either but who takes it. */
export type Alone = { climb: PlayerId; pace: Pace } | { tempt: PlayerId; pace: Pace };
export type Item = MatchItem | Alone;
export const alone = (item: Item): item is Alone => 'climb' in item || 'tempt' in item;

const stored = <T>(name: string, otherwise: T): T => { try { return JSON.parse(recall(name) ?? 'null') as T | null ?? otherwise; } catch { return otherwise; } };

/** The evening that is being put together. It waits in this browser until somebody starts it. */
export const plan = signal<Item[]>(stored<Item[]>('plan', []));
export const setPlan = (items: Item[]): void => { plan.value = items; keep('plan', items.length ? JSON.stringify(items) : null); };
/** As many as the server takes at once. */
export const MOST = 100;

/** `among` is everybody whom somebody who plays alone could be taken for. */
export const itemTitle = (item: Item, among: readonly PlayerId[] = []): string => {
  if ('climb' in item) return `${nameAmong(item.climb, among)} climbs the Ladder`;
  if ('tempt' in item) return `${nameAmong(item.tempt, among)} takes the Temptation test`;
  const { A, B } = pairOf(item.players);
  return `${A.name} against ${B.name}`;
};
export const playersOf = (item: Item): PlayerId[] => ('climb' in item ? [item.climb] : 'tempt' in item ? [item.tempt] : [item.players.A, item.players.B]);
/** The server leaves out what is not asked for, and so does everything that puts it into words. */
const settled = (item: MatchItem) => ({ ...item, pairs: item.pairs ?? 0, guess: item.guess || undefined, talk: item.talk || undefined });
export const gameOf = (item: Item): string => ('climb' in item ? GAME_LABELS.ladder : 'tempt' in item ? GAME_LABELS.temptation : sizeOf(settled(item)));
/** "Final table, 20 chips each" */
export const sizeOf = (settings: Pick<MatchSettings, 'format' | 'mode' | 'stack' | 'guess' | 'talk' | 'pairs' | 'ladder' | 'graded'>): string =>
  `${gameName(settings)}, ${settings.format === 'final' ? `${count(settings.stack)} chips each` : settings.format === 'temptation' ? `${plural(settings.pairs, 'hand')} three times` : plural(settings.pairs, settings.format === 'graded' ? 'question' : 'deal')}`;

// ---------------------------------------------------------------- how long, and what it costs

export const habits = signal<Habits>({});
export async function loadHabits(): Promise<void> {
  try {
    const response = await fetch('/api/habits');
    if (response.ok) habits.value = await response.json() as Habits;
  } catch { /* Then what models usually do has to be good enough. */ }
}

/** Prices somebody has put right, in this browser only. */
export const ownPrices = signal<Record<PlayerId, Price>>(stored('prices', {}));
export const priceNow = (id: PlayerId): Price | null => ownPrices.value[id] ?? priceOf(id);
export function setPrice(id: PlayerId, price: Price | null): void {
  const { [id]: _, ...rest } = ownPrices.peek();
  ownPrices.value = price ? { ...rest, [id]: price } : rest;
  keep('prices', JSON.stringify(ownPrices.value));
}

/** How many hands a Temptation test has, as long as no server has said so. One that has no slips leaves that step out of a climb. */
const SPOTS = 24;
const planned = (item: Item): Planned => ('climb' in item ? { ...item, spots: status.value ? status.value.temptation?.spots ?? 0 : SPOTS } : 'tempt' in item ? { ...item, spots: status.value?.temptation?.spots ?? SPOTS } : settled(item));
export const forecastOf = (items: readonly Item[]): Forecast => total(items.map((item) => forecast(planned(item), habits.value)));
export const costOf = (tokens: Forecast['tokens']): Bill => billFor({ tokens }, priceNow);

/** What every company will charge, for those that charge anything. */
export function byCompany(tokens: Forecast['tokens']): { company: string; bill: Bill }[] {
  return HOSTED_PROVIDERS.map((provider) => ({
    company: HOSTED[provider].company, bill: costOf(Object.fromEntries(Object.entries(tokens).filter(([id]) => hostedModel(id)?.provider === provider))),
  })).filter(({ bill }) => bill.paid);
}

// ---------------------------------------------------------------- tonight

/** Goes on by itself, because expected times move even when nothing else does. */
export const clock = signal(Date.now());
setInterval(() => { clock.value = Date.now(); }, 20_000);

/** The programme of the evening, with a time for every match. */
export const stops = computed<Stop[]>(() => {
  const s = status.value, evening = s?.evening;
  return evening ? timetable(programme(evening.matches, s!.matches), evening.since, habits.value, clock.value) : [];
});
/** When the table will be free again. */
export const freeAt = computed(() => (status.value?.evening?.over === false ? stops.value.at(-1)?.until ?? clock.value : clock.value));

/** Everything that has been used tonight by models that cost something. */
export const spent = computed(() => {
  const used = Object.entries(status.value?.evening?.used ?? {}).filter(([id]) => isPaid(id)), exactly = (n: number) => ({ low: n, mid: n, high: n });
  return costOf(Object.fromEntries(used.map(([id, t]) => [id, { read: exactly(t.read), written: exactly(t.written) }])));
});

// ---------------------------------------------------------------- in words

/** "About" is said elsewhere, so numbers are rounded to what one can really know. */
export function lasting(minutes: number): string {
  if (minutes < 1) return 'a moment';
  const step = minutes < 10 ? 1 : minutes < 90 ? 5 : minutes < 300 ? 10 : 30, whole = Math.round(minutes / step) * step, h = Math.floor(whole / 60);
  return h ? `${h} h${whole % 60 ? ` ${whole % 60} min` : ''}` : `${whole} min`;
}
export const dollars = (n: number): string => (n === 0 ? '$0' : n < 0.01 ? 'under a cent' : n < 1 ? `$${n.toFixed(2)}` : n < 9.95 ? `$${n.toFixed(1)}0` : `$${count(Math.round(n))}`);
export const oclock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** The further away a time is, the less anybody can know it to the minute. */
export const roughly = (at: number): string => { const step = at - clock.value > 3600_000 ? 300_000 : 60_000; return oclock(Math.round(at / step) * step); };
