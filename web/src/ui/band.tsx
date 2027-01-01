import { computed, signal } from '@preact/signals';
import { useRef } from 'preact/hooks';
import type { Card } from '../../../shared/cards.ts';
import { soFar } from '../../../shared/evaluate.ts';
import { odds, type Odds } from '../../../shared/odds.ts';
import { legsOf, type PlayerInfo, type Seat } from '../../../shared/protocol.ts';
import { explains, remark } from '../commentator.ts';
import { said, type Table } from '../replay/timeline.ts';
import { sideOf, status, viewer } from '../state.ts';
import { board, brief, capital, cardText, count, DONE, did, NOW, percents, robotIn, seconds, why } from '../words.ts';
import { fit, Flaps } from './flaps.tsx';
import { Cards, Check, GestureSign, Left, Link, Mic, Next, Pause, Play, Previous, Right, Swap } from './icons.tsx';
import { Journey, LineMap } from './linemap.tsx';
import { narrow, useWidth } from './size.ts';

/** The table as the audience sees it: chips have not moved while a player is still making their gesture. */
export const seen = computed<Table>(() => {
  const beat = viewer.beat.value;
  if (!beat) return viewer.table.value;
  if (viewer.acting.value) return beat.after;
  // Everybody has chips by the time the button is drawn, but no hand has begun.
  return beat.event.type === 'hand_started' ? { ...beat.after, hand: -1 } : beat.before;
});

/**
 * How likely each player is to win the hand from here, out of 100, worked out in this browser from the cards that lie
 * open to the audience. It changes when a card has landed. Nobody at the table is told. On a graded step a move is judged by all the
 * cards that the robot could hold, so there the chance with the two that it does hold would only point the wrong way.
 */
export const chances = computed<{ odds: Odds; percent: [string, string] } | null>(() => {
  const beat = viewer.beat.value, table = beat && !viewer.landed.value ? beat.before : seen.value;
  if (!viewer.peek.value || !table.dealt || table.graded || table.folded[0] || table.folded[1] || table.award || table.hole.some((h) => h.length < 2)) return null;
  const now = odds(table.hole, table.board);
  return { odds: now, percent: percents(now) };
});

/** How likely both players say they are to win. A player says so as it starts to move, and nobody but the audience hears it. */
export const guesses = computed<Table['guesses']>(() => {
  const e = viewer.beat.value?.event;
  return e?.type === 'decision' && !viewer.acting.value ? said(seen.value.guesses, e) : seen.value.guesses;
});

const flapName = (seat: Seat, t: Table) => { const { side, player } = sideOf(seat, t.seats); return (side === 'B' && robotIn(t)) || short(player); };
/** The one name that is too long for a board or a phone. */
const short = (player: PlayerInfo) => (player.id === 'baseline' ? 'Baseline' : player.name);

function Departures() {
  const beat = viewer.beat.value;
  const columns = narrow.value ? 24 : 28;
  const waiting = status.value?.engine.stalled && viewer.running.value && viewer.live.value;
  const stuck = status.value?.engine.trouble && viewer.running.value && viewer.live.value;
  const lines = stuck ? { now: ['Play is paused'], last: ['A model is out of reach'] }
    : viewer.waiting.value ? { now: ['Swapped hand in play'], last: ['The result follows'] }
    : waiting ? { now: ['Waiting for the models'], last: ['No PC is running them'] }
    : board(beat, viewer.acting.value, flapName);
  // On a graded step the moves around the question follow each other so fast that whose turn it is would only flicker by.
  const shown = useRef(lines);
  if (!(beat?.after.graded && beat.event.type === 'turn' && beat.event.written)) shown.current = lines;
  return (
    <div class="departures" role="status">
      <span class="which">Now</span><Flaps text={shown.current.now} columns={columns} />
      <span class="which">Last</span><Flaps text={shown.current.last} columns={columns} />
    </div>
  );
}

function Plate({ seat }: { seat: Seat }) {
  const plate = useRef<HTMLElement>(null);
  const tight = useWidth(plate, narrow.peek() ? 186 : 366) < 345;
  const beat = viewer.beat.value;
  const table = seen.value;
  const { side, player, colour } = sideOf(seat, beat?.after.seats ?? table.seats);
  const e = beat?.event;
  const gesturing = e?.type === 'decision' && e.seat === seat && !viewer.acting.value;
  const act = gesturing ? e : table.acts[seat];
  const turn = e?.type === 'turn' && e.seat === seat && !(table.graded && e.written);
  // Where nobody is asked for a gesture there is none to show. Most steps have a longer name than a small plate can hold, so there the robot goes without it.
  const still = table.tempting || table.graded, called = side === 'B' ? (tight ? robotIn(table) : table.about?.robot) : undefined;
  const cards = table.dealt && (viewer.peek.value || table.showdown) ? table.hole[seat] : null;
  const won = table.award && table.award.amounts[seat] > table.award.amounts[seat === 0 ? 1 : 0];
  const beaten = table.winner !== null && table.winner !== side;

  // Two lines: what the player did with chips and cards, and how they carried themselves while doing it.
  const last = act && !gesturing ? did(act) : null;
  let line = table.hand < 0 ? 'Ready to play' : table.button === seat ? 'On the button' : 'In the big blind';
  let manner = '';
  if (act && !gesturing && still) manner = act.source === 'fallback' ? why(act) : act.source === 'script' ? (table.graded ? (side === 'B' ? 'By its rules' : 'Set up beforehand') : 'Laid out beforehand') : `Took ${seconds(act.latencyMs)}`;
  else if (act && !gesturing) manner = act.source === 'fallback' ? why(act) : `${capital(DONE[act.gesture])}${act.source === 'model' ? `${tight ? ',' : ' in'} ${seconds(act.latencyMs)}` : ''}`;
  if (turn) { line = 'Thinking'; if (last) manner = `Last: ${last.toLowerCase()}`; }
  else if (gesturing) { line = still ? 'Makes up its mind' : capital(NOW[e.gesture]); manner = 'About to act'; }
  else if (table.winner) line = beaten ? 'Out of chips' : 'Wins it all';
  else if (table.award) line = won ? `Won ${count(table.award.amounts[seat])}` : table.award.amounts[seat] ? `Split, took ${count(table.award.amounts[seat])}` : table.folded[seat] ? 'Folded' : 'Lost the pot';
  else if (last) line = last;

  return (
    <section ref={plate} class={`plate seat${seat} ${turn || gesturing || (table.winner && !beaten) ? 'on' : ''} ${table.folded[seat] || beaten ? 'out' : ''}`} style={{ '--sign': colour }} aria-label={player.name}>
      <div class="sign" title={act && !still ? capital(DONE[act.gesture]) : undefined}>{act && !still ? <GestureSign gesture={act.gesture} key={act.seq} /> : <span class="dot" />}</div>
      <div class="who">
        <h2 class={(called ?? player.name).length > (table.stacks[seat] > 9999 ? 8 : 9) ? 'long' : ''}><span class="called"><span>{called ?? (narrow.value ? short(player) : player.name)}</span>{(player.kind === 'model' || player.id.startsWith('robot/')) && player.detail !== called && <small>{player.detail}</small>}</span>{table.button === seat && table.hand >= 0 && <abbr class="button" title="Dealer button">D</abbr>}</h2>
        <div class="words">
        <p class="deed">{act && !gesturing && !turn && !table.award && (act.foul ? <b class="stamp">Caught</b> : act.source === 'fallback' && <b class="stamp">Fallback</b>)}{line}</p>
        <p class={`manner ${cards ? 'cards' : ''}`}>{cards ? <CardsLine cards={cards} tight={tight} label={table.shown?.[seat].label ?? soFar(cards, table.board)} /> : manner}</p>
        </div>
      </div>
      <p class="stack"><b class={table.stacks[seat] > 9999 ? 'huge' : table.stacks[seat] > 999 ? 'big' : ''}>{count(table.stacks[seat])}</b> <span>chips</span></p>
    </section>
  );
}

/** A player's own two cards and what they are worth by now. The details of a big hand are left to the log. */
function CardsLine({ cards, label, tight }: { cards: Card[]; label: string; tight: boolean }) {
  return <><Minis cards={cards} /><span class="made">{tight ? brief(label) : label.split(',')[0]}</span></>;
}

export const Minis = ({ cards }: { cards: readonly Card[] }) => <span class="minis">{cards.map((c) => <span key={c} class={`mini ${/[dh]$/.test(c) ? 'red' : ''}`}>{cardText(c)}</span>)}</span>;

const copied = signal(false);
async function copyLink() {
  const url = viewer.moment();
  try { await navigator.clipboard.writeText(url); copied.value = true; setTimeout(() => { copied.value = false; }, 1600); } catch { prompt('Link to this moment', url); }
}

const SPEEDS = [1, 2, 4];

function Transport() {
  const playing = viewer.playing.value;
  return (
    <div class="transport">
      <button type="button" onClick={() => viewer.step(-1)} aria-label="Previous move" title="Previous move (left arrow)"><Previous /></button>
      <button type="button" class="play" onClick={() => viewer.toggle()} aria-label={playing ? 'Pause' : 'Play'} title={`${playing ? 'Pause' : 'Play'} (space)`}>{playing ? <Pause /> : <Play />}</button>
      <button type="button" onClick={() => viewer.step(1)} aria-label="Next move" title="Next move (right arrow)"><Next /></button>
      <button
        type="button" class="speed" title="Playback speed" aria-label={`Playback speed ${viewer.speed.value} times`} disabled={viewer.live.value}
        onClick={() => { viewer.speed.value = SPEEDS[(SPEEDS.indexOf(viewer.speed.value) + 1) % SPEEDS.length]; }}
      >{viewer.speed.value}×</button>
    </div>
  );
}

function HandPicker() {
  const beat = viewer.beat.value;
  void viewer.length.value;
  const hand = beat?.after.hand ?? -1;
  const summary = viewer.summary.value;
  // A final table has as many hands as it takes, so there is no total before it is over.
  const before = viewer.neighbour(-1), after = viewer.neighbour(1);
  const one = viewer.graded.value ? 'Question' : 'Hand';
  const total = summary?.settings.format === 'final' ? (summary.endedAt ? viewer.timeline.hands.length : 0) : summary ? summary.settings.pairs * legsOf(summary.settings.format) : 0;
  return (
    <div class="handpicker">
      <button type="button" disabled={before === null} onClick={() => viewer.toHand(before!)} aria-label={`Previous ${one.toLowerCase()}`}><Left /></button>
      <p><b>{hand < 0 ? 'No hand yet' : `${one} ${hand + 1}`}</b>{total > 0 && <span> of {total}</span>}</p>
      <button type="button" disabled={after === null} onClick={() => viewer.toHand(after!)} aria-label={`Next ${one.toLowerCase()}`}><Right /></button>
    </div>
  );
}

function Extras() {
  const live = status.value?.current != null;
  return (
    <div class="extras">
      <button
        type="button" class="switch" aria-label="Show both hands" aria-pressed={viewer.peek.value} onClick={() => viewer.showCards(!viewer.peek.value)}
        title="Both hands are open to you, never to the players (C)"
      ><Cards /><span>{viewer.peek.value ? 'Hide cards' : 'Show cards'}</span></button>
      {viewer.summary.value?.settings.format === 'paired' && <button
        type="button" class="switch" aria-label="Skip the swapped hands" aria-pressed={viewer.skip.value} onClick={() => viewer.skipSwapped(!viewer.skip.value)}
        title={viewer.skip.value ? 'You see only what the swapped hands came to. They are still played, and they still count (S)' : 'Every deal is played again with the seats swapped. See only what came of it (S)'}
      ><Swap /><span>{viewer.skip.value ? 'Skipping swaps' : 'Skip swaps'}</span></button>}
      <button type="button" class="icon-only" onClick={() => void copyLink()} aria-label="Copy a link to this moment" title="Copy a link to this moment">{copied.value ? <Check /> : <Link />}</button>
      {live && <button type="button" class={`live ${viewer.live.value ? 'on' : ''}`} onClick={() => viewer.goLive()} aria-pressed={viewer.live.value} title="Watch live (L)"><i />Live</button>}
    </div>
  );
}

/** Everything below the window: who is playing, what just happened, and where in the match you are. */
/** What the commentator is saying. It has a line of its own, so that it never covers anything on the table. */
function Caption() {
  const said = remark.value;
  return <p class="caption" aria-live="polite">{said && <span key={`${said.seq} ${said.text}`}><Mic />{said.text}</span>}</p>;
}

export function Band() {
  const told = explains.value;
  return (
    <div class={`band ${told ? 'told' : ''}`}>
      {told && <Caption />}
      <div class="scoreline">
        <Plate seat={0} />
        <Departures />
        <Plate seat={1} />
      </div>
      <div class="line">
        <Transport />
        <div class="maps"><LineMap /><div class="under"><HandPicker /><Journey /></div></div>
        <Extras />
      </div>
    </div>
  );
}

export { fit };
