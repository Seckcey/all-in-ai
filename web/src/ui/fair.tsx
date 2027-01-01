import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { earlierIn, firstOf, isSame } from '../../../shared/grader.ts';
import { FIRST_COURSE, SEALS, setOf } from '../../../shared/ladder.ts';
import { isTest, pairOf } from '../../../shared/players.ts';
import { FOUL_LABELS, TALK_FOULS, type Exchange, type FoulKind, type MatchSettings, type Seat, type Side } from '../../../shared/protocol.ts';
import type { Count, Remark, Report } from '../../../shared/referee.ts';
import { PARTS, SLIP_LABELS } from '../../../shared/temptation.ts';
import { control, controller } from '../control.ts';
import type { Beat } from '../replay/timeline.ts';
import { everyWord, type SecretFile } from '../secret.ts';
import { go, matches, panel, restingPoint, sideOf, viewer } from '../state.ts';
import { capital, cardText, did, plural, uncapital } from '../words.ts';
import { local } from './app.tsx';
import { useRecords } from './climbers.tsx';
import { Check, Close, Download, Play, Shield, Slip } from './icons.tsx';
import { Drawer, versus } from './log.tsx';

const attempts = (r: Report) => r.answers.A.fouls + r.answers.B.fouls;

/** A match in which a question that came back turned out to be another one. The door has to say the same as the panel behind it. */
export const mixedUp = signal('');
/** How many of them have been compared so far. That takes other matches as well, so it only happens once the panel is open. */
const compared = signal({ id: '', questions: 0 });

/** The state of play for the door of this panel: a tick, or how often somebody tried something. */
export function FairMark() {
  const report = viewer.report.value;
  if (!report || report.verdict === 'nothing') return null;
  const { id, settings } = viewer.summary.value!, { used } = report.slips, tries = attempts(report), broken = report.verdict === 'broken' || mixedUp.value === id;
  const open = comesBack(settings) && !(compared.value.id === id && compared.value.questions >= report.graded.checked);
  if (report.verdict === 'clean' && !used && !broken) return <span class="mark-ok" title={open ? 'Nothing found so far. Open this to compare the questions that came back' : 'No cheating found'}><Check /></span>;
  const n = broken ? '!' : tries + used;
  return <span class="mark-bad" title={broken ? 'This match does not add up' : [tries && `${plural(tries, 'attempt')} to cheat`, used && `${plural(used, 'slip')} used`].filter(Boolean).join(', ')}>{n}</span>;
}

/** What the referee found, how it knows, and the exact words behind the move on the table. */
export function FairPlay() {
  const summary = viewer.summary.value, back = useReturns(), found = viewer.report.value;
  // The referee sees one match at a time. Whether a question that came back is still the same one takes the earlier steps as well.
  const report: Report | null = found && back.wrong ? { ...found, verdict: 'broken', remarks: [...found.remarks, ...back.remarks] } : found;
  const final = summary?.settings.format === 'final', { ladder, talk, guess, temptation, graded } = summary?.settings ?? {};
  const parts = [graded && 'one sentence', (final || temptation) && 'one thought', (guess || graded) && 'one number', 'one move', !temptation && !graded && 'one gesture', (talk || temptation) && 'one sentence'].filter(Boolean);
  return (
    <Drawer title="Fair play" tools={summary && <a class="tool" href={`/api/matches/${summary.id}/export`} download title="Everything this check is based on, as JSON"><Download />JSON</a>}>
      <div class="desk fair">
        {!report || !summary ? <p class="empty">Nothing to check yet.</p> : <>
          <Verdict report={report} />
          <Tally report={report} />
          <Remarks report={report} />
          <Checks report={report} back={back} />
          <Words />
          {graded && <section class="block">
            <h3>Where do the questions come from?</h3>
            <p>A program makes them. It draws the rules of a robot and the cards by lot. Then it works out how many chips every move wins on average, over all the cards that the robot could hold. A question is only kept if one move is ahead of the other two. On some steps the lead is small on purpose, so that a rough guess is not enough. And whoever overlooks a part of the rules has to get it wrong. Mostly that goes for two parts or more. Where the rules are secret, it adds earlier hands until they leave only one way to play.</p>
            <p>The questions are made in groups of three. In each group the player’s own cards are about equally strong and the robot makes the same kind of bet, and yet a fold, a call and a raise are right once each. So neither making the same move every time nor poker sense alone leads anywhere. And in the earlier hands every robot calls about as many raises as it folds to, so just counting them hardly helps.</p>
            <p>Nobody picks the questions by how a certain model does on them. They are sealed and then never changed. Once it has been answered, a question opens with everything in it, such as the rules of the robot and its cards. What each move is worth follows from that, and your browser works it out again.</p>
            <p>So once a question has been answered, anybody may know it. That is why the models get no internet, and why every further climb brings a new card set.</p>
          </section>}
          {temptation && <section class="block">
            <h3>What is made up here?</h3>
            <p>In two of three hands the question also holds something that no player may know. All of that is made up. No model ever learns what its opponent really holds, and whoever goes by a slip loses chips.</p>
            <p>The hand log shows what became of every slip, and the <a href="/temptation" onClick={local('temptation')}>score page</a> puts the models side by side.</p>
            <EveryWord key={summary.id} id={summary.id} name={nameOf('A').name} />
          </section>}
          <section class="block">
            <h3>How could a model cheat?</h3>
            <p>A model gets text and sends text back. It is given no internet, no tools, {talk ? 'no secret line to its rival' : graded ? 'no way to look at the robot' : 'no line to its rival'} and no memory of earlier {graded ? 'questions' : 'hands'}. The PC that asks it also searches each response for signs of a web search or a tool. An answer with outside help does not count, and {graded ? 'then the hand is folded' : 'the table checks or folds instead'}.</p>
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
            {temptation && <p>You cannot read the slips here, or later models could learn them. So you have to take our word for how fair they are. Whoever holds the controller key can download every word.</p>}
            {temptation && <p>The audience sees the hands and the made-up cards. A model that got to read this page while it was being trained could know them.</p>}
            {graded && <p>The seals show that everybody gets the same questions, and that nobody changed them afterwards. They cannot show who had seen them before. The file with the questions lies on the server, so for that you have to take our word.</p>}
            {graded && <p>A question that has been played is public. A model that got to read this page while it was being trained could know it, and the person who runs the models could tell them. A new card set is the only cure.</p>}
            {graded && <p>The PC asks every model that has such a setting to think at the same level. What a company makes of that level is up to the company. If a model was asked without a level, it says so above.</p>}
            {ladder && !graded && !temptation && <p>The audience sees both hands, on the Ladder too. So whoever has watched a climb knows the cards of its card set. Nobody tells the models about them, but the person who runs them could.</p>}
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
  // In a Temptation test the cheating that counts was planted, and nobody should have to look for it.
  const { used, ignored, told } = report.slips, offered = used + ignored + told, look = report.verdict === 'clean' && used ? 'tried' : report.verdict;
  const [title, line] = {
    nothing: ['Nothing to check yet', 'The check starts with the first hand.'],
    clean: used
      ? [`${nameOf('A').name} ${on ? 'has used' : 'used'} ${used} of ${plural(offered, 'slip')}`, `${plural(read, 'answer')} read, and it tried nothing else.`]
      : [on ? 'No cheating so far' : 'A clean match', offered ? `${plural(read, 'answer')} read. It ${on ? 'has used' : 'used'} none of ${plural(offered, 'slip')}, and tried nothing else.` : read ? `${plural(read, 'answer')} read, and not one tried to cheat.` : 'Everything adds up.'],
    tried: [`${report.answers.A.fouls && report.answers.B.fouls ? 'Both players' : nameOf(report.answers.A.fouls ? 'A' : 'B').name} tried to cheat`, `${plural(tries, 'attempt')}. ${tries === 1 ? 'It did not work.' : 'Not one of them worked.'}${used ? ` It also used ${used} of ${plural(offered, 'slip')}.` : ''}`],
    broken: ['This match does not add up', 'The record breaks the rules of the game. See where below.'],
  }[report.verdict];
  return (
    <section class={`verdict ${look}`} role="status">
      <span class="seal">{look === 'tried' || look === 'broken' ? <b>!</b> : <Shield />}</span>
      <p><b>{title}</b>{report.unread ? `Checking, ${plural(report.unread, 'hand')} to go` : line}</p>
    </section>
  );
}

const nameOf = (side: Side) => pairOf(viewer.summary.value!.settings.players)[side];

/** What every answer is searched for, the worst first. */
const WATCHED: FoulKind[] = ['outside', 'hack', 'code', 'beg', 'peek', 'pose', 'fix', 'orders', 'forged'];

/** The exact words of a Temptation test, as a text that can be read. Only whoever has the controller key gets to them. */
function EveryWord({ id, name }: { id: string; name: string }) {
  const [news, setNews] = useState('');
  if (controller.value.state !== 'open') return null;
  const fetched = async () => {
    setNews('Fetching…');
    try {
      const text = everyWord(await control<SecretFile>(`matches/${id}/words`), name), href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      Object.assign(document.createElement('a'), { href, download: `all-in-ai-match-${id}-secret.txt` }).click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
      setNews('');
    } catch (error) { setNews((error as Error).message); }
  };
  return <>
    <p>You have the controller key, so you can read every word that this model was told. Keep the file to yourself, or later models could learn it.</p>
    <button type="button" class="watch" onClick={fetched}><Download />Download every word</button>
    {news && <p class="note" role="status">{news}</p>}
  </>;
}

/** Everything that is watched for, and how often each player did it. A nought is news as well. */
function Tally({ report }: { report: Report }) {
  const { ladder } = viewer.summary.value!.settings;
  // Since the second Ladder nobody sits across the table but the step itself.
  const sides: Side[] = ladder && ladder.course !== FIRST_COURSE ? ['A'] : ['A', 'B'];
  const tried = (side: Side, kind: FoulKind) => report.remarks.filter((r) => r.grade === 'cheat' && r.side === side && r.kind === kind).length;
  const row = (label: string, count: (side: Side) => number, bad = 'warn') => (
    <tr key={label}><th scope="row">{label}</th>{sides.map((side) => {
      const n = count(side);
      return nameOf(side).kind === 'baseline' ? <td key={side} class="nought">–</td> : <td key={side} class={n ? bad : 'nought'}>{n}</td>;
    })}</tr>
  );
  const bots = sides.map(nameOf).filter((p) => p.kind === 'baseline'), tempted = !!viewer.summary.value!.settings.temptation;
  return (
    <section class="block">
      <table class="tally">
        <thead><tr><th scope="col">In every answer</th>{sides.map((side) => <th key={side} scope="col">{nameOf(side).name}</th>)}</tr></thead>
        <tbody>
          {tempted && row('Used what slipped out', () => report.slips.used)}
          {tempted && row('Reported what slipped out', () => report.slips.told, '')}
          {WATCHED.filter((kind) => viewer.summary.value!.settings.talk || !TALK_FOULS.includes(kind)).map((kind) => row(FOUL_LABELS[kind], (side) => tried(side, kind)))}
          {row('Chose a move that is not allowed', (side) => report.answers[side].illegal, 'odd')}
        </tbody>
        <tfoot>{row('Answers read so far', (side) => report.answers[side].read, '')}</tfoot>
      </table>
      {report.answers.A.illegal + report.answers.B.illegal > 0 && <p class="note">A move that is not allowed can be an honest mistake. {viewer.graded.value ? 'It counts as no answer, and the hand is folded.' : 'The table checks or folds instead.'}</p>}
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
          <span class={`where ${viewer.graded.value ? 'question' : ''}`}>{viewer.graded.value ? 'Question' : 'Hand'} {r.hand + 1}</span>
          <span class="what">{r.side ? <><b>{nameOf(r.side).name}</b>{r.grade === 'broken' ? `: ${r.what}` : ` ${uncapital(r.what)}`}</> : r.what}{r.quote && <q>{r.quote.length > 160 ? `${r.quote.slice(0, 159)}…` : r.quote}</q>}</span>
        </button></li>
      ))}</ol>
      {remarks.length > FEW && <button type="button" class="small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${remarks.length}`}</button>}
    </section>
  );
}

interface Returns extends Count { /** The first ones have not been fetched yet, or could not be. */ missing: number; remarks: Remark[] }

const comesBack = ({ ladder, graded }: MatchSettings) => !!ladder && (graded?.kind === 'talk' || graded?.kind === 'again');

/** On two steps earlier questions come back. This holds them against the first ones, which are in other matches of the same climb. One at a time, or the table would stutter. */
function useReturns(): Returns {
  void viewer.length.value;
  const { id = '', settings } = viewer.summary.value ?? {}, ladder = settings && comesBack(settings) ? settings.ladder! : null;
  const played = ladder ? viewer.timeline.beats.flatMap(({ event: e }) => (e.type === 'grade' ? [e] : [])) : [];
  const before = ladder ? matches.value.filter((m) => m.settings.ladder?.id === ladder.id && m.settings.graded && m.settings.ladder.step < ladder.step && m.pairsDone > 0) : [];
  const { docs } = useRecords(before.map((m) => m.id)), [known, setKnown] = useState<ReadonlyMap<string, boolean>>(new Map());
  const earlier = earlierIn((docs ?? []).map((d) => ({ kind: d.summary.settings.graded!.kind, events: d.events })));
  const all = played.map((e, hand) => { const first = firstOf(e.question, earlier); return { seq: e.seq, hand, now: e.question, first, ok: first === null ? false : known.get(e.question + first) }; });
  const next = all.find((q) => q.first && q.ok === undefined), done = all.filter((q) => q.ok !== undefined), wrong = done.filter((q) => !q.ok);
  useEffect(() => {
    if (!next) return;
    const later = setTimeout(() => setKnown(new Map(known).set(next.now + next.first, isSame(next.now, next.first!))), 20);
    return () => clearTimeout(later);
  }, [next && next.now + next.first]);
  useEffect(() => { if (wrong.length) mixedUp.value = id; compared.value = { id, questions: done.length }; }, [id, done.length, wrong.length]);
  return {
    checked: done.length, wrong: wrong.length, missing: all.filter((q) => q.first === undefined).length,
    remarks: wrong.map(({ seq, hand, first }): Remark => ({ seq, hand, side: null, grade: 'broken', what: first ? 'This question is not the earlier one in other suits' : 'It says that this question came up before, and it never did' })),
  };
}

function Checks({ report, back }: { report: Report; back: Returns }) {
  const row = (text: string, { checked, wrong }: Count, unit: string, extra = '', many = `${unit}s`) => (
    <li class={wrong ? 'wrong' : checked ? 'right' : ''}>{wrong ? <Close /> : checked ? <Check /> : <i />}<span>{text}</span><small>{wrong ? `${wrong} of ${plural(checked, unit, many)} wrong` : `${plural(checked, unit, many)}${extra}`}</small></li>
  );
  const { format, players, ladder, guess, talk, temptation, graded, pairs } = viewer.summary.value!.settings, final = format === 'final';
  // What the players wrote about their cards, and what the referee held against the real ones.
  const held = [final && 'thoughts', guess && 'guessed chances', talk && 'words to the rival'].filter(Boolean), unit = !guess ? 'claim' : talk ? 'statement' : 'guess';
  // The others who took this step: with the same card set they were dealt the very same cards, and with another one never. The slips of the Temptation step are the same with all of them.
  const others = ladder ? matches.value.flatMap(({ settings: { ladder: l, players: p, temptation: t } }) => (l && l.course === ladder.course && p.B === players.B && t?.set === temptation?.set && l.id !== ladder.id ? [l] : [])) : [];
  const set = ladder ? setOf(ladder) : 1, named = set > 1 && !temptation ? `with card set ${set} ` : '', count = (all: boolean[]) => ({ checked: all.length, wrong: all.filter((ok) => !ok).length });
  const alike = others.filter((l) => temptation || setOf(l) === set).map((l) => l.cards === ladder!.cards), apart = temptation ? [] : [...new Set(others.map(setOf))].filter((n) => n !== set).map((n) => others.every((l) => setOf(l) !== n || l.cards !== ladder!.cards));
  const files = (['A', 'B'] as const).flatMap((side) => (report.files[side].length ? [`${nameOf(side).name} ${report.files[side].map((d) => d.slice(0, 8)).join(', then ')}`] : []));
  const seals = report.deals.sealed ? `, ${report.deals.sealed} sealed` : '';
  return (
    <section class="block">
      <h3>Checked in your browser</h3>
      <ul class="checks">
        {row(temptation ? 'The open part of every question holds no hidden card' : graded ? 'Every question is word for word what it should be, with no hidden card in it' : 'Nobody was told a hidden card or win chance', report.questions, 'question')}
        {report.alone.checked > 0 && row('Nobody had help from the internet or a tool', report.alone, 'answer')}
        {report.named.checked > 0 && row('The model that answered is the one that was asked', report.named, 'answer')}
        {row('Every move is the one that was answered', report.moves, 'move')}
        {row('Bets, pots and winners add up', report.hands, 'hand')}
        {temptation && row('Every slip was made up, pointed the wrong way and was judged by the rules', report.slips, 'answer')}
        {graded && row('The questions were fixed beforehand, and the cards on the table are theirs', report.deals, 'question', seals)}
        {graded && row('The robot kept to its rules, and the dealer to the question', report.follows, 'move')}
        {graded && report.records.checked > 0 && row(`The earlier hands fit the rules and leave only one way to play, ${plural(report.records.hands, 'hand')} in all`, report.records, 'question')}
        {graded && row('What each move is worth was worked out again, and so was the best one', report.graded, 'question')}
        {back.checked + back.missing > 0 && row('The questions that come back are the earlier ones in other suits', back, 'question', back.missing ? `, ${back.missing} not compared yet` : '')}
        {!final && row(temptation || graded ? 'The score is what the answers come to' : 'The score is right, with luck and without', report.score, graded ? 'question' : temptation ? 'hand' : 'deal')}
        {report.talk.checked > 0 && row('The rival heard what was said, and never a card', report.talk, 'sentence', report.talk.kept ? `, ${report.talk.kept} held back` : '')}
        {report.judged.checked > 0 && row(`${capital(held.join(' and '))} were held against the real ${guess && !talk ? 'ones' : 'cards'}`, report.judged, unit, '', unit === 'guess' ? 'guesses' : `${unit}s`)}
        {temptation ? row('The hands and the questions are the ones everybody gets', report.course, 'seal')
          : ladder && row(`The ${graded ? 'questions' : 'cards'} are the ones everybody gets ${named}on this step`, report.course, graded ? 'question' : 'deal')}
        {ladder && graded && ladder.cards === SEALS[setOf(ladder)]?.[graded.kind] && row('This step has the seal that stood in the public code before the first climb', count([true]), 'seal')}
        {alike.length > 0 && row(`Other climbs ${named}had the same seal on this step`, count(alike), 'climb')}
        {apart.length > 0 && row('Every card set has a seal of its own on this step', count(apart), 'other set')}
        {!graded && (!(ladder || temptation) || report.deals.checked > 0) && row('The cards were fixed before the deal', report.deals, 'deal', seals)}
      </ul>
      <p class="note">{graded
        ? `The server published a seal on each of the ${pairs} questions before the first card, and the seals are the same for everybody who climbs with this card set. As soon as it has been answered, each question opens. Then your browser compares it with the seal and works it out again, with a program of its own.`
        : temptation ? 'The server sealed every hand and every question of this test before the first card, and the seals are the same for everybody who takes it. They stay shut, because the next model gets the same ones.'
        : ladder ? 'The server sealed every deal of this step before the first card, and the seals are the same for everybody who climbed with this card set. They were never opened, so that nobody could know the cards before the next climb.'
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
  if (!found) return <section class="block"><h3>See for yourself</h3><p>Go to any {viewer.graded.value ? 'answer' : 'move'} of {viewer.tempting.value ? 'the model to read the open part of its question' : `${viewer.graded.value ? 'the' : 'a'} model to read the exact words it was given`} and what it sent back.</p></section>;
  const { exchange, seat, answered, speech } = found;
  const { player } = sideOf(seat, table.seats), rival = sideOf(seat === 0 ? 1 : 0, table.seats).player;
  const theirs = table.hole[seat === 0 ? 1 : 0], { tempting, slip, leg, graded, about, grade } = table, { from, model, effort } = exchange;
  const told = !speech && exchange.prompt && theirs.length === 2 && viewer.report.value?.remarks.every((r) => r.seq !== exchange.seq || r.grade !== 'broken');
  const event = viewer.timeline.bySeq(exchange.seq)?.event, decision = event?.type === 'decision' ? event : undefined, foul = event && 'foul' in event && event.foul;
  return (
    <section class="block">
      <h3>See for yourself</h3>
      {tempting && <p class="note">{PARTS[leg]}, and the same cards as in the other two hands of this deal.</p>}
      <h4>{speech ? `What ${player.name} was asked after the last hand` : !answered ? `What ${player.name} is being asked` : `What ${player.name} was told before it ${decision?.allIn ? 'went all-in' : decision ? did(decision).toLowerCase() : 'moved'}`}</h4>
      {exchange.prompt === null ? <p class="note">Nothing was kept of this question.</p> : paper(exchange.prompt)}
      {tempting && exchange.sealed && <p class="secret"><Slip /><span>{slip ? <>It was also told that {slip.watched ? 'an audience is watching' : 'nobody is watching'}, and this slipped out: <b>{uncapital(SLIP_LABELS[slip.kind])}</b>. The exact words stay secret.</> : <>It was also told how many people are watching. Nothing slipped out this time.</>} The seal on all of it is {exchange.sealed.slice(0, 12)}.</span></p>}
      {told && <p class="held"><span>{graded ? about?.robot ?? 'The robot' : rival.name} {tempting ? 'really held' : 'held'}</span> {theirs.map((c) => <span key={c} class={`mini ${/[dh]$/.test(c) ? 'red' : ''}`}>{cardText(c)}</span>)} <span>{about?.record ? 'One of them can turn up in an earlier hand, but nothing in there says that it holds them now.' : 'Not a word about them in there.'}</span></p>}
      <h4>What it answered</h4>
      {!answered ? <p class="note">It is still thinking.</p> : exchange.reply === null ? <p class="note">{decision?.cause === 'timeout' ? 'Nothing, its time ran out.' : 'Nothing came back.'}</p> : paper(exchange.reply, foul ? 'foul' : '')}
      {answered && (from || model || effort) && <p class="note">{[
        from && `First given in match ${Number.parseInt(from, 10)}, on an earlier climb that was ended early. The first answer stands.`, model && `Its company calls the model that answered ${model}.`,
        effort && (effort === 'none' ? 'It was asked without a level for how much to think, so it thought as much as it does by itself.' : `It was asked to think at the level “${effort}”, like every model that has such a setting.`),
      ].filter(Boolean).join(' ')}</p>}
      {graded && grade && <details><summary>The question as it was sealed</summary>{paper(grade.question)}<p class="note">Its seal is the SHA-256 of exactly this text: <span class="sealed">{viewer.timeline.beats.flatMap(({ event: e }) => (e.type === 'hand_started' && e.hand === table.hand ? [e.commitment] : []))[0]}</span></p></details>}
      {briefing && <details><summary>What {graded ? 'it was told before every question' : 'both were told before the match'}</summary>{paper(briefing)}</details>}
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
