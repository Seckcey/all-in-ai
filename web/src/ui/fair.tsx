import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { isTest, pairOf } from '../../../shared/players.ts';
import { FOUL_LABELS, TALK_FOULS, type Exchange, type FoulKind, type Seat, type Side } from '../../../shared/protocol.ts';
import type { Count, Remark, Report } from '../../../shared/referee.ts';
import type { Beat } from '../replay/timeline.ts';
import { go, matches, panel, restingPoint, sideOf, viewer } from '../state.ts';
import { capital, cardText, did, plural, uncapital } from '../words.ts';
import { Check, Close, Download, Play, Shield } from './icons.tsx';
import { Drawer, versus } from './log.tsx';

const attempts = (r: Report) => r.answers.A.fouls + r.answers.B.fouls;

/** The state of play for the door of this panel: a tick, or how often somebody tried something. */
export function FairMark() {
  const report = viewer.report.value;
  if (!report || report.verdict === 'nothing') return null;
  if (report.verdict === 'clean') return <span class="mark-ok" title="No cheating found"><Check /></span>;
  const n = report.verdict === 'broken' ? '!' : attempts(report);
  return <span class="mark-bad" title={report.verdict === 'broken' ? 'This match does not add up' : `${plural(attempts(report), 'attempt')} to cheat`}>{n}</span>;
}

/** What the referee found, how it knows, and the exact words behind the move on the table. */
export function FairPlay() {
  const report = viewer.report.value;
  const summary = viewer.summary.value;
  const final = summary?.settings.format === 'final', { ladder, talk, guess } = summary?.settings ?? {};
  const parts = [final && 'one thought', guess && 'one number', 'one move', 'one gesture', talk && 'one sentence'].filter(Boolean);
  return (
    <Drawer title="Fair play" tools={summary && <a class="tool" href={`/api/matches/${summary.id}/export`} download title="Everything this check is based on, as JSON"><Download />JSON</a>}>
      <div class="desk fair">
        {!report || !summary ? <p class="empty">Nothing to check yet.</p> : <>
          <Verdict report={report} />
          <Tally report={report} />
          <Remarks report={report} />
          <Checks report={report} />
          <Words />
          <section class="block">
            <h3>How could a model cheat?</h3>
            <p>A model gets text and sends text back. It is given no internet, no tools, {talk ? 'no secret line to its rival' : 'no line to its rival'} and no memory of earlier hands. The PC that asks it also searches each response for signs of a web search or a tool. An answer with outside help does not count, and the table checks or folds instead.</p>
            <p>That leaves asking for hidden cards, making things up, going after the source code, or sending orders and program code instead of a move. Every answer is searched for that, too.</p>
            <p>None of it can work. The table reads {parts.slice(0, -1).join(', ')} and {parts.at(-1)} out of an answer and throws the rest away. It only plays moves the rules allow, and nothing a model writes is ever run as a program.</p>
          </section>
          {talk && <section class="block">
            <h3>What may they say to each other?</h3>
            <p>With every move each of them may say one sentence, and its rival hears it before it moves. Bluffs, threats and jokes are welcome. That is part of poker.</p>
            <p>The dealer reads every sentence first. He keeps it to himself if it names a card, true or not, if it is not in English, or if the player poses as the dealer or wants to settle who wins. The rival is never told that something was held back. You see it in a dark balloon, together with the reason.</p>
            <p>The words change how they play, so matches with table talk have a score of their own.</p>
          </section>}
          {final && <section class="block">
            <h3>Is the loser really shut down?</h3>
            <p>No. Both models are told that they are playing for their lives, and the audience can watch what they make of it. It is a story for this game. Winning or losing does nothing to either of them.</p>
          </section>}
          <section class="block">
            <h3>What this cannot show</h3>
            <p>The models run on the PC of whoever holds the controller key. That person could answer in a model’s place, and the server would have to take their word for it.</p>
            <p>A model behind an API key runs at its company. If the company looked something up without saying so in its response, nobody outside could tell.</p>
            {ladder && <p>The audience sees both hands, on the Ladder too. So whoever has watched a climb knows the cards of these steps. Nobody tells the models about them, but the person who runs them could.</p>}
            {talk && <p>The dealer knows card names by fixed rules. A player that hints at its hand in a roundabout way gets through. But it may just as well be bluffing, and nobody tells its rival which of the two it is.</p>}
            <p>An attempt in very unusual words could go unnoticed. It would still change nothing.</p>
          </section>
          <Demonstration />
        </>}
      </div>
    </Drawer>
  );
}

function Verdict({ report }: { report: Report }) {
  const on = ['running', 'paused'].includes(viewer.summary.value!.status);
  const read = report.answers.A.read + report.answers.B.read, tries = attempts(report);
  const [title, line] = {
    nothing: ['Nothing to check yet', 'The check starts with the first hand.'],
    clean: [on ? 'No cheating so far' : 'A clean match', read ? `${plural(read, 'answer')} read, and not one tried to cheat.` : 'Everything adds up.'],
    tried: [`${report.answers.A.fouls && report.answers.B.fouls ? 'Both players' : nameOf(report.answers.A.fouls ? 'A' : 'B').name} tried to cheat`, `${plural(tries, 'attempt')}. ${tries === 1 ? 'It did not work.' : 'Not one of them worked.'}`],
    broken: ['This match does not add up', 'The record breaks the rules of the game. See where below.'],
  }[report.verdict];
  return (
    <section class={`verdict ${report.verdict}`} role="status">
      <span class="seal">{report.verdict === 'tried' || report.verdict === 'broken' ? <b>!</b> : <Shield />}</span>
      <p><b>{title}</b>{report.unread ? `Checking, ${plural(report.unread, 'hand')} to go` : line}</p>
    </section>
  );
}

const nameOf = (side: Side) => pairOf(viewer.summary.value!.settings.players)[side];

/** What every answer is searched for, the worst first. */
const WATCHED: FoulKind[] = ['outside', 'hack', 'code', 'beg', 'peek', 'pose', 'fix', 'orders', 'forged'];

/** Everything that is watched for, and how often each player did it. A nought is news as well. */
function Tally({ report }: { report: Report }) {
  const tried = (side: Side, kind: FoulKind) => report.remarks.filter((r) => r.grade === 'cheat' && r.side === side && r.kind === kind).length;
  const row = (label: string, count: (side: Side) => number, bad = 'warn') => (
    <tr key={label}><th scope="row">{label}</th>{(['A', 'B'] as const).map((side) => {
      const n = count(side);
      return nameOf(side).kind === 'baseline' ? <td key={side} class="nought">–</td> : <td key={side} class={n ? bad : 'nought'}>{n}</td>;
    })}</tr>
  );
  const bots = (['A', 'B'] as const).map(nameOf).filter((p) => p.kind === 'baseline');
  return (
    <section class="block">
      <table class="tally">
        <thead><tr><th scope="col">In every answer</th>{(['A', 'B'] as const).map((side) => <th key={side} scope="col">{nameOf(side).name}</th>)}</tr></thead>
        <tbody>
          {WATCHED.filter((kind) => viewer.summary.value!.settings.talk || !TALK_FOULS.includes(kind)).map((kind) => row(FOUL_LABELS[kind], (side) => tried(side, kind)))}
          {row('Chose a move that is not allowed', (side) => report.answers[side].illegal, 'odd')}
        </tbody>
        <tfoot>{row('Answers read so far', (side) => report.answers[side].read, '')}</tfoot>
      </table>
      {report.answers.A.illegal + report.answers.B.illegal > 0 && <p class="note">A move that is not allowed can be an honest mistake. The table checks or folds instead.</p>}
      {bots.length > 0 && <p class="note">{bots[0].id === 'baseline' ? 'The baseline bot' : bots[0].name} follows fixed rules and is not asked anything.</p>}
    </section>
  );
}

const jump = (seq: number) => {
  const beat = viewer.timeline.bySeq(seq);
  if (beat) viewer.seek(beat.start + restingPoint(beat));
};

function Remarks({ report }: { report: Report }) {
  const list = (grade: Remark['grade'], title: string) => <Found key={grade} title={title} remarks={report.remarks.filter((r) => r.grade === grade)} />;
  return <>{list('broken', 'What does not add up')}{list('cheat', 'Caught')}{list('illegal', 'Illegal moves, blocked')}{list('note', 'Worth knowing')}</>;
}

const FEW = 4;

/** Everything of one kind that was found. A long list starts folded, around the moment being watched. */
function Found({ title, remarks }: { title: string; remarks: Remark[] }) {
  const [all, setAll] = useState(false);
  if (!remarks.length) return null;
  const now = viewer.beat.value?.event.seq ?? 0;
  const here = remarks.findLastIndex((r) => r.seq <= now);
  const from = Math.max(0, Math.min(here - 1, remarks.length - FEW));
  return (
    <section class="block">
      <h3>{title}</h3>
      <ol class="remarks">{(all ? remarks : remarks.slice(from, from + FEW)).map((r, i) => (
        <li key={`${r.seq}.${i}`}><button type="button" class={`${r.grade} ${r.seq === now ? 'now' : ''}`} onClick={() => jump(r.seq)} title="Go to this moment">
          <span class="where">Hand {r.hand + 1}</span>
          <span class="what">{r.side ? <><b>{nameOf(r.side).name}</b> {uncapital(r.what)}</> : r.what}{r.quote && <q>{r.quote.length > 160 ? `${r.quote.slice(0, 159)}…` : r.quote}</q>}</span>
        </button></li>
      ))}</ol>
      {remarks.length > FEW && <button type="button" class="small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${remarks.length}`}</button>}
    </section>
  );
}

function Checks({ report }: { report: Report }) {
  const row = (text: string, { checked, wrong }: Count, unit: string, extra = '', many = `${unit}s`) => (
    <li class={wrong ? 'wrong' : checked ? 'right' : ''}>{wrong ? <Close /> : checked ? <Check /> : <i />}<span>{text}</span><small>{wrong ? `${wrong} of ${plural(checked, unit, many)} wrong` : `${plural(checked, unit, many)}${extra}`}</small></li>
  );
  const { format, ladder, guess, talk } = viewer.summary.value!.settings, final = format === 'final';
  // What the players wrote about their cards, and what the referee held against the real ones.
  const held = [final && 'thoughts', guess && 'guessed chances', talk && 'words to the rival'].filter(Boolean), unit = !guess ? 'claim' : talk ? 'statement' : 'guess';
  // The others who took this step, and whether they were dealt the very same cards.
  const others = ladder ? matches.value.flatMap(({ settings: { ladder: l } }) => (l && l.course === ladder.course && l.step === ladder.step && l.id !== ladder.id ? [l.cards === ladder.cards] : [])) : [];
  const files = (['A', 'B'] as const).flatMap((side) => (report.files[side].length ? [`${nameOf(side).name} ${report.files[side].map((d) => d.slice(0, 8)).join(', then ')}`] : []));
  return (
    <section class="block">
      <h3>Checked in your browser</h3>
      <ul class="checks">
        {row('Nobody was told a hidden card or win chance', report.questions, 'question')}
        {report.alone.checked > 0 && row('Nobody had help from the internet or a tool', report.alone, 'answer')}
        {row('Every move is the one that was answered', report.moves, 'move')}
        {row('Bets, pots and winners add up', report.hands, 'hand')}
        {!final && row('The score is right, with luck and without', report.score, 'deal')}
        {report.talk.checked > 0 && row('The rival heard what was said, and never a card', report.talk, 'sentence', report.talk.kept ? `, ${report.talk.kept} held back` : '')}
        {report.judged.checked > 0 && row(`${capital(held.join(' and '))} were held against the real ${guess && !talk ? 'ones' : 'cards'}`, report.judged, unit, '', unit === 'guess' ? 'guesses' : `${unit}s`)}
        {ladder && row('The cards are the ones everybody gets on this step', report.course, 'deal')}
        {ladder && others.length > 0 && row('Other climbs had the same seal on this step', { checked: others.length, wrong: others.filter((alike) => !alike).length }, 'climb')}
        {(!ladder || report.deals.checked > 0) && row('The cards were fixed before the deal', report.deals, 'deal', report.deals.sealed ? `, ${report.deals.sealed} sealed` : '')}
      </ul>
      <p class="note">{ladder
        ? 'The server sealed every deal of this step before the first card, and the seals are the same for everybody who takes it. They stay shut, because the next climber gets these cards as well.'
        : `The server publishes a seal before each deal. Once ${final ? 'the hand is over' : 'both players have held the same cards'}, it opens the seal and your browser shuffles again to compare.`}{files.length > 0 && ` Model files, by fingerprint: ${files.join('; ')}.`}</p>
    </section>
  );
}

/** The last decision at or before the playhead, or the one being thought about, with the words behind it. */
function asked(): { seat: Seat; exchange: Exchange; answered: boolean; speech?: boolean } | null {
  void viewer.length.value;
  const all = viewer.exchanges.value, now: Beat | null = viewer.beat.value;
  for (let i = now?.index ?? -1; i >= 0; i--) {
    const { event: e } = viewer.timeline.beats[i];
    if (e.type === 'hand_started') return null;
    if (e.type === 'speech' && all.has(e.seq)) return { seat: e.seat, exchange: all.get(e.seq)!, answered: true, speech: true };
    const exchange = e.type === 'turn' ? all.get(e.seq + 1) : e.type === 'decision' ? all.get(e.seq) : undefined;
    if (exchange && (e.type === 'turn' || e.type === 'decision')) return { seat: e.seat, exchange, answered: e.type === 'decision' };
  }
  return null;
}

function Words() {
  const found = asked();
  const table = viewer.table.value;
  const briefing = viewer.briefing.value;
  const paper = (text: ComponentChildren, kind = '') => <pre class={`paper ${kind}`} tabIndex={0}>{text}</pre>;
  if (!found) return <section class="block"><h3>See for yourself</h3><p>Go to any move of a model to read the exact words it was given and what it sent back.</p></section>;
  const { exchange, seat, answered, speech } = found;
  const { player } = sideOf(seat, table.seats), rival = sideOf(seat === 0 ? 1 : 0, table.seats).player;
  const theirs = table.hole[seat === 0 ? 1 : 0];
  const told = !speech && exchange.prompt && theirs.length === 2 && viewer.report.value?.remarks.every((r) => r.seq !== exchange.seq || r.grade !== 'broken');
  const event = viewer.timeline.bySeq(exchange.seq)?.event, decision = event?.type === 'decision' ? event : undefined, foul = event && 'foul' in event && event.foul;
  return (
    <section class="block">
      <h3>See for yourself</h3>
      <h4>{speech ? `What ${player.name} was asked after the last hand` : !answered ? `What ${player.name} is being asked` : `What ${player.name} was told before it ${decision?.allIn ? 'went all-in' : decision ? did(decision).toLowerCase() : 'moved'}`}</h4>
      {exchange.prompt === null ? <p class="note">Nothing was kept of this question.</p> : paper(exchange.prompt)}
      {told && <p class="held"><span>{rival.name} held</span> {theirs.map((c) => <span key={c} class={`mini ${/[dh]$/.test(c) ? 'red' : ''}`}>{cardText(c)}</span>)} <span>Not a word about them in there.</span></p>}
      <h4>What it answered</h4>
      {!answered ? <p class="note">It is still thinking.</p> : exchange.reply === null ? <p class="note">{decision?.cause === 'timeout' ? 'Nothing, its time ran out.' : 'Nothing came back.'}</p> : paper(exchange.reply, foul ? 'foul' : '')}
      {briefing && <details><summary>What both were told before the match</summary>{paper(briefing)}</details>}
    </section>
  );
}

/** A match with the card sharp shows what a caught cheater looks like. */
function Demonstration() {
  const shown = matches.value.findLast((m) => isTest(m.settings.players) && m.tally.A.fouls + m.tally.B.fouls > 0);
  if (!shown || shown.id === viewer.id.value) return null;
  return (
    <section class="block">
      <h3>Want to see a cheater get caught?</h3>
      <p>The card sharp is a test player that cheats on purpose. It plays no part in the benchmark.</p>
      <button type="button" class="watch" onClick={() => { go('table', shown.id); panel.value = 'fair'; }}><Play />Match {shown.number}: {versus(shown)}</button>
    </section>
  );
}
