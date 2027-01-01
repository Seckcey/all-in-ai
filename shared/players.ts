import { ROBOTS, STEPS } from './ladder.ts';
import type { PlayerId, PlayerInfo, Provider, Side } from './protocol.ts';

export const BASELINE_ID = 'baseline';
export const SHARP_ID = 'cardsharp';

/** The house players. Anything a hosted provider offers can sit down as well, see `playerById`. */
export const PLAYERS: readonly PlayerInfo[] = [
  { id: 'qwen2.5:1.5b', name: 'Qwen 2.5', detail: '1.5B', kind: 'model', provider: 'ollama', character: 'quail' },
  { id: 'llama3.2:1b', name: 'Llama 3.2', detail: '1B', kind: 'model', provider: 'ollama', character: 'llama' },
  { id: BASELINE_ID, name: 'Baseline bot', detail: 'Fixed rules, no model', kind: 'baseline', character: 'suitcase' },
  { id: SHARP_ID, name: 'Card sharp', detail: 'Cheats on purpose', kind: 'test', character: 'sharp' },
];

/** A match with the card sharp tests the table, not the players. It is shown, but never scored. */
export const isTest = (players: Record<Side, PlayerId>): boolean => players.A === SHARP_ID || players.B === SHARP_ID;

export type HostedProvider = Exclude<Provider, 'ollama'>;

export const HOSTED: Record<HostedProvider, { company: string; brand: string; character: PlayerInfo['character'] }> = {
  anthropic: { company: 'Anthropic', brand: 'Claude', character: 'fox' },
  openai: { company: 'OpenAI', brand: 'GPT', character: 'badger' },
  xai: { company: 'xAI', brand: 'Grok', character: 'raven' },
  google: { company: 'Google', brand: 'Gemini', character: 'hare' },
};
export const HOSTED_PROVIDERS = Object.keys(HOSTED) as HostedProvider[];

const HOSTED_ID = /^(anthropic|openai|xai|google)\/([A-Za-z0-9][\w.:-]{0,79})$/;

/** Split "anthropic/claude-haiku-5-5" into its provider and the model name that provider knows. */
export function hostedModel(id: PlayerId): { provider: HostedProvider; model: string } | null {
  const match = HOSTED_ID.exec(id);
  return match ? { provider: match[1] as HostedProvider, model: match[2] } : null;
}

const capital = (word: string): string => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word);

/** "claude-haiku-5-5" reads as Haiku 5.5, "gemini-3.8-flash" as Gemini 3.8 with Flash underneath. */
function hostedName(provider: HostedProvider, model: string): { name: string; detail: string } {
  const { company, brand } = HOSTED[provider];
  const words = model.split('-').filter((w) => w && !/^\d{6,8}$/.test(w) && w !== 'latest');
  const own = words[0]?.toLowerCase() === brand.toLowerCase() ? words.slice(1) : words;
  const numbers = own.filter((w) => /^\d+(\.\d+)*$/.test(w)).join('.');
  const rest = own.filter((w) => !/^\d+(\.\d+)*$/.test(w)).map(capital);
  if (provider === 'anthropic' && rest.length && numbers) return { name: `${rest[0]} ${numbers}`, detail: ['Claude', ...rest.slice(1)].join(' ') };
  if (numbers) return { name: `${brand} ${numbers}`, detail: rest.join(' ') || company };
  return { name: brand, detail: rest.join(' ') || company };
}

/** Who a player is, worked out from the id alone so old matches always read correctly. */
export function playerById(id: PlayerId): PlayerInfo {
  const house = PLAYERS.find((p) => p.id === id) ?? ROBOTS.find((p) => p.id === id) ?? STEPS.find((p) => p.id === id);
  if (house) return house;
  const hosted = hostedModel(id);
  if (!hosted) throw new Error(`Unknown player ${id}`);
  return { id, ...hostedName(hosted.provider, hosted.model), kind: 'model', provider: hosted.provider, character: HOSTED[hosted.provider].character };
}

/** Both players of a match, named so they can be told apart even when they are versions of one model, and by their full names if they are relatives. */
export function pairOf(players: Record<Side, PlayerId>): Record<Side, PlayerInfo> {
  const full = (id: PlayerId): PlayerInfo => {
    const p = playerById(id);
    const company = p.provider && p.provider !== 'ollama' ? HOSTED[p.provider].company : '';
    return company && p.detail !== company ? { ...p, name: `${p.name} ${p.detail}`, detail: company } : p;
  };
  const exact = (id: PlayerId): PlayerInfo => ({ ...playerById(id), name: hostedModel(id)?.model ?? id });
  const kin = [players.A, players.B].some((id, _, both) => nameAmong(id, both) !== playerById(id).name);
  for (const name of kin ? [full, exact] : [playerById, full, exact]) {
    const [A, B] = [name(players.A), name(players.B)];
    if (A.name !== B.name || players.A === players.B) return { A, B };
  }
  throw new Error('Two different ids are always told apart by the ids themselves');
}

/**
 * What to call a player among others. "GPT 6.2" beside "GPT 6.3" sounds like the older and the newer version of one model, when
 * they are really Sol and Astra. So whoever meets relatives of another kind goes by its full name.
 */
export function nameAmong(id: PlayerId, all: readonly PlayerId[]): string {
  const me = playerById(id), kin = all.filter((other) => other !== id).map(playerById).filter((p) => p.name.split(' ')[0] === me.name.split(' ')[0]);
  if (!kin.some((p) => p.name === me.name || p.detail !== me.detail)) return me.name;
  // "GPT 5" has nothing but its company to add, and that would not help anybody.
  const full = ({ name, detail, provider }: PlayerInfo) => (provider && provider !== 'ollama' && detail === HOSTED[provider].company ? name : `${name} ${detail}`);
  return kin.some((p) => full(p) === full(me)) ? hostedModel(id)?.model ?? id : full(me);
}

/** What companies put behind the name of a model: the day or the edition of the very version that answered. */
const STAMP = /-(?:\d{4}-\d{2}-\d{2}|\d{2}-\d{4}|\d{2}-\d{2}|\d{8}|\d{6}|\d{4}|\d{3})$/;

/** An answer that came in pieces can have a new name halfway through. Then all of them are on record, with this in between, which no name has in it. */
export const THEN = '//';

/**
 * Whether the model that says it answered is the one that was asked. "gpt-6.3-astra-2026-11-05" is GPT 6.3 Astra. "maybe" is for
 * names that leave it open: one that always stands for the latest model, one that comes back without its number, or one with
 * more words behind it than were asked for.
 * Every company has its own way with names, and nobody may be called a stranger only because of that.
 */
export function isSelf(id: PlayerId, answered: string): 'yes' | 'maybe' | 'no' {
  const { provider, model = '' } = hostedModel(id) ?? {};
  if (!provider) return 'yes';
  // Google leaves its own brand out now and then: "3.1-flash-lite-05-2026".
  const [asked, named] = [model, answered.replace(/^models\//, '')].map((name) => (provider === 'google' ? name.toLowerCase().replace(/^gemini-/, '') : name.toLowerCase()));
  if (asked === named) return 'yes';
  const [mine, theirs] = [asked, named].map((name) => name.replace(STAMP, ''));
  // Two different days are two different versions, unless none was asked for.
  if (mine === theirs) return asked === mine || named === theirs ? 'yes' : 'maybe';
  if (/(?:^|-)latest$/.test(asked) || !/\d/.test(asked)) return 'maybe';
  // Google lists "gemini-4-helium" and signs its answers "gemini-helium". A name without any number does not say which version it is.
  if (provider === 'google' && !/\d/.test(theirs) && mine.replace(/^\d+(?:\.\d+)*-/, '') === theirs) return 'maybe';
  // xAI puts the day and the word "beta" in the middle, too, and its short names for the same model go without them.
  const [a, b] = [mine, theirs].map((name) => (provider === 'xai' ? name.replace(/-(?:beta|\d{4})(?=-|$)/g, '') : name));
  const rest = `${a}-`.startsWith(`${b}-`) ? a.slice(b.length) : `${b}-`.startsWith(`${a}-`) ? b.slice(a.length) : null;
  // At Anthropic the number goes on behind a dash: "claude-opus-5-6" is not "claude-opus-5" with a word behind it, but another model.
  return rest === null || (provider === 'anthropic' && /^-[1-9]\d?(?:-|$)/.test(rest)) ? 'no' : 'maybe';
}

/** Who can be picked for a match. The robots of the Ladder only play there, so they are not among them. */
export const isPlayer = (id: unknown): id is PlayerId =>
  typeof id === 'string' && (PLAYERS.some((p) => p.id === id) || hostedModel(id) !== null);

/** The order a matchup is always written in, whoever took which side: house models, hosted models, then the bot. */
export function seating(a: PlayerId, b: PlayerId): number {
  const rank = (id: PlayerId) => { const i = PLAYERS.findIndex((p) => p.id === id); return i < 0 ? 1 : PLAYERS[i].kind === 'model' ? i / 100 : 1 + i; };
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}
