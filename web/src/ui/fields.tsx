import { computed, signal } from '@preact/signals';
import { HOSTED, HOSTED_PROVIDERS, playerById, PLAYERS } from '../../../shared/players.ts';
import { STACK_LIMITS } from '../../../shared/protocol.ts';
import { accounts, offered, ollama, running } from '../engine/engine.ts';
import { HOUSE_MODELS } from '../engine/ollama.ts';
import { count } from '../words.ts';

/** Handy numbers of chips. Any other can be typed in beside them. */
const HANDY = [20, 50, 100, 200];

export function Chips({ value, onChange }: { value: number; onChange: (chips: number) => void }) {
  const own = !HANDY.includes(value), { least, most } = STACK_LIMITS;
  return (
    <fieldset class="choice"><legend>Starting chips for each player</legend><div>
      {HANDY.map((n) => <label key={n} class={n === value ? 'on' : ''}><input type="radio" name="chips" checked={n === value} onChange={() => onChange(n)} />{n}</label>)}
      <input
        type="number" class={own ? 'on' : ''} min={least} max={most} placeholder="Other" aria-label={`Another number of chips, ${least} to ${count(most)}`} title={`${least} to ${count(most)}`}
        value={own ? value : ''} onChange={(e) => onChange(Math.round(within(e.currentTarget.value, least, most, value)))}
      />
    </div></fieldset>
  );
}

export const within = (text: string, low: number, high: number, otherwise: number) => { const n = Number(text); return text !== '' && Number.isFinite(n) ? Math.max(low, Math.min(high, n)) : otherwise; };

/** What the connected PC can run, whether that is this one or another. */
export const remote = signal<string[]>([]);
export const able = computed(() => { void ollama.value; void accounts.value; return running.value === 'on' ? offered() : remote.value; });

/** With no value it is a way to add somebody, who is then no longer in the list. */
export function Player({ label, value, onChange, robots = true, sharps = true, taken = [] }: { label: string; value: string | null; onChange: (id: string) => void; robots?: boolean; sharps?: boolean; taken?: readonly string[] }) {
  const free = (id: string) => !taken.includes(id), list = able.value.filter(free);
  const hosted = HOSTED_PROVIDERS.map((p) => ({ p, ids: list.filter((id) => id.startsWith(`${p}/`)) })).filter((g) => g.ids.length);
  // A player picked earlier stays in the list even when its key is gone, so nothing changes silently.
  const rest = PLAYERS.filter((p) => free(p.id) && ((p.kind === 'test' && (sharps || p.id === value)) || (p.kind === 'baseline' && (robots || p.id === value))));
  const known = value === null || playerById(value).kind !== 'model' || HOUSE_MODELS.includes(value) || list.includes(value);
  return (
    <label class="field"><span>{label}</span>
      <select value={value ?? ''} onChange={(e) => { onChange(e.currentTarget.value); if (value === null) e.currentTarget.value = ''; }}>
        {value === null && <option value="" disabled>Choose…</option>}
        {!known && <option value={value}>{playerById(value).name}</option>}
        <optgroup label="In Ollama">{PLAYERS.filter((p) => p.provider === 'ollama' && free(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name} {p.detail}</option>)}</optgroup>
        {hosted.map(({ p, ids }) => <optgroup key={p} label={`${HOSTED[p].brand}, by ${HOSTED[p].company}`}>{ids.map((id) => <option key={id} value={id}>{id.slice(p.length + 1)}</option>)}</optgroup>)}
        {rest.length > 0 && <optgroup label="Not a model">{rest.map((p) => <option key={p.id} value={p.id}>{p.name}{p.kind === 'test' ? ' (cheats)' : ''}</option>)}</optgroup>}
      </select>
    </label>
  );
}

export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <fieldset class="choice"><legend>{label}</legend><div>
      {options.map(([id, text]) => <label key={id} class={id === value ? 'on' : ''}><input type="radio" name={label} checked={id === value} onChange={() => onChange(id)} />{text}</label>)}
    </div></fieldset>
  );
}
