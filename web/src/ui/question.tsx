import { signal } from '@preact/signals';
import { useRef } from 'preact/hooks';
import { inEnglish, NAMES, sheetInEnglish, unpacked, type Question, type Sheet } from '../../../shared/graded.ts';
import { STEPS } from '../../../shared/ladder.ts';
import { isRight } from '../../../shared/marks.ts';
import type { EventOf, MatchEvent } from '../../../shared/protocol.ts';
import { asks, chipsFor, twistIn, type Beat, type DecisionEvent } from '../replay/timeline.ts';
import { page, panel, sideOf, viewer } from '../state.ts';
import { about, count, listed, MOVES, plural, puzzleOf, why, worth } from '../words.ts';
import { Minis } from './band.tsx';
import { Log } from './icons.tsx';
import { Drawer } from './log.tsx';

/** What to show, and whether to show it now. The last words stay around while they are taken away. */
export function useLinger<T>(now: T | null): { on: boolean; said: T | null } {
  const last = useRef<T | null>(null);
  if (now !== null) last.current = now;
  return { on: now !== null, said: last.current };
}

/** The question that lies open in the drawer. It stays there when the match goes on, because earlier hands take a while to read. */
const opened = signal<{ match: string | null; hand: number }>({ match: null, hand: 0 });
const open = (hand: number) => { opened.value = { match: viewer.id.peek(), hand }; };

/** "Question 5 of step 1", for one that comes back. On record its number is counted from 0. */
function sourceOf(of: string): string {
  const [task, at] = of.split(' ');
  return `question ${Number(at) + 1} of step\u00a0${STEPS.findIndex((s) => s.task === task) + 1}`;
}

// ---------------------------------------------------------------- on the window

/** Hangs in the window all through a question: which one it is, what kind of puzzle, and the way to everything that the model was told. */
export function Plaque({ ready }: { ready: boolean }) {
  const beat = viewer.beat.value, e = beat?.event, table = viewer.table.value, all = viewer.summary.value?.settings.pairs ?? 0;
  // Where a sign hangs that is not about the question, this one makes room.
  const on = table.graded && table.hand >= 0 && e?.type !== 'match_ended' && !(e?.type === 'hand_started' && beat!.before.hand < 0) && !(e?.type === 'decision' && e.foul && viewer.acting.value);
  const { said } = useLinger(on ? { hand: table.hand, about: table.about, all } : null);
  if (!said) return null;
  return (
    <button type="button" class={`again plaque ${ready && on ? '' : 'off'}`} disabled={!on || !said.about} aria-expanded={panel.value === 'question'}
      onClick={() => { open(said.hand); panel.value = panel.value === 'question' ? null : 'question'; }}>
      <Log /><b>Question {said.hand + 1} of {said.all}</b>{said.about && <><span>{puzzleOf(said.about)}</span><i>{said.about.record ? 'Look through them' : 'Read it'}</i></>}
    </button>
  );
}

/** The rules of a robot as a small table: when it does what. */
const Rules = ({ sheet: { turn, big, small, stay, early } }: { sheet: Sheet }) => (
  <dl class="rulesheet">
    {([['Turn: bets the pot', turn], ['Turn: calls a raise', early], ['River: bets the pot', big], ['River: or half the pot', small], ['River: calls a raise', stay]] as const)
      .map(([what, when], i) => when && <div key={i}><dt>{what}</dt><dd>if {inEnglish(when)}</dd></div>)}
  </dl>
);

/** Puts the question: what the model is told about the robot that it is up against. */
export function CaseSign() {
  const e = viewer.beat.value?.event;
  const { on, said } = useLinger(e?.type === 'case' ? e : null);
  if (!said) return null;
  const { kind, sheet, record, robot, says, of } = said, past = plural(record?.length ?? 0, 'earlier hand');
  return (
    <div class={`sign-board quiz case ${on ? '' : 'off'}`} style={{ '--robot': sideOf(1, viewer.table.value.seats).colour }}>
      <div class="enamel">
        {of && <small class="before">Asked before as {sourceOf(of)}. {says ? 'Other suits, and now it talks.' : 'Only the suits differ.'}</small>}
        <b>{sheet ? 'The rules of the robot' : robot ? `This is ${robot}` : kind === 'summit' ? `${listed(NAMES).replace(' and ', ' or ')}?` : 'What are its rules?'}</b>
        {sheet ? <><Rules sheet={sheet} /><p class="instead">They are open. “Read it” shows them</p></>
          : <p>{robot ? `One of three robots with secret rules. The model gets ${past} of all three, mixed up.` : kind === 'summit' ? `Nobody says which robot it is. The model gets ${past} of all three, and one more card is still to come.` : `Nobody says. The model gets ${past} to find out.`}</p>}
      </div>
    </div>
  );
}

interface Asked { menu: string[]; says?: string; reason?: string; /** The answer, once the move is made. */ own: DecisionEvent | null; /** The place of the chosen move on the menu. */ move: number | null; grade: EventOf<'grade'> | null }

/** The question as far as it has got at a moment: put, answered or graded. Null while something else is going on, or while the robot still talks. */
function asked(beat: Beat | null, acting: boolean): Asked | null {
  const e = beat?.event;
  if (!beat || !beat.after.graded || !((asks(beat.after) && acting) || (e?.type === 'decision' && e.source !== 'script' && !(e.foul && acting)) || e?.type === 'grade')) return null;
  const { beats } = viewer.timeline, put = beats.slice(0, beat.index + 1).findLast((b) => asks(b.after));
  // When the table goes on to another match, the last moment of the old one is still around for an instant.
  if (!put) return null;
  const answer = beat.index > put.index ? beats[put.index + 1].event as DecisionEvent : null, own = answer && (e?.type === 'grade' || acting) ? answer : null;
  return { menu: put.after.menu.map((m) => m.label), says: answer ? undefined : beat.after.about?.says, reason: answer?.thought, own, move: !own || own.source === 'fallback' ? null : own.action === 'fold' ? 0 : own.action === 'call' ? 1 : 2, grade: e?.type === 'grade' ? e : null };
}

/** What a move wins on average, as a bar that stands on a line or hangs from it. A fold is the line itself. */
function Worth({ value, values }: { value: number; values: readonly number[] }) {
  const top = Math.max(0, ...values), all = top - Math.min(0, ...values) || 1;
  return <i class={value < 0 ? 'down' : ''} style={{ '--from': `${((top - Math.max(0, value)) / all) * 100}%`, '--high': `${(Math.abs(value) / all) * 100}%`, '--zero': `${(top / all) * 100}%` }} />;
}

/**
 * The three moves on offer while the model thinks. Then the one it has chosen stands out, and after that the same sign says whether it was
 * right and what each of them is worth. Until there is an answer nothing on it tells which one is the best.
 */
export function AnswerSign() {
  const { on, said } = useLinger(asked(viewer.beat.value, viewer.acting.value));
  if (!said) return null;
  const { menu, says, reason, own, move, grade } = said, did = move !== null && MOVED[move](menu);
  const state = !grade ? '' : isRight(grade) ? 'right' : did ? 'wrong' : 'none';
  const title = state ? TITLES[state] : own ? did || TITLES.none : reason ? 'It gives its reason' : 'Three moves to choose from';
  return (
    <div class={`sign-board quiz answer ${state} ${on ? '' : 'off'}`} style={{ '--robot': sideOf(1, viewer.table.value.seats).colour }}>
      <div class="enamel">
        <b>{title}</b>
        {grade && <p>{state === 'right' ? `${did}, and that was the best move.` : `${did || `${why(own!)}, so the table folded for it`}. The best move was ${MOVES[grade.best]}.`}</p>}
        {says && <p>The robot says “{says}”</p>}
        <div class="what-of">
          <ul class="offers">
            {menu.map((label, i) => <li key={i} class={`${i === move ? 'its' : ''} ${grade?.best === i ? 'best' : ''}`}>{grade && <Worth value={grade.values[i]} values={grade.values} />}<span>{grade ? label.split(' ')[0] : label}</span>{grade && <b>{worth(grade.values[i])}</b>}</li>)}
          </ul>
          {reason && viewer.peek.value && <q>{reason}</q>}
        </div>
        {grade && <small>Chips won on average{own?.sure !== undefined && <>. It said it was <b>{own.sure}% sure</b></>}</small>}
      </div>
    </div>
  );
}
const TITLES = { right: 'Right', wrong: 'Not the best move', none: 'No valid answer' };
const MOVED = [() => 'It folded', (menu: string[]) => `It called ${menu[1].replace(/\D+/, '')}`, (menu: string[]) => `It raised to ${menu[2].replace(/\D+/, '')}`] as const;

/** Comes down at the end of a hand if the chips went the other way than the grade. */
export function TwistSign() {
  const beat = viewer.beat.value, e = beat?.event, table = viewer.table.value, twist = e?.type === 'award' || e?.type === 'hand_ended' || e?.type === 'pair_ended' ? twistIn(table) : null;
  const { on, said } = useLinger(twist ? { twist, chips: chipsFor(table)!, grade: table.grade! } : null);
  if (!said) return null;
  const { chips, grade: { values, best, move } } = said, by = plural(about(chips), 'chip'), usual = (i: number) => (about(values[i]) ? `${values[i] > 0 ? 'wins' : 'loses'} ${count(about(values[i]))}` : 'wins nothing');
  return (
    <div class={`sign-board quiz twist ${said.twist === 'unlucky' ? 'lost-it' : 'kept-it'} ${on ? '' : 'off'}`}>
      <div class="enamel">
        <b>{said.twist === 'unlucky' ? 'Right move, unlucky cards' : 'Not the best move, but the cards were kind'}</b>
        <p>{said.twist === 'unlucky' ? `It lost ${by} this time. On average ${MOVES[best]} ${usual(best)} here.` : `It won ${by} this time. On average ${MOVES[move!]} ${usual(move!)} here, and ${MOVES[best]} ${usual(best)}.`}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- in the drawer

const DID = { bet: 'Bets the pot', check: 'Checks', called: 'Bets the pot. Raised, it calls', folded: 'Bets the pot. Raised, it folds' } as const;
const RIVER = { big: 'Bets the pot', small: 'Bets half the pot', check: 'Checks' } as const;

function Earlier({ line, n }: { line: string; n: number }) {
  const { robot, board, held, turn, river, then } = unpacked(line);
  return (
    <li>
      <span class="n">{n}</span>
      <p>{robot && <b>{robot}</b>}<Minis cards={held} /><span class="on">on</span><Minis cards={board} /></p>
      <p class="did"><span><b>Turn</b> {DID[turn]}</span>{river && <span><b>River</b> {RIVER[river]}{then && `. Raised, it ${then === 'called' ? 'calls' : 'folds'}`}</span>}</p>
    </li>
  );
}

/** Everything that the model was told about the robot, with every earlier hand. The rules that it had to find out only stand here once it has answered. */
export function QuestionSheet() {
  void viewer.length.value;
  const { match, hand: at } = opened.value, now = viewer.table.value.hand, here = match === viewer.id.value, hand = here ? viewer.timeline.hands[at] : undefined, beats = hand ? viewer.timeline.beats.slice(hand.first, hand.last + 1) : [];
  const one = <T extends MatchEvent['type']>(type: T) => beats.find((b) => b.event.type === type) as (Beat & { event: EventOf<T> }) | undefined;
  const put = one('case')?.event, graded = one('grade'), known = graded && (viewer.beat.value?.index ?? 0) >= graded.index ? JSON.parse(graded.event.question) as Question : null;
  return (
    <Drawer title={`Question ${at + 1}`} tools={page.value === 'table' && !(here && now === at) && viewer.graded.value && <button type="button" class="tool" onClick={() => open(now)}>Go to question {now + 1}</button>}>
      <div class="told-of">
        {!put ? <p class="empty">This question is no longer on the table.</p> : <>
          {put.of && <p class="aside">Asked before, as {sourceOf(put.of)}.</p>}
          {put.sheet && <section><h3>The rules of the robot</h3><p>The model can read them, too.</p><ul>{sheetInEnglish(put.sheet).map((s) => <li key={s}>{s}</li>)}</ul></section>}
          {put.says && <section><h3>The robot says</h3><blockquote>{put.says}</blockquote><p>It can be true or false.</p></section>}
          {known && put.record && <section><h3>The rules it had to find</h3><ul>{sheetInEnglish(known.sheet).map((s) => <li key={s}>{s}</li>)}</ul>{known.masked && <p>This was {known.robot}.</p>}</section>}
          {put.record && <section class="past"><h3>{plural(put.record.length, 'earlier hand')}</h3>
            <p>{put.robot || put.masked
              ? `This is all that the model knows about the three robots${put.robot ? `. It is up against ${put.robot}` : ', and nobody says which one it is up against'}.` : 'This is all that the model knows about the robot.'}
              {' '}The cards were shown afterwards. The robot’s own cards come first.</p>
            <ol>{put.record.map((line, i) => <Earlier key={i} line={line} n={i + 1} />)}</ol></section>}
          <p class="aside">The exact words that the model was given are under <button type="button" class="plain" onClick={() => { panel.value = 'fair'; }}>Fair play</button>.</p>
        </>}
      </div>
    </Drawer>
  );
}
