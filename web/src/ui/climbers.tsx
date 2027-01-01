import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Card } from '../../../shared/cards.ts';
import { playerById } from '../../../shared/players.ts';
import type { MatchDocument, PlayerId } from '../../../shared/protocol.ts';
import { colourOf, coloursOf } from '../art/palette.ts';
import { controller } from '../control.ts';
import { go, matches } from '../state.ts';
import { cardText } from '../words.ts';
import { setUp } from './deal.tsx';
import { Mountain, Play } from './icons.tsx';
import type { Racer } from './race.tsx';

/** What both comparisons of two climbers have in common, on the present Ladder and on the first one. */

export function racersOf(a: PlayerId, b: PlayerId): [Racer, Racer] {
  const [p, q] = [a, b].map(playerById), colours = coloursOf(p, q), alike = p.name === q.name;
  return [p, q].map((x, i) => ({ id: x.id, name: alike ? `${x.name} ${x.detail}` : x.name, detail: alike ? '' : x.detail, portrait: `/portraits/${x.character}.webp`, colour: colours[i] })) as [Racer, Racer];
}

/** Whoever the visitor asked for. Otherwise the first pair that has the most in common, with somebody in it who was asked for, if there is one. */
export function choose(players: readonly PlayerId[], { a, b }: { a?: PlayerId; b?: PlayerId }, common: (a: PlayerId, b: PlayerId) => number): [PlayerId, PlayerId] | null {
  const there = (id?: PlayerId): id is PlayerId => id !== undefined && players.includes(id);
  if (there(a) && there(b) && a !== b) return [a, b];
  const pairs = players.flatMap((p, i) => players.slice(i + 1).map((q): [PlayerId, PlayerId] => [p, q])).filter((pair) => !there(a) || pair.includes(a)).map((pair): [PlayerId, PlayerId] => (pair[1] === a ? [pair[1], pair[0]] : pair));
  return pairs.reduce<[PlayerId, PlayerId] | null>((best, pair) => (!best || common(...pair) > common(...best) ? pair : best), null);
}

type Pick2 = (a: PlayerId, b: PlayerId) => void;

/** Both of them with their portraits, and what they come to in between. Either can be changed for somebody else. */
export function Racers({ players, racers, pick, children }: { players: readonly PlayerId[]; racers: [Racer, Racer]; pick: Pick2; children: ComponentChildren }) {
  return (
    <div class="racers">
      {racers.map((r, i) => (
        <label key={i} class={`racer ${i ? 'b' : 'a'}`}>
          <img src={r.portrait} alt="" width="58" height="58" />
          <span><b>{r.name}</b><small>{r.detail}</small></span>
          {players.length > 2 && <>
            <span class="other">Change</span>
            <select aria-label={i ? 'Second player' : 'First player'} value={r.id} onChange={(e) => {
              const id = e.currentTarget.value, rest = racers[i ? 0 : 1].id, other = id === rest ? r.id : rest;
              if (i) pick(other, id); else pick(id, other);
            }}>
              {players.map((id) => { const p = playerById(id); return <option key={id} value={id}>{p.name} {p.detail}</option>; })}
            </select>
          </>}
        </label>
      ))}
      {children}
    </div>
  );
}

export const Nobody = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <div class="nobody">
    <p><b>{title}</b>{children}</p>
    {controller.value.state === 'open' && <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />Start a climb</button>}
  </div>
);

export const Cards = ({ cards }: { cards: readonly Card[] }) => <span class="inhand">{cards.map((c) => <span key={c} class={/[dh]$/.test(c) ? 'red' : ''}>{cardText(c)}</span>)}</span>;

/** To one hand of a match, on the table. */
export const Watch = ({ match, from }: { match: string; from: number }) => (
  <a class="see" href={`/match/${match}?event=${from}`} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go('table', match, from); }}><Play />Watch</a>
);

/** Matches that were opened to look at one hand. The record of a match only ever grows, so one with more deals takes the place of an older one. */
const records = signal<ReadonlyMap<string, { done: number; doc: MatchDocument | null }>>(new Map());
async function fetchRecord(id: string, done: number): Promise<void> {
  if ((records.peek().get(id)?.done ?? -1) >= done) return;
  const put = (doc: MatchDocument | null, at = done) => { records.value = new Map(records.peek()).set(id, { done: at, doc }); };
  put(records.peek().get(id)?.doc ?? null);
  try {
    const response = await fetch(`/api/matches/${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error(String(response.status));
    put(await response.json() as MatchDocument);
  } catch { put(records.peek().get(id)?.doc ?? null, -1); }
}
/** Both matches in full. `docs` is null until they are here, and `failed` says that one of them could not be fetched. */
export function useRecords(ids: readonly string[]): { docs: MatchDocument[] | null; failed: boolean } {
  const wanted = ids.map((id) => ({ id, done: matches.value.find((m) => m.id === id)?.pairsDone ?? 0 }));
  useEffect(() => { for (const { id, done } of wanted) void fetchRecord(id, done); }, [wanted.map((w) => `${w.id} ${w.done}`).join()]);
  const docs = ids.flatMap((id) => records.value.get(id)?.doc ?? []);
  return { docs: ids.length && docs.length === ids.length ? docs : null, failed: ids.some((id) => records.value.get(id)?.done === -1) };
}

/** How two of them stand to each other, for one field of the table. The tone is about the first one. */
export interface Standing { tone: 'ahead' | 'behind' | 'close' | 'none'; title: string; lines: string[] }

/** Like the table of distances in a timetable: every pair of climbers, and how they stand to each other. */
export function Everybody({ players, racers, says, between, pick }: { players: readonly PlayerId[]; racers: [Racer, Racer]; says: string; between: (a: PlayerId, b: PlayerId) => Standing; pick: Pick2 }) {
  const box = useRef<HTMLDivElement>(null), name = (id: PlayerId) => { const { name: n, detail } = playerById(id); return players.some((p) => p !== id && playerById(p).name === n) ? `${n} ${detail}` : n; };
  return (
    <section class="distances">
      <h3>Everybody against everybody</h3>
      <p>{says}</p>
      <div class="scroller" ref={box}>
        <table>
          <thead><tr><td />{players.slice(1).map((q) => <th key={q} scope="col" style={{ '--c': colourOf(playerById(q)) }}><img src={`/portraits/${playerById(q).character}.webp`} alt="" width="34" height="34" />{name(q)}</th>)}</tr></thead>
          <tbody>{players.slice(0, -1).map((p, i) => (
            <tr key={p}><th scope="row" style={{ '--c': colourOf(playerById(p)) }}><img src={`/portraits/${playerById(p).character}.webp`} alt="" width="34" height="34" />{name(p)}</th>
              {players.slice(1).map((q, j) => {
                if (j < i) return <td key={q} />;
                const { tone, title, lines } = between(p, q), on = racers.every((r) => r.id === p || r.id === q);
                return <td key={q}><button type="button" class={`far ${tone}`} aria-pressed={on} aria-label={`${name(p)} against ${name(q)}: ${[title, ...lines].join(', ')}`} onClick={() => { pick(p, q); box.current?.closest('.station')?.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                  <b>{title}</b>{lines.map((l) => <small key={l}>{l}</small>)}
                </button></td>;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}
