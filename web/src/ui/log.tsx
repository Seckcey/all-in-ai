import { useEffect, useMemo, useRef } from 'preact/hooks';
import { MODE_LABELS, type MatchSummary, type Side } from '../../../shared/protocol.ts';
import { pairOf } from '../../../shared/players.ts';
import type { Beat, HandSpan } from '../replay/timeline.ts';
import { go, matches, panel, sideOf, viewer } from '../state.ts';
import { cardText, DONE, did, LEGS, plural, seconds, signed, STREETS, why } from '../words.ts';
import { Close, Download, GestureSign } from './icons.tsx';

export const versus = (m: MatchSummary) => { const { A, B } = pairOf(m.settings.players); return `${A.name} against ${B.name}`; };

export function Drawer({ title, children, tools }: { title: string; children: preact.ComponentChildren; tools?: preact.ComponentChildren }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  return (
    <div class="drawer" role="dialog" aria-label={title} tabIndex={-1} ref={root}>
      <header><h2>{title}</h2>{tools}<button type="button" class="shut" onClick={() => { panel.value = null; }} aria-label="Close"><Close /></button></header>
      {children}
    </div>
  );
}

/** Everything that happened, hand by hand. Click a line to go there. */
export function HandLog() {
  const summary = viewer.summary.value;
  void viewer.length.value;
  const list = useRef<HTMLDivElement>(null);
  const touched = useRef(0);
  const here = viewer.beat.value;

  useEffect(() => {
    // Follow the action, unless somebody is reading further up or down.
    const box = list.current, row = box?.querySelector('.now') ?? box?.querySelector('.ticket.onnow h3');
    if (!box || !row || Date.now() - touched.current < 4000) return;
    const seen = box.getBoundingClientRect(), line = row.getBoundingClientRect();
    const by = line.top + line.height / 2 - seen.top - seen.height / 2;
    // The next line is a short glide away. Anything further is a jump.
    const glide = Math.abs(by) < seen.height && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollBy({ top: by, behavior: glide ? 'smooth' : 'instant' });
  }, [here?.index]);

  const hands = viewer.timeline.hands;
  return (
    <Drawer title="Hand log" tools={summary && <a class="tool" href={`/api/matches/${summary.id}/export`} download title="Settings, events and model transcripts as JSON"><Download />JSON</a>}>
      {matches.value.length > 0 && (
        <label class="pick">
          <span class="unseen">Match</span>
          <select value={summary?.id ?? ''} onChange={(e) => { go('table', e.currentTarget.value); panel.value = 'log'; }}>
            {[...matches.value].reverse().map((m) => <option key={m.id} value={m.id}>Match {m.number}: {versus(m)}, {MODE_LABELS[m.settings.mode]}</option>)}
          </select>
        </label>
      )}
      {summary && (
        <ul class="counts">
          {(['A', 'B'] as Side[]).map((side) => {
            const t = summary.tally[side];
            return <li key={side}><b>{pairOf(summary.settings.players)[side].name}</b> {plural(t.decisions, 'decision')}, <span class={t.fallbacks ? 'warn' : ''}>{plural(t.fallbacks, 'fallback')}</span></li>;
          })}
        </ul>
      )}
      <div class="tickets" ref={list} onPointerDown={() => { touched.current = Date.now(); }} onWheel={() => { touched.current = Date.now(); }}>
        {hands.map((h) => <Ticket key={h.hand} hand={h} beats={viewer.timeline.beats.slice(h.first, h.last + 1)} now={here && here.index >= h.first && here.index <= h.last ? here.index : -1} />)}
        {!hands.length && <p class="empty">Nothing has been dealt yet.</p>}
      </div>
    </Drawer>
  );
}

function Ticket({ hand, beats, now }: { hand: HandSpan; beats: Beat[]; now: number }) {
  const peek = viewer.peek.value;
  const reveal = viewer.reveals.value.get(hand.hand);
  const end = beats.at(-1)!.after;
  const names = useMemo(() => ([0, 1] as const).map((s) => sideOf(s, end.seats)), [hand.hand, end.seats, viewer.summary.value?.id]);
  const row = (b: Beat, body: preact.ComponentChildren, kind = '') => (
    <li key={b.event.seq}><button type="button" class={`${kind} ${b.index === now ? 'now' : ''}`} aria-current={b.index === now ? 'step' : undefined}
      onClick={() => viewer.seek(b.start + (b.event.type === 'decision' ? 0.85 : 0.3))}>{body}</button></li>
  );
  return (
    <section class={`ticket ${now >= 0 ? 'onnow' : ''}`}>
      <h3><b>Hand {hand.hand + 1}</b><span>Deal {hand.deal + 1}, {LEGS[hand.leg]}</span>
        {end.net && <span class="net">{end.net[0] === 0 ? 'Even' : `${names[end.net[0] > 0 ? 0 : 1].player.name} ${signed(Math.abs(end.net[0]))}`}</span>}
      </h3>
      <ol>
        {beats.map((b) => {
          const e = b.event;
          switch (e.type) {
            case 'blind': return row(b, <span class="quiet">{names[e.seat].player.name} posts {e.amount}</span>, 'minor');
            case 'dealt':
              return row(b, <span class="quiet">{peek && reveal
                ? names.map(({ player }, s) => `${player.name} ${reveal.hole[s as 0 | 1].map(cardText).join(' ')}`).join(', ')
                : reveal ? 'Hole cards dealt' : 'Hole cards dealt, sealed until the return'}</span>, 'minor');
            case 'decision': {
              const { player, colour } = names[e.seat];
              return row(b, <>
                <span class="mark" style={{ '--sign': colour }}><GestureSign gesture={e.gesture} /></span>
                <span class="what"><b>{player.name}</b> {did(e).toLowerCase()}
                  {e.source === 'fallback'
                    ? <em><b class="stamp">Fallback</b>{why(e)}{e.detail ? `. ${e.detail}` : ''}</em>
                    : <em>{DONE[e.gesture][0].toUpperCase() + DONE[e.gesture].slice(1)}{e.gestureDefaulted ? ' (gesture missing from the reply)' : ''}</em>}
                </span>
                <span class="when">{e.source === 'baseline' ? 'Bot' : seconds(e.latencyMs)}</span>
              </>, 'move-row');
            }
            case 'board': return row(b, <><b>{STREETS[e.street]}</b><span class="cards">{e.cards.map((c) => <span key={c} class={`mini ${/[dh]$/.test(c) ? 'red' : ''}`}>{cardText(c)}</span>)}</span></>, 'street');
            case 'refund': return row(b, <span class="quiet">{e.amount} uncalled, back to {names[e.seat].player.name}</span>, 'minor');
            case 'showdown': return row(b, <><b>Showdown</b>{!reveal && <span class="quiet"> Cards stay sealed until the return</span>}</>, 'street');
            case 'award': {
              const [x, y] = e.amounts;
              const made = reveal?.shown && e.by === 'showdown' ? ([0, 1] as const).map((s) => `${names[s].player.name}: ${reveal.shown![s].label}`).join('. ') : '';
              return row(b, <span class="what"><b>{x && y ? `Split pot, ${x} and ${y}` : `${names[x ? 0 : 1].player.name} wins ${x || y}`}</b>{made && <em>{made}</em>}</span>, 'won');
            }
            default: return null;
          }
        })}
      </ol>
    </section>
  );
}
