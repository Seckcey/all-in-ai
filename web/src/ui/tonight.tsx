import { computed, signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { billing, outcome, winnerOf, type Stop } from '../../../shared/evening.ts';
import { FIRST_COURSE, resultOf, setOf, stepOf } from '../../../shared/ladder.ts';
import { isRight, lateOn } from '../../../shared/marks.ts';
import { gameName, type MatchSummary } from '../../../shared/protocol.ts';
import { control, controller } from '../control.ts';
import { clock, dollars, loadHabits, oclock, roughly, sizeOf, spent, stops } from '../plan.ts';
import { go, matches as everything, panel, status } from '../state.ts';
import { count, plural } from '../words.ts';
import { Drawer } from './log.tsx';
import { Railway, TrainFront, type Row } from './railway.tsx';
import { narrow } from './size.ts';

const played = computed(() => stops.value.filter(({ entry: { state } }) => state === 'done' || state === 'off').length);
/** A finished evening is still worth a look for a while. */
const FRESH_MS = 12 * 3600_000;
const over = computed(() => status.value?.evening?.over !== false);
const shown = computed(() => stops.value.length > 1 && (!over.value || clock.value - stops.value.at(-1)!.until < FRESH_MS));

/** In the line at the top: how far the evening has got. It opens the timetable. */
export function TonightDoor() {
  if (!shown.value) return null;
  const on = panel.value === 'tonight', { length } = stops.value, at = Math.min(length, played.value + (over.value ? 0 : 1));
  return (
    <button type="button" class="tonight" aria-expanded={on} title="What is on tonight" onClick={() => { panel.value = on ? null : 'tonight'; }}>
      <TrainFront /><span><b>{at} of {length}</b> tonight</span>
    </button>
  );
}

const complaint = signal('');
const send = (path: string) => async () => { complaint.value = ''; try { await control(path); } catch (error) { complaint.value = (error as Error).message; } };

/** Where a climb is, and how it is going. The first Ladder was about beating robots, and the present one is about right answers. */
function climbing(steps: readonly MatchSummary[], now: MatchSummary): string {
  const ladder = now.settings.ladder!, beaten = steps.filter((m) => resultOf(m) === 'won').length, answers = steps.flatMap((m) => m.graded ?? []), late = steps.reduce((n, m) => n + lateOn(m), 0);
  if (ladder.course === FIRST_COURSE) return `, step ${ladder.step} of ${ladder.steps}${beaten ? `, ${plural(beaten, 'robot')} beaten` : ''}`;
  return `, step ${ladder.step} of ${ladder.steps}: ${stepOf(now.settings)!.name}${answers.length ? `. ${answers.filter(isRight).length} of ${answers.length} questions right so far${late ? `, ${late} too late` : ''}` : ''}`;
}

function rowOf({ entry, from }: Stop, mine: boolean): Row {
  const { matches, climb, state } = entry, first = matches[0], now = matches.find((m) => m.status === 'running' || m.status === 'paused') ?? matches.findLast((m) => m.events > 0) ?? first;
  const { ladder, format, pairs, players } = now.settings, over = state === 'done' || state === 'off';
  const winner = winnerOf(entry);
  const sub = climb ? `Card set ${setOf(ladder!)}${state === 'now' ? climbing(matches, now) : ''}`
    : over ? (format === 'final' ? `${gameName(now.settings)}, ${plural(now.handsPlayed, 'hand')}` : sizeOf(now.settings))
    : state === 'now' ? `${sizeOf(now.settings)}. ${format === 'final' ? `Hand ${count(now.handsPlayed + 1)}` : `${now.pairsDone} of ${pairs} played`}`
    : sizeOf(now.settings);
  return {
    id: entry.id, time: state === 'next' ? roughly(from) : oclock(from), state, won: winner !== null,
    players: climb || format === 'temptation' ? [players.A] : winner === 'B' ? [players.B, players.A] : [players.A, players.B],
    title: over ? outcome(entry, everything.value) : billing(entry, everything.value), sub: now.status === 'paused' ? <>{sub}. <em>Paused</em></> : sub,
    ...(now.events > 0 && { open: () => { go('table', now.id); if (!narrow.peek()) panel.value = 'tonight'; } }), ...(mine && state === 'next' && { remove: () => void send(`matches/${first.id}/stop`)() }),
  };
}

/** What is still to come, for the controls. */
export function ComingUp() {
  const next = stops.value.filter(({ entry }) => entry.state === 'next');
  return next.length ? <><Railway rows={next.map((s) => rowOf(s, true))} />{complaint.value && <p class="alert" role="alert">{complaint.value}</p>}<CallOff many={next.length} /></> : null;
}

function CallOff({ many }: { many: number }) {
  const [sure, setSure] = useState(false);
  useEffect(() => { setSure(false); }, [many]);
  if (many < 2) return null;
  return <div class="row"><button type="button" class={sure ? 'danger' : ''} onClick={sure ? () => void send('evening/clear')() : () => setSure(true)} onBlur={() => setSure(false)}>{sure ? `Yes, take all ${many} off` : 'Call off the rest'}</button></div>;
}

/** The programme of the evening, open to everybody. Whoever has the controls can still change it. */
export function Tonight() {
  useEffect(() => { void loadHabits(); }, [played.value]);
  const all = stops.value, mine = controller.value.state === 'open', next = all.filter(({ entry }) => entry.state === 'next').length;
  if (!all.length) return <Drawer title="Tonight"><p class="empty">Nothing is on tonight. Whoever has the controls can put a whole evening together there.</p></Drawer>;
  const start = all[0].from, end = all.at(-1)!.until, done = played.value;
  return (
    <Drawer title="Tonight">
      <div class="timetable">
        <header>
          <b>{over.value ? 'The evening is over' : `${done} of ${all.length} played`}</b>
          <p>{over.value ? `${plural(all.length, 'match', 'matches')}, from ${oclock(start)} to ${oclock(end)}` : `It will probably go on until about ${roughly(end)}. The times still to come are estimates.`}</p>
          {mine && spent.value.paid && <p>{spent.value.dollars.mid ? `The companies will charge about ${dollars(spent.value.dollars.mid)} for tonight${over.value ? '' : ' so far'}.` : 'What it has cost so far is not known, because a price is missing.'}{spent.value.unpriced.length > 0 && spent.value.dollars.mid > 0 && ' One price is missing.'}</p>}
        </header>
        <Railway rows={all.map((s) => rowOf(s, mine))} end={{ time: over.value ? oclock(end) : roughly(end), text: over.value ? 'End of the line' : 'Everything played', reached: over.value }} />
        {mine && next > 0 && <CallOff many={next} />}
        {complaint.value && <p class="alert" role="alert">{complaint.value}</p>}
      </div>
    </Drawer>
  );
}
