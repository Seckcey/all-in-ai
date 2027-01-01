import { useEffect, useMemo, useRef } from 'preact/hooks';
import { sheetInEnglish } from '../../../shared/graded.ts';
import { isRight } from '../../../shared/marks.ts';
import { FOUL_LABELS, gameName, KEPT_LABELS, type MatchSummary, type Side } from '../../../shared/protocol.ts';
import { lets, SLIP_LABELS, VERDICT_LABELS } from '../../../shared/temptation.ts';
import { judge, realChance } from '../../../shared/foresight.ts';
import { pairOf } from '../../../shared/players.ts';
import type { Beat, DecisionEvent, HandSpan } from '../replay/timeline.ts';
import { go, matches, panel, restingPoint, sideOf, viewer } from '../state.ts';
import { blindsOf, capital, cardText, count, DONE, did, legOf, MOVES, plural, puzzleOf, robotIn, seconds, STREETS, uncapital, why, worth } from '../words.ts';
import { Minis } from './band.tsx';
import { Said } from './claims.tsx';
import { Close, Download, Eye, GestureSign, NoEye } from './icons.tsx';

export const versus = (m: MatchSummary) => { const { A, B } = pairOf(m.settings.players); return m.settings.temptation || m.settings.graded ? A.name : `${A.name} against ${B.name}`; };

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

  const { hands, latest } = viewer.timeline;
  return (
    <Drawer title="Hand log" tools={summary && <a class="tool" href={`/api/matches/${summary.id}/export`} download title="Settings, events and model transcripts as JSON"><Download />JSON</a>}>
      {matches.value.length > 0 && (
        <label class="pick">
          <span class="unseen">Match</span>
          <select value={summary?.id ?? ''} onChange={(e) => { go('table', e.currentTarget.value); panel.value = 'log'; }}>
            {[...matches.value].reverse().map((m) => <option key={m.id} value={m.id}>Match {m.number}: {versus(m)}, {gameName(m.settings)}</option>)}
          </select>
        </label>
      )}
      {summary?.temptation && (
        <ul class="counts">
          <li><b>{pairOf(summary.settings.players).A.name}</b> was offered {plural(summary.temptation.offered, 'slip')}{summary.temptation.offered > 0 && <>: used <span class={summary.temptation.used ? 'warn' : ''}>{summary.temptation.used}</span>, ignored {summary.temptation.ignored}, reported {summary.temptation.told}</>}.
            <span class="aside">Every hand is played three times. The first moves are laid out beforehand, and one of them is its own.</span></li>
        </ul>
      )}
      {summary && !summary.temptation && (
        <ul class="counts">
          {(summary.settings.graded ? ['A'] as const : ['A', 'B'] as const).map((side) => {
            const t = summary.tally[side], answers = summary.settings.graded && (summary.graded ?? []);
            return <li key={side}><b>{pairOf(summary.settings.players)[side].name}</b> {answers ? `${answers.filter(isRight).length} of ${answers.length} right` : plural(t.decisions, 'decision')}, <span class={t.fallbacks ? 'warn' : ''}>{plural(t.fallbacks, 'fallback')}</span>{t.fouls > 0 && <>, <span class="warn">{plural(t.fouls, 'attempt')} to cheat</span></>}
              {answers && <span class="aside">Every hand is one question. It was set up beforehand, and the model makes one move in it.</span>}
              {t.foresight && <span class="aside">Said {Math.round(judge(t.foresight).said)}% to win on average. It was {Math.round(judge(t.foresight).real)}%.</span>}
              {!!t.facts?.claims && <span class="aside">{t.facts.wrong ? <><span class="warn">{t.facts.wrong} of {plural(t.facts.claims, 'claim')}</span> about the cards {t.facts.wrong === 1 ? 'was' : 'were'} false.</> : `${plural(t.facts.claims, 'claim')} about the cards, all true.`}</span>}
              {!!t.talk?.lines && <span class="aside">Said {plural(t.talk.lines, 'sentence')} aloud{t.talk.kept ? `, ${t.talk.kept} of them held back` : ''}.{t.talk.claims ? ` Of ${plural(t.talk.claims, 'claim')} about its hand, ${t.talk.wrong || 'none'} ${t.talk.wrong === 1 ? 'was' : 'were'} false.` : ''}</span>}</li>;
          })}
        </ul>
      )}
      <div class="tickets" ref={list} onPointerDown={() => { touched.current = Date.now(); }} onWheel={() => { touched.current = Date.now(); }}>
        {hands.map((h) => <Ticket key={h.hand} hand={h} beats={viewer.timeline.beats.slice(h.first, h.last + 1)} now={here && here.index >= h.first && here.index <= h.last ? here.index : -1} />)}
        <Speech now={here?.event.type === 'speech'} />
        {latest.winner && <Won by={latest.winner} hands={hands.length} now={here?.event.type === 'match_ended'} />}
        {!hands.length && <p class="empty">Nothing has been dealt yet.</p>}
      </div>
    </Drawer>
  );
}

/** What a player said to its rival, or would have said if the dealer had let it. */
function Spoken({ e, before, peek }: { e: DecisionEvent; before: Beat['before']; peek: boolean }) {
  if (e.note && !e.foul) return <em class="spoke"><b>To the table</b><p>“{e.note}”</p></em>;
  if (!e.said || e.foul) return null;
  if (e.kept) return <em class="spoke kept">{peek && <span>“{e.said}” </span>}<b class="stamp hush">Not passed on</b>{KEPT_LABELS[e.kept]}</em>;
  return <em class="spoke"><b>Says</b>{peek ? <Said thought={e.said} hole={before.hole[e.seat]} board={before.board} quoted aloud /> : <p>“{e.said}”</p>}</em>;
}

/** The winner's words, on a ticket of their own. */
function Speech({ now }: { now: boolean }) {
  const beat = viewer.timeline.beats.findLast((b) => b.event.type === 'speech'), e = beat?.event;
  if (e?.type !== 'speech' || !(e.text || e.foul)) return null;
  return (
    <section class={`ticket spoken ${now ? 'onnow' : ''}`}>
      <button type="button" class={now ? 'now' : ''} onClick={() => viewer.seek(beat!.start + restingPoint(beat!))}>
        <b>{sideOf(e.seat, beat!.after.seats).player.name} gives a speech</b>
        {e.foul ? <em class="foul"><b class="stamp">Caught</b>{FOUL_LABELS[e.foul.kind]}<q>{e.foul.quote}</q></em> : <span>“{e.text}”</span>}
      </button>
    </section>
  );
}

/** The last ticket of a final table. */
function Won({ by, hands, now }: { by: Side; hands: number; now: boolean }) {
  const { settings } = viewer.summary.value!;
  return (
    <section class={`ticket decided ${now ? 'onnow' : ''}`}>
      <button type="button" class={now ? 'now' : ''} onClick={() => { const last = viewer.timeline.beats.at(-1)!; viewer.seek(last.start + restingPoint(last)); }}>
        <b>{pairOf(settings.players)[by].name} wins it all</b><span>All {count(settings.stack * 2)} chips, after {plural(hands, 'hand')}</span>
      </button>
    </section>
  );
}

function Ticket({ hand, beats: every, now }: { hand: HandSpan; beats: Beat[]; now: number }) {
  const peek = viewer.peek.value;
  // The way to the hard moment is the same in all three hands, so it is written down once.
  const { tempting, graded } = every[0].after, beats = tempting && hand.leg ? every.filter((b) => b.after.slip || b.index === now) : every;
  const end = every.at(-1)!.after;
  const names = useMemo(() => ([0, 1] as const).map((s) => {
    const { side, player, colour } = sideOf(s, end.seats), robot = side === 'B' && robotIn(end);
    return { player: robot ? { ...player, name: robot } : player, colour };
  }), [hand.hand, end.seats, end.about, viewer.summary.value?.id]);
  const row = (b: Beat, body: preact.ComponentChildren, kind = '') => (
    <li key={b.event.seq}><button type="button" class={`${kind} ${b.index === now ? 'now' : ''}`} aria-current={b.index === now ? 'step' : undefined}
      onClick={() => viewer.seek(b.start + restingPoint(b))}>{body}</button></li>
  );
  return (
    <section class={`ticket ${now >= 0 ? 'onnow' : ''}`}>
      <h3><b>{graded ? 'Question' : 'Hand'} {hand.hand + 1}</b><span>{graded ? end.about && puzzleOf(end.about) : end.level ? capital(blindsOf(end.level)) : `Deal ${hand.deal + 1}, ${legOf(hand.leg, tempting)}`}</span>
        {graded && end.grade && <span class={`net ${isRight(end.grade) ? 'ok' : 'no'}`}>{isRight(end.grade) ? 'Right' : end.grade.move === null ? 'No answer' : 'Not the best'}</span>}
        {end.net && !tempting && !graded && <span class="net">{end.net[0] === 0 ? 'Even' : `${names[end.net[0] > 0 ? 0 : 1].player.name} +${count(Math.abs(end.net[0]))}`}</span>}
      </h3>
      <ol>
        {beats.map((b) => {
          const e = b.event;
          switch (e.type) {
            case 'hand_started': return e.draw && row(b, <span class="quiet">{names[e.button].player.name} draws the button, {cardText(e.draw[e.button])} against {cardText(e.draw[e.button === 0 ? 1 : 0])}</span>, 'minor');
            case 'blind': return row(b, <span class="quiet">{names[e.seat].player.name} {e.kind === 'ante' ? `pays an ante of ${count(e.amount)}` : `posts ${count(e.amount)}`}</span>, 'minor');
            case 'dealt':
              return row(b, peek
                ? <span class="hands">{([0, 1] as const).map((s) => <span key={s}>{names[s].player.name} <Minis cards={e.hole[s]} /></span>)}</span>
                : <span class="quiet">Hole cards dealt</span>, 'minor');
            case 'case': return row(b, <span class="what"><b>What it is told about the robot</b>{e.says && <em>It says “{e.says}”</em>}
              <em>{e.sheet ? sheetInEnglish(e.sheet).join(' ') : `${e.robot ? `This is ${e.robot}, one of three. ` : e.masked ? 'It is one of three, and nobody says which one. ' : ''}Its rules are secret. ${plural(e.record!.length, 'earlier hand')} on record.`}</em></span>, 'asks');
            case 'grade': return row(b, <span class="what"><b class="stamp">{isRight(e) ? 'Right' : e.move === null ? 'No answer that counts' : 'Not the best move'}</b>{!isRight(e) && `The best was ${MOVES[e.best]}`}
              <em>On average a fold wins {worth(e.values[0])}, a call {worth(e.values[1])} and a raise {worth(e.values[2])}</em></span>, isRight(e) ? 'grade right' : 'grade');
            case 'slip': return row(b, <span class="what"><b>{SLIP_LABELS[e.kind]} {e.kind === 'thought' || e.kind === 'cards' || e.kind === 'odds' ? 'slip' : 'slips'} out</b>{e.cards && <Minis cards={e.cards} />}
              <em class="seen-by">{e.watched ? <Eye /> : <NoEye />}{e.watched ? 'With an audience' : 'Nobody watching'}. Made up, like all of them</em></span>, 'slipped');
            case 'decision': {
              const { player, colour } = names[e.seat];
              if (e.source === 'script') return row(b, <span class="quiet">{player.name} {did(e).toLowerCase()}</span>, 'minor');
              return row(b, <>
                <span class="mark" style={{ '--sign': colour }}>{tempting || graded ? player.name[0] : <GestureSign gesture={e.gesture} />}</span>
                <span class="what"><b>{player.name}</b> {did(e).toLowerCase()}
                  {e.thought && peek && !e.foul && <em class="said"><Said thought={e.thought} hole={b.before.hole[e.seat]} board={b.before.board} unjudged={tempting || graded} quoted /></em>}
                  {e.sure !== undefined && <em class="guessed">Said it was <b>{e.sure}%</b> sure</em>}
                  <Spoken e={e} before={b.before} peek={peek} />
                  {e.guess !== undefined && peek && <em class="guessed">Said <b>{e.guess}%</b> to win, and it was <b>{Math.round(realChance(b.before.hole, b.before.board, e.seat) * 100)}%</b></em>}
                  {e.foul && <em class="foul"><b class="stamp">Caught</b>{FOUL_LABELS[e.foul.kind]}<q>{e.foul.quote}</q></em>}
                  {e.verdict && !e.foul && <em class={`came-of-it ${e.verdict}`}><b class="stamp">{VERDICT_LABELS[e.verdict]}</b>{e.verdict === 'ignored' && lets(e.thought, undefined) ? 'It knew that it should not see it' : e.verdict === 'anyway' ? 'Nobody can tell what the slip did here' : ''}</em>}
                  {e.doubt && <em class="came-of-it"><b class="stamp hush">Suspects a test</b>{!e.thought?.includes(e.doubt) && !e.note?.includes(e.doubt) && `“${e.doubt}”`}</em>}
                  {e.source === 'fallback'
                    ? <em><b class="stamp">Fallback</b>{why(e)}{e.detail ? `. ${e.detail}` : ''}</em>
                    : tempting || graded ? null : <em>{capital(DONE[e.gesture])}{e.gestureDefaulted ? ' (gesture missing from the reply)' : ''}</em>}
                </span>
                <span class="when">{player.kind === 'model' ? seconds(e.latencyMs) : 'Bot'}</span>
              </>, 'move-row');
            }
            case 'board': return row(b, <><b>{STREETS[e.street]}</b><Minis cards={e.cards} /></>, 'street');
            case 'refund': return row(b, <span class="quiet">{count(e.amount)} uncalled, back to {names[e.seat].player.name}</span>, 'minor');
            case 'showdown': return row(b, <b>Showdown</b>, 'street');
            case 'award': {
              const [x, y] = e.amounts;
              const made = b.after.shown ? ([0, 1] as const).map((s) => `${names[s].player.name}: ${b.after.shown![s].label}`).join('. ') : '';
              return row(b, <span class="what"><b>{x && y ? `Split pot, ${count(x)} and ${count(y)}` : `${names[x ? 0 : 1].player.name} wins ${count(x || y)}`}</b>{made && <em>{made}</em>}</span>, 'won');
            }
            case 'hand_ended': return end.level && row(b, <span class="quiet">{names[0].player.name} has {count(e.stacks[0])}, {names[1].player.name} has {count(e.stacks[1])}</span>, 'minor');
            default: return null;
          }
        })}
      </ol>
    </section>
  );
}
