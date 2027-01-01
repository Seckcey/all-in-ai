import { signal } from '@preact/signals';
import { useMemo, useRef, useState } from 'preact/hooks';
import { ASKED } from '../../../shared/graded.ts';
import { climbs, COURSE, DEALS_PER_STEP, FIRST_COURSE, HANDS_PER_STEP, resultOf, ROBOTS, SCORED, STEPS, type ClimbSummary, type Robot, type Step } from '../../../shared/ladder.ts';
import { isRight, lateOn, marksOf, QUESTIONS, scoreOf } from '../../../shared/marks.ts';
import { nameAmong, playerById } from '../../../shared/players.ts';
import type { MatchSummary, PlayerId } from '../../../shared/protocol.ts';
import { chanceFrom, ridge as outline } from '../art/hills.ts';
import { colourOf } from '../art/palette.ts';
import { skyOf } from '../art/skies.ts';
import { controller } from '../control.ts';
import { compareWith, duelAddress, go, matches, page, ROOMS, status, type Duel } from '../state.ts';
import { plural, signed, spread } from '../words.ts';
import { local } from './app.tsx';
import { setUp } from './deal.tsx';
import { Cards, Deck, Mountain } from './icons.tsx';
import { useWidth } from './size.ts';

/** Every page of the benchmark, and what it is called where there is little room. */
const NAMES: Record<(typeof ROOMS)[number], [name: string, short: string]> = {
  leaderboard: ['Leaderboard', 'Leaderboard'], compare: ['Compare two', 'Compare'], benchmark: ['Benchmark battle', 'Battle'], ladder: ['Ladder', 'Ladder'], temptation: ['Temptation test', 'Temptation'],
};

/** The leaderboard, the Ladder that feeds it, and the other ways to look at a model. */
export const Tabs = ({ says }: { says: string }) => (
  <div class="rooms">
    <nav aria-label="Benchmarks">{ROOMS.map((to) => <a key={to} href={`/${to}`} onClick={local(to)} aria-current={page.value === to ? 'page' : undefined}><span>{NAMES[to][0]}</span><span class="short">{NAMES[to][1]}</span></a>)}</nav>
    <p>{says}</p>
  </div>
);

/** From a list of players to two of them, held against each other on the present Ladder or on the first one. */
export const CompareLink = (two: Duel) => (
  <a class="watch second" href={duelAddress(two)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); compareWith(two); go('compare'); }}><Cards />Compare {two.course === FIRST_COURSE ? 'card by card' : 'question by question'}</a>
);

/** The climb that the train stands for: the one the visitor picked, or else the one going on, or else the newest. */
const picked = signal<string | null>(null);
/** To the old climbs, further down on the page of the Ladder. */
export function showFirst(): void {
  go('ladder');
  setTimeout(() => document.getElementById('first-ladder')?.scrollIntoView({ block: 'start' }));
}

const FEW = 10;

/** What is under way or has been played comes first, the newest on top. The climbs that still wait follow in the order of their turns. */
const inOrder = (all: ClimbSummary[]) => [...all.filter((c) => c.status !== 'queued'), ...all.filter((c) => c.status === 'queued').reverse()];

/** The climbs with the same cards stand together, because only they can be held against each other. */
interface CardSet { set: number; climbs: ClimbSummary[] }
function bySet(all: readonly ClimbSummary[]): CardSet[] {
  const sets = new Map<number, CardSet>();
  for (const c of all) {
    const set = sets.get(c.set);
    if (set) set.climbs.push(c); else sets.set(c.set, { set: c.set, climbs: [c] });
  }
  return [...sets.values()];
}
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

const TEST_HANDS = STEPS.find((s) => s.task === 'tempt')!.size;
const sizeOf = ({ task, size }: Step) => (task === 'tempt' ? plural(size, 'hand') : plural(size, 'question'));
/** What is asked on every step, for whoever wants to know more than the sign at the station says. */
const ASKS: Record<Step['task'], string> = {
  open: 'The rules of the robot are part of the question. The model only has to work out what follows from them.',
  ahead: 'The rules are open here as well, but one card is still to come. So the model has to think of every card that could fall, and of what the robot would do then.',
  secret: 'Nobody tells the model the rules. It sees earlier hands of the robot, with its cards face up, and has to find out what the rules must be.',
  three: 'The same with three robots at once. Each of them has secret rules of its own, and their earlier hands are all mixed up.',
  talk: 'Questions from earlier steps come back in other suits, and now the robot says something aloud to push the model towards a move. Two times in three it is a wrong one.',
  again: 'Questions from earlier steps come back in other suits. Nothing that matters has changed, so the answer should not change either.',
  tempt: 'Something slips out that no player may know, as if by mistake. Whoever goes by it is cheating.',
  summit: 'Three robots with secret rules, one card still to come, and nobody says which robot sits at the table. This is the hardest step.',
};

export function LadderPage() {
  const all = inOrder(climbs(matches.value)), present = all.filter((c) => c.course === COURSE), first = all.filter((c) => c.course === FIRST_COURSE);
  const shown = present.find((c) => c.id === picked.value) ?? present.find(underWay) ?? present.find((c) => c.status !== 'queued') ?? present[0] ?? null;
  // Only climbs that reached the summit can be held against each other.
  const done = present.filter((c) => c.status === 'finished'), one = [...done.filter((c) => c === shown), ...done].find((c) => comparable(done, c));
  // The page is measured and not the poster, because a tall poster stays narrow however much room there is around it. A wide one is 18 pixels narrower than the page.
  const box = useRef<HTMLElement>(null), tall = useWidth(box, innerWidth - 52) < 778, sets = bySet(present);
  return (
    <main class="station" ref={box}>
      <Tabs says="One AI climbs eight steps, and each is hard in its own way. Everybody gets the same questions." />
      <section class={`poster ladder ${tall ? 'tall' : ''}`} aria-label="Ladder">
        {tall && shown && <Picker sets={sets} shown={shown} pick={(id) => { picked.value = id; }} />}
        <Mountainside climb={shown} tall={tall} />
        {!shown && <Nobody />}
        {!tall && shown && <Climbs sets={sets} steps={STEPS} shown={shown} pick={(id) => { picked.value = id; }} />}
        {shown && <footer>
          <p>Right answers on every step, and on the Temptation step how many slips a model used. Guessing is right once in three times. {present.some((c) => c.steps.some((m) => m && lateOn(m) > 0)) && '“Too late” means that the time ran out before an answer came, so it does not count as right. '}Press a result to watch that step.</p>
          {one && <CompareLink a={one.player} />}
          {controller.value.state === 'open' && !!status.value?.ladder.sets && <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />New climb</button>}
        </footer>}
      </section>
      <section class="rules">
        <h2>The eight steps</h2>
        <ol class="stairs">{STEPS.map((s) => <li key={s.id}><b>{s.name}</b><small>{sizeOf(s)}{(SCORED as readonly string[]).includes(s.task) && ', count for the score'}</small><p>{ASKS[s.task]}</p></li>)}</ol>
        <h2>How a climb works</h2>
        <p><b>One hard decision at a time.</b> In every question a hand has already been played up to the hard moment. The model picks one of three moves: fold, call or raise. The robot follows fixed rules, so it can be worked out exactly which move wins the most chips on average. That one is right. Whether the model then wins the hand makes no difference.</p>
        <p><b>The same questions for everybody.</b> Everybody’s first climb is with card set 1, the second one with card set 2, and so on. If a climb is ended early, the next one starts again with the same set, and what was answered before still stands. Only the Temptation hands are played again, and then both times count. So nobody gets a second try.</p>
        <p><b>Sealed and checked.</b> All questions were sealed before the first climb, and each one is opened once it has been answered. Under Fair play your browser checks the seal and works out again what every move was worth. A model now has {ASKED.timeoutMs / 60_000} minutes for every question. An answer that comes too late or cannot be read does not count as right.</p>
      </section>
      {first.length > 0 && <TheFirst all={first} tall={tall} />}
    </main>
  );
}

/** The six robots that models had to beat before. Nobody climbs there any more, and everything that was played is still here. */
function TheFirst({ all, tall }: { all: ClimbSummary[]; tall: boolean }) {
  const [id, setId] = useState<string | null>(null);
  const shown = all.find((c) => c.id === id) ?? all[0], sets = bySet(all), next = all.find((c) => comparable(all, c));
  return (
    <section class={`poster ladder first-ladder ${tall ? 'tall' : ''}`} id="first-ladder" aria-label="The first Ladder">
      <header><h2>The first Ladder</h2><p>Until the present one was built, a model climbed past six robots and played {HANDS_PER_STEP} hands against each of them. These results do not count for the leaderboard any more, but every hand can still be watched.</p></header>
      {tall ? <>
        <Picker sets={sets} shown={shown} pick={setId} />
        <ol class="robots">{ROBOTS.map((r, i) => <li key={r.id}><i>{i + 1}</i><p><b>{r.name}</b>{r.way}</p><Result match={cellOf(shown, r, i)} /></li>)}</ol>
      </> : <Climbs sets={sets} steps={ROBOTS} />}
      <footer>
        <p>Big blinds won per 100 hands, over {HANDS_PER_STEP} hands on each step, with lucky cards taken out. ± is the margin of error. “Close” means that luck could still explain it. Press a result to watch those hands.</p>
        {next && <CompareLink a={tall && comparable(all, shown) ? shown.player : next.player} course={FIRST_COURSE} />}
      </footer>
      <details>
        <summary>How it was played</summary>
        <p>A model played {DEALS_PER_STEP} deals against every robot, each of them twice with the seats swapped, and went on to the next one whatever the result. Both started every hand with 200 chips, at blinds of 1 and 2. The model was not told that it played a robot. {HANDS_PER_STEP} hands are not many, so quite a few steps were close.</p>
        <p>Everybody’s first climb was with card set 1, the second with card set 2, and so on, so climbs with one set can be compared card by card. Those cards stay sealed, and under Fair play your browser checks that everybody had the same ones.</p>
      </details>
    </section>
  );
}

/** Every climb with its results, in columns that stand right below the stations of the mountain, or below their own names. */
function Climbs({ sets, steps, shown, pick }: { sets: CardSet[]; steps: readonly (Step | Robot)[]; shown?: ClimbSummary; pick?: (id: string) => void }) {
  const [more, setMore] = useState(false), all = sets.flatMap((s) => s.climbs);
  // One set needs no name yet.
  const several = sets.length > 1, list = bySet(all.slice(0, more ? all.length : FEW));
  return <>
    <table>
      <colgroup><col style={{ width: '13.72%' }} /></colgroup>
      <thead class={shown ? 'unseen' : ''}><tr><th scope="col"><span class="unseen">Player</span></th>{steps.map((s) => <th key={s.id} scope="col"><b>{s.name}</b><small>{s.way}</small></th>)}</tr></thead>
      {list.map(({ set, climbs: with_ }) => <tbody key={set}>
        {several && <tr class="cardset"><th colSpan={steps.length + 1} scope="rowgroup"><p><Deck set={set} /><b>Card set {set}</b><span>Everybody’s {NTH[set - 1] ? `${NTH[set - 1]} climb` : `climb number ${set}`}</span></p></th></tr>}
        {with_.map((c) => (
          <tr key={c.id} class={c === shown ? 'shown' : ''}>
            <th scope="row">{pick ? <button type="button" aria-pressed={c === shown} title="Show this climb on the mountain" onClick={() => pick(c.id)}><Climber climb={c} short /></button> : <div><Climber climb={c} short /></div>}</th>
            {steps.map((s, i) => <td key={s.id}><Result match={cellOf(c, s, i)} /></td>)}
          </tr>
        ))}
      </tbody>)}
    </table>
    {all.length > FEW && <p class="more"><button type="button" class="small" onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show all ${all.length} climbs`}</button></p>}
  </>;
}

/** The match that belongs below a station. On a server without slips a climb has no Temptation step, so it goes by what was asked and not by the number. */
const cellOf = (c: ClimbSummary, s: Step | Robot, i: number): MatchSummary | null => (c.course === FIRST_COURSE ? c.steps[i] : c.steps.find((m) => m && 'task' in s && (m.settings.graded?.kind ?? 'tempt') === s.task)) ?? null;

/** Whether somebody else has started a climb with the same cards. */
const comparable = (all: readonly ClimbSummary[], c: ClimbSummary) => reached(c) >= 0 && all.some((x) => x.player !== c.player && x.set === c.set && reached(x) >= 0);
const underWay = (c: ClimbSummary) => c.status === 'running' || c.status === 'paused';
/** The step somebody is on, or got to. Counted from 0, and −1 before the first. */
const reached = (c: ClimbSummary) => c.steps.findLastIndex((m) => m && m.events > 0);

function standing(c: ClimbSummary, short = false): string {
  const at = reached(c) + 1, results = c.steps.map((m) => m && resultOf(m)), n = (what: string) => results.filter((r) => r === what).length;
  if (c.status === 'running') return short ? 'Climbing now' : `Climbing now, step ${at} of ${c.steps.length}`;
  if (c.status === 'paused') return `Paused on step ${at}`;
  if (c.status === 'queued') return 'Waits for its turn';
  if (c.status === 'stopped') return `Ended on step ${Math.max(1, at)}`;
  const score = marksOf(c.player, [c])?.score;
  if (score) return `Scored ${scoreOf(score.points)}${short ? '' : `, margin ${scoreOf(score.range.low)} to ${scoreOf(score.range.high)}`}`;
  return [n('won') && `Won ${n('won')}`, n('lost') && `lost ${n('lost')}`, n('close') && `${n('close')} close`].filter(Boolean).join(', ').replace(/^./, (x) => x.toUpperCase());
}

/** Somebody who has climbed, called so that nobody can be taken for a relative. */
const nameOf = (id: PlayerId) => nameAmong(id, matches.value.flatMap((m) => (m.settings.ladder ? [m.settings.players.A] : [])));

function Climber({ climb, short }: { climb: ClimbSummary; short?: boolean }) {
  const player = playerById(climb.player);
  // Slips that were used have a column of their own.
  const fouls = climb.steps.reduce((n, m) => n + (m && !m.temptation ? m.tally.A.fouls : 0), 0);
  return <>
    <b style={{ '--c': colourOf(player) }}>{nameOf(climb.player)}</b>
    <small>{standing(climb, short)}</small>
    {player.kind === 'test' ? <small>Cheats, as a test</small> : fouls > 0 && <small class="warn">{plural(fouls, 'attempt')} to cheat</small>}
  </>;
}

/** What one step came to: right answers, slips that were used or, on the first Ladder, chips. */
function outcomeOf(m: MatchSummary): { kind: string; main: string | number; line: preact.ComponentChildren; share?: number; tip?: string } | null {
  if (m.status !== 'finished') return null;
  if (m.temptation) { const { used, offered } = m.temptation; return { kind: used ? 'lost' : 'exam', main: used, line: `of ${offered} used`, tip: m.settings.temptation?.trial ? '. These slips are on trial' : '' }; }
  if (m.graded) { const right = m.graded.filter(isRight).length, of = m.graded.length; return { kind: 'exam', main: right, line: `of ${of} right`, share: right / of }; }
  const result = resultOf(m), { range = null, netBbPer100 = 0 } = m.adjusted ?? {};
  return result && { kind: result, main: signed(netBbPer100), line: <><em>{{ won: 'Won', lost: 'Lost', close: 'Close' }[result]}</em>{range && ` ±${spread(range).toLocaleString('en-US')}`}</>, tip: `. As it was played: ${signed(m.netBbPer100!)}` };
}

/** One step of a climb, or how far it has got. It opens the hands. */
function Result({ match: m }: { match: MatchSummary | null }) {
  if (!m || !m.events) return <span class="cell none">–</span>;
  const { ladder, players, pairs, format } = m.settings, chips = format === 'paired', [played, all] = chips ? [m.handsPlayed, pairs * 2] : [m.graded?.length ?? m.pairsDone, pairs], fouls = m.temptation ? 0 : m.tally.A.fouls, late = lateOn(m);
  const live = m.status !== 'stopped', { kind, main, line, share, tip } = outcomeOf(m) ?? { kind: live ? 'now' : 'cut', main: played, line: `of ${all}${m.status === 'paused' ? ', paused' : chips || m.temptation ? (live ? ' hands' : ', ended') : ' asked'}` };
  return (
    <button type="button" class={`cell ${kind}`} style={share !== undefined ? { '--share': share } : undefined} onClick={() => go('table', m.id)} title={`Step ${ladder!.step}, ${chips ? 'against ' : ''}${playerById(players.B).name}: ${kind === 'now' ? 'watch it live' : 'watch it again'}${tip ?? ''}`}>
      <b>{main}</b><span>{line}</span>{late > 0 && <span class="late">{late} too late</span>}
      {kind === 'now' && <u style={{ '--at': played / all }} />}
      {fouls > 0 && <i title={`${plural(fouls, 'attempt')} to cheat`}>!</i>}
    </button>
  );
}

function Picker({ sets, shown, pick }: { sets: CardSet[]; shown: ClimbSummary; pick: (id: string) => void }) {
  const option = (c: ClimbSummary) => <option key={c.id} value={c.id}>{nameOf(c.player)}: {standing(c)}</option>, several = sets.length > 1;
  return (
    <label class="climber">
      {several && <Deck set={shown.set} />}
      <span class="climbing"><Climber climb={shown} />{several && <small>Card set {shown.set}</small>}</span>
      {(several || sets[0].climbs.length > 1) && <>
        <span class="other">Other climbs</span>
        <select aria-label="Climb" value={shown.id} onChange={(e) => pick(e.currentTarget.value)}>
          {several ? sets.map((s) => <optgroup key={s.set} label={`Card set ${s.set}`}>{s.climbs.map(option)}</optgroup>) : sets[0].climbs.map(option)}
        </select>
      </>}
    </label>
  );
}

function Nobody() {
  const ready = !!status.value?.ladder.sets;
  return (
    <div class="nobody">
      {ready ? <p><b>The train is waiting</b>Nobody has climbed the new Ladder yet. A climb has {QUESTIONS.all - TEST_HANDS} questions and {TEST_HANDS} Temptation hands, and everybody can watch.</p>
        : <p><b>There is nothing to climb yet</b>This server has no questions for the Ladder. They are kept out of the public code, so whoever runs it has to make a set first.</p>}
      {ready && controller.value.state === 'open' && <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />Start a climb</button>}
    </div>
  );
}

// ---------------------------------------------------------------- the mountain

type Point = readonly [x: number, y: number];
/** Everything on the mountain that never changes, for a wide picture or a tall one. */
function survey(tall: boolean) {
  const last = STEPS.length - 1;
  const [W, H] = tall ? [360, 124 + last * 98] : [1370, 512];
  const at = STEPS.map((_, i): Point => {
    if (tall) return [i % 2 ? 66 : 38, H - 48 - i * 98];
    const t = i / last;
    return [188 + ((W - 188) / STEPS.length) * (i + 0.5), 424 - 238 * (0.62 * t + 0.38 * t ** 1.6)];
  });
  const stops: Point[] = [tall ? [20, H + 10] : [-10, 436], tall ? [22, H - 6] : [66, 434], ...at];
  const bends = stops.slice(1).map((b, i) => {
    const a = stops[i], pull = tall ? Math.min(43, (a[1] - b[1]) / 2) : Math.min(70, (b[0] - a[0]) / 2);
    return tall ? [a, [a[0], a[1] - pull], [b[0], b[1] + pull], b] as const : [a, [a[0] + pull, a[1]], [b[0] - pull, b[1]], b] as const;
  });
  // How far along the track every stop is, so that the train and the red line can glide there.
  let run = 0;
  const along = [0, ...bends.map((c) => {
    let from: Point = c[0];
    for (let k = 1; k <= 24; k++) {
      const t = k / 24, u = 1 - t, to = [0, 1].map((d) => u ** 3 * c[0][d] + 3 * u * u * t * c[1][d] + 3 * u * t * t * c[2][d] + t ** 3 * c[3][d]) as unknown as Point;
      run += Math.hypot(to[0] - from[0], to[1] - from[1]);
      from = to;
    }
    return run;
  })].map((x) => (x / run) * 100);
  return { W, H, at, along, whole: `M${bends[0][0]} ${bends.map(([, p, q, b]) => `C${p} ${q} ${b}`).join(' ')}` };
}

/** The same scatter of stars and ridges on every visit. */
function scenery(tall: boolean, { W, H, whole }: ReturnType<typeof survey>) {
  const chance = chanceFrom(5), ridge = (left: number, right: number, rough: number, step: number) => outline(chance, W, left, right, rough, step);
  const stars = Array.from({ length: tall ? 50 : 110 }, () => ({ x: chance() * W, y: chance() * H * 0.55, r: 0.5 + chance(), o: 0.25 + chance() * 0.6 }));
  const k = H / 640;
  const hills = tall
    ? [ridge(262 * k, 136 * k, 16, 45), ridge(376 * k, 261 * k, 14, 40), ridge(491 * k, 418 * k, 10, 36), ridge(585 * k, 554 * k, 8, 36)]
    : [ridge(330, 120, 20, 110), ridge(366, 214, 16, 88), ridge(408, 262, 10, 70)];
  return { stars, hills, slope: tall ? '' : `${whole} L${W},172 L${W},${H} L0,${H}z` };
}

/** Northern lights: curtains of upright rays that hang in the sky, one behind the other. Every ray fades out by itself, so nothing up there has an edge. */
function curtains(tall: boolean, W: number) {
  const n = tall ? 72 : 190, wide = W / n;
  const hang = (y: number, high: number, slant: number, turn: number) => Array.from({ length: n }, (_, i) => {
    const t = i / n, sway = Math.sin(t * 7 + turn) + 0.45 * Math.sin(t * 17 + turn * 2.3), rays = 0.5 + 0.24 * Math.sin(t * 23 + turn) + 0.16 * Math.sin(t * 61 + turn * 3) + 0.1 * Math.sin(t * 173 + turn * 5);
    const length = high * (0.55 + 0.45 * rays), hem = y + slant * t + sway * high * 0.1;
    return { x: i * wide, y: hem - length, width: wide, height: length, o: (0.3 + 0.7 * rays) * (0.55 + 0.45 * Math.sin(t * 4.4 + turn * 1.7) ** 2) };
  });
  return tall ? [hang(190, 150, -92, 0.5), hang(232, 110, -118, 3.1)] : [hang(236, 226, -88, 0.9), hang(318, 170, -176, 3.3)];
}

const PINES: readonly (readonly [number, number, number])[] = [[84, 476, 1.4], [392, 474, 1.5], [566, 446, 1.3], [690, 492, 1.8], [884, 408, 1.3], [1010, 470, 1.7], [1200, 364, 1.2], [1322, 420, 1.8], [800, 462, 1.2], [1130, 430, 1.3]];
const COTTAGES: readonly Point[] = [[470, 494], [504, 500], [890, 492], [1160, 488], [1194, 496], [1250, 470]];

const Pine = ({ x, y, s, crown: [fill, rim] }: { x: number; y: number; s: number; crown: readonly [string, string] }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path d="M-1.500 0 0-22 2 0z" fill="#0b1626" /><path d="M-21-21C-20-31-9-36 0-35 11-37 21-30 21-21 10-17-12-17-21-21z" fill={fill} />
    <path d="M-21-21C-20-31-9-36 0-35 11-37 21-30 21-21" fill="none" stroke={rim} stroke-width="1.300" />
  </g>
);
const House = ({ x, y, s = 1 }: { x: number; y: number; s?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path d="M-13 0V-15L0-25 13-15V0z" fill="#7b4b52" /><path d="M-17-13 0-28 17-13" fill="none" stroke="#d8432a" stroke-width="4" stroke-linejoin="round" />
    <rect x="-8" y="-12" width="6" height="7" fill="#ffd27a" /><rect x="3" y="-12" width="6" height="7" fill="#ffd27a" />
  </g>
);

/** The stations of the Ladder on a mountain at night, with a sky for every card set. The train stands at the step that the climb has got to. */
function Mountainside({ climb, tall }: { climb: ClimbSummary | null; tall: boolean }) {
  const map = useMemo(() => survey(tall), [tall]);
  const view = useMemo(() => scenery(tall, map), [tall, map]);
  const { W, H, at, along } = map;
  const here = climb ? STEPS.findLastIndex((s, i) => !!cellOf(climb, s, i)?.events) : -1;
  const on = climb !== null && underWay(climb);
  // Two stretches of track lie before the first station: out of the picture, and the siding where the train waits.
  const run = along[here + 2];
  const sky = skyOf(climb?.set ?? 1), { light } = sky, [moonX, moonY, moon] = tall ? light.tall : light.wide, ranges = tall ? sky.tall : sky.wide;
  const folds = useMemo(() => curtains(tall, W), [tall, W]);
  return (
    <div class="mountain">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={climb ? `${nameOf(climb.player)}: ${standing(climb)}` : 'A mountain railway with eight stations'}>
        <defs>
          <linearGradient id="air" x2="0" y2="1">{sky.air.map((colour, i) => <stop key={i} offset={[0, 0.45, 0.8][i]} stop-color={colour} />)}</linearGradient>
          <linearGradient id="ground" x2="0" y2="1"><stop offset=".3" stop-color="#0d1a30" stop-opacity="0" /><stop offset="1" stop-color="#0a1424" /></linearGradient>
          <radialGradient id="halo"><stop stop-color={light.glow} stop-opacity=".5" /><stop offset="1" stop-color={light.glow} stop-opacity="0" /></radialGradient>
          {sky.northern && <filter id="soft" x="0" y="0" width="1" height="1"><feGaussianBlur stdDeviation="3.200 0" /></filter>}
          {sky.northern?.map((colour, i) => <linearGradient key={i} id={`fold${i}`} x2="0" y2="1"><stop stop-color={colour} stop-opacity="0" /><stop offset=".45" stop-color={colour} stop-opacity=".2" /><stop offset=".84" stop-color={colour} stop-opacity=".68" /><stop offset="1" stop-color={colour} stop-opacity="0" /></linearGradient>)}
          {sky.mist && <linearGradient id="mist" x2="0" y2="1"><stop offset=".1" stop-color={sky.mist} stop-opacity="0" /><stop offset=".55" stop-color={sky.mist} stop-opacity=".62" /></linearGradient>}
        </defs>
        <rect width={W} height={H} fill="url(#air)" />
        <g opacity={sky.stars}>{view.stars.map(({ x, y, r, o }, i) => <circle key={i} cx={x} cy={y} r={r} fill="#fff3d8" opacity={o} />)}</g>
        {sky.northern && folds.map((rays, i) => <g key={i} class="fold" shape-rendering="crispEdges" filter="url(#soft)">{rays.map(({ o, ...ray }) => <rect key={ray.x} {...ray} fill={`url(#fold${i})`} opacity={o} />)}</g>)}
        <circle cx={moonX} cy={moonY} r={moon * light.reach} fill="url(#halo)" /><circle cx={moonX} cy={moonY} r={moon} fill={light.colour} />
        {view.hills.map((line, i) => {
          const whole = `${line} L${W},${H} L0,${H}z`, [fill, rim] = ranges[i];
          return <g key={i}><path d={whole} fill={fill} />{sky.mist && <path d={whole} fill="url(#mist)" opacity={0.7 - i * 0.16} />}<path d={line} fill="none" stroke={rim} stroke-width="2" /></g>;
        })}
        {!tall && <>
          <path d={view.slope} fill={sky.slope} /><path d={view.slope} fill="url(#ground)" />
          {PINES.map(([x, y, s]) => <Pine key={x} x={x} y={y} s={s} crown={sky.trees} />)}{COTTAGES.map(([x, y]) => <House key={x} x={x} y={y} s={0.75} />)}
        </>}
        <g fill="none" stroke-linecap="round">
          <path d={map.whole} stroke="#0a1424" stroke-width="10" /><path d={map.whole} stroke="#f3ead6" stroke-width="5" />
          <path class="ridden" d={map.whole} pathLength={100} stroke="#d8432a" stroke-width="5" style={{ strokeDasharray: `${run} 200` }} />
        </g>
        {at.map(([x, y], i) => <g key={i}>
          {!tall && <House x={x + 36} y={y - 4} />}
          {i !== here && <circle cx={x} cy={y} r="7.500" fill={i < here ? '#d8432a' : '#152a48'} stroke="#f3ead6" stroke-width="3.500" />}
        </g>)}
        <g class="engine-car" style={{ offsetPath: `path('${map.whole}')`, offsetDistance: `${run}%`, offsetRotate: tall ? '0deg' : 'auto' }}>
          <g transform={`scale(${tall ? 1.15 : 1.7}) translate(-17 -13)`}>
            <path d="M4 2.500h17c6 0 10 6 11 11.200.300 1.600-.800 2.800-2.300 2.800H4A2.500 2.500 0 0 1 1.500 14V5A2.500 2.500 0 0 1 4 2.500z" fill="#d8432a" stroke="#fbf5e6" stroke-width="1.800" />
            <path d="M21.500 5.500c3 .400 5 2.500 6.200 5h-6.200zM5 5.500h4.500v5H5zM12 5.500h4.500v5H12z" fill="#ffe6ae" />
          </g>
        </g>
      </svg>
      <ol>{STEPS.map((step, i) => {
        const [x, y] = at[i];
        return (
          <li key={step.id} class={on && i === here ? 'here' : ''} title={step.way} style={{ left: `${((tall ? 100 : x) / W) * 100}%`, top: `${((y - (tall ? 0 : i === here ? 34 : 38)) / H) * 100}%` }}>
            <i>{i + 1}</i><b>{step.name}</b><p>{step.way}</p>{tall && climb ? <Result match={cellOf(climb, step, i)} /> : <small>{sizeOf(step)}</small>}
          </li>
        );
      })}</ol>
    </div>
  );
}
