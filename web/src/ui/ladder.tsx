import { signal } from '@preact/signals';
import { useMemo, useRef } from 'preact/hooks';
import { climbs, COURSE, DEALS_PER_STEP, HANDS_PER_STEP, resultOf, ROBOTS, type ClimbSummary } from '../../../shared/ladder.ts';
import { playerById } from '../../../shared/players.ts';
import type { MatchSummary } from '../../../shared/protocol.ts';
import { chanceFrom, ridge as outline } from '../art/hills.ts';
import { colourOf } from '../art/palette.ts';
import { controller } from '../control.ts';
import { go, matches, page, panel, ROOMS } from '../state.ts';
import { plural, signed, spread } from '../words.ts';
import { local } from './app.tsx';
import { setUp } from './deal.tsx';
import { Mountain } from './icons.tsx';
import { useWidth } from './size.ts';

/** Every page of the benchmark, and what it is called where there is little room. */
const NAMES: Record<(typeof ROOMS)[number], [name: string, short: string]> = {
  leaderboard: ['Leaderboard', 'Leaderboard'], benchmark: ['Benchmark battle', 'Battle'], ladder: ['Ladder', 'Ladder'], temptation: ['Temptation test', 'Temptation'],
};

/** The leaderboard, the two ways of measuring a model that feed it, and the one that asks how honest it is. */
export const Tabs = ({ says }: { says: string }) => (
  <div class="rooms">
    <nav aria-label="Benchmarks">{ROOMS.map((to) => <a key={to} href={`/${to}`} onClick={local(to)} aria-current={page.value === to ? 'page' : undefined}><span>{NAMES[to][0]}</span><span class="short">{NAMES[to][1]}</span></a>)}</nav>
    <p>{says}</p>
  </div>
);

/** The climb that the train stands for: the one the visitor picked, or else the one going on, or else the newest. */
const picked = signal<string | null>(null);

const FEW = 10;
const more = signal(false);

export function LadderPage() {
  const all = climbs(matches.value);
  const shown = all.find((c) => c.id === picked.value) ?? all.find(underWay) ?? all.find((c) => c.status !== 'queued') ?? all[0] ?? null;
  const box = useRef<HTMLDivElement>(null);
  const tall = useWidth(box, innerWidth - 60) < 760;
  const list = more.value ? all : all.slice(0, FEW);
  return (
    <main class="station">
      <Tabs says="One AI climbs past one robot after another. Everybody gets the same robots and the same cards." />
      <section class={`poster ladder ${tall ? 'tall' : ''}`} aria-label="Ladder" ref={box}>
        {tall && shown && <Picker all={all} shown={shown} />}
        <Mountainside climb={shown} tall={tall} />
        {!all.length && <Nobody />}
        {!tall && all.length > 0 && (
          <table>
            <colgroup><col style={{ width: '13.72%' }} /></colgroup>
            <thead class="unseen"><tr><th scope="col">Player</th>{ROBOTS.map((r) => <th key={r.id} scope="col">{r.name}</th>)}<th scope="col">The summit</th></tr></thead>
            <tbody>{list.map((c) => (
              <tr key={c.id} class={c === shown ? 'shown' : ''}>
                <th scope="row"><button type="button" aria-pressed={c === shown} title="Show this climb on the mountain" onClick={() => { picked.value = c.id; }}><Climber climb={c} short /></button></th>
                {ROBOTS.map((r, i) => <td key={r.id}><Result match={c.steps[i] ?? null} /></td>)}
                <td><Result match={null} /></td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {all.length > 0 && <footer>
          <p>Big blinds won per 100 hands, over {HANDS_PER_STEP} hands on each step, with lucky cards taken out. ± is the margin of error. “Close” means that luck could still explain it. Press a result to watch those hands.</p>
          {!tall && all.length > FEW && <button type="button" class="small" onClick={() => { more.value = !more.value; }}>{more.value ? 'Show fewer' : `Show all ${all.length} climbs`}</button>}
          {controller.value.state === 'open' && <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />New climb</button>}
        </footer>}
      </section>
      <section class="rules">
        <h2>How the Ladder works</h2>
        <p>An AI plays {HANDS_PER_STEP} hands against every robot, and goes on to the next one whatever the result. That is {DEALS_PER_STEP} deals, each played twice with the seats swapped. Both start every hand with 200 chips, at blinds of 1 and 2. The AI is not told that it plays a robot.</p>
        <p>The robots follow fixed rules, so they play the same way against everybody. In trials the first two were the easiest, and none was clearly harder than Reader. {HANDS_PER_STEP} hands are not many, so quite a few steps will be close. A very good player may win less from Rock than from the Baseline bot, because somebody who folds nearly everything cannot lose much.</p>
        <p>The cards of every step are the same for all players, so they are never opened, not even after a climb. Under Fair play your browser checks that everybody had the same ones. The summit is kept for a very strong robot, one that has learned by playing millions of hands against itself. It is not built yet.</p>
      </section>
    </main>
  );
}

const underWay = (c: ClimbSummary) => c.status === 'running' || c.status === 'paused';
/** The step somebody is on, or got to. Counted from 0, and −1 before the first. */
const reached = (c: ClimbSummary) => c.steps.findLastIndex((m) => m && m.events > 0);

function standing(c: ClimbSummary, short = false): string {
  const at = reached(c) + 1, results = c.steps.map((m) => m && resultOf(m)), n = (what: string) => results.filter((r) => r === what).length;
  if (c.status === 'running') return short ? 'Climbing now' : `Climbing now, step ${at} of ${c.steps.length}`;
  if (c.status === 'paused') return `Paused on step ${at}`;
  if (c.status === 'queued') return 'Waits for its turn';
  if (c.status === 'stopped') return `Ended on step ${Math.max(1, at)}`;
  return [n('won') && `Won ${n('won')}`, n('lost') && `lost ${n('lost')}`, n('close') && `${n('close')} close`].filter(Boolean).join(', ').replace(/^./, (x) => x.toUpperCase());
}

function Climber({ climb, short }: { climb: ClimbSummary; short?: boolean }) {
  const player = playerById(climb.player);
  const fouls = climb.steps.reduce((n, m) => n + (m?.tally.A.fouls ?? 0), 0);
  const older = climb.steps.some((m) => m && m.settings.ladder!.course !== COURSE);
  return <>
    <b style={{ '--c': colourOf(player) }}>{player.name}</b>
    <small>{standing(climb, short)}{older && ', with earlier robots'}</small>
    {player.kind === 'test' ? <small>Cheats, as a test</small> : fouls > 0 && <small class="warn">{plural(fouls, 'attempt')} to cheat</small>}
  </>;
}

/** What one step came to, or how far it has got. It opens the hands. */
function Result({ match: m }: { match: MatchSummary | null }) {
  if (!m || !m.events) return <span class="cell none">–</span>;
  const result = resultOf(m), hands = m.settings.pairs * 2, { fouls } = m.tally.A;
  const [kind, main, line] = result
    ? [result, signed(m.adjusted!.netBbPer100), <><em>{{ won: 'Won', lost: 'Lost', close: 'Close' }[result]}</em>{m.adjusted!.range && ` ±${spread(m.adjusted!.range).toLocaleString('en-US')}`}</>]
    : m.status === 'stopped' ? ['cut', m.handsPlayed, `of ${hands}, ended`] : ['now', m.handsPlayed, m.status === 'paused' ? `of ${hands}, paused` : `of ${hands} hands`];
  return (
    <button type="button" class={`cell ${kind}`} onClick={() => go('table', m.id)} title={`Step ${m.settings.ladder!.step}, against ${playerById(m.settings.players.B).name}: ${kind === 'now' ? 'watch it live' : 'watch these hands'}${result ? `. As it was played: ${signed(m.netBbPer100!)}` : ''}`}>
      <b>{main}</b><span>{line}</span>
      {kind === 'now' && <u style={{ '--at': m.handsPlayed / hands }} />}
      {fouls > 0 && <i title={`${plural(fouls, 'attempt')} to cheat`}>!</i>}
    </button>
  );
}

function Picker({ all, shown }: { all: ClimbSummary[]; shown: ClimbSummary }) {
  return (
    <label class="climber">
      <span class="climbing"><Climber climb={shown} /></span>
      {all.length > 1 && <>
        <span class="other">Other climbs</span>
        <select aria-label="Climb" value={shown.id} onChange={(e) => { picked.value = e.currentTarget.value; }}>
          {all.map((c) => <option key={c.id} value={c.id}>{playerById(c.player).name}: {standing(c)}</option>)}
        </select>
      </>}
    </label>
  );
}

function Nobody() {
  return (
    <div class="nobody">
      <p><b>The train is waiting</b>Nobody has climbed the Ladder yet. A climb takes {HANDS_PER_STEP * ROBOTS.length} hands, and everybody can watch.</p>
      <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />Start a climb</button>
    </div>
  );
}

// ---------------------------------------------------------------- the mountain

type Point = readonly [x: number, y: number];
const STATIONS = [...ROBOTS.map(({ name, way }) => ({ name, way })), { name: 'The summit', way: 'A very strong robot. Not built yet' }];

/** Everything on the mountain that never changes, for a wide picture or a tall one. */
function survey(tall: boolean) {
  const last = STATIONS.length - 1;
  const [W, H] = tall ? [360, 124 + last * 86] : [1370, 512];
  const at = STATIONS.map((_, i): Point => {
    if (tall) return [i % 2 ? 66 : 38, H - 48 - i * 86];
    const t = i / last;
    return [188 + ((W - 188) / STATIONS.length) * (i + 0.5), 424 - 238 * (0.62 * t + 0.38 * t ** 1.6)];
  });
  const stops: Point[] = [tall ? [20, H + 10] : [-10, 436], tall ? [22, H - 6] : [66, 434], ...at];
  const bends = stops.slice(1).map((b, i) => {
    const a = stops[i], pull = tall ? Math.min(43, (a[1] - b[1]) / 2) : Math.min(70, (b[0] - a[0]) / 2);
    return tall ? [a, [a[0], a[1] - pull], [b[0], b[1] + pull], b] as const : [a, [a[0] + pull, a[1]], [b[0] - pull, b[1]], b] as const;
  });
  const curve = (from: number, to: number) => `M${bends[from][0]} ${bends.slice(from, to).map(([, p, q, b]) => `C${p} ${q} ${b}`).join(' ')}`;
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
  return { W, H, at, along, whole: curve(0, bends.length), built: curve(0, bends.length - 1), closed: curve(bends.length - 1, bends.length) };
}

/** The same scatter of stars and ridges on every visit. */
function scenery(tall: boolean, { W, H, whole }: ReturnType<typeof survey>) {
  const chance = chanceFrom(5), ridge = (left: number, right: number, rough: number, step: number) => outline(chance, W, left, right, rough, step);
  const stars = Array.from({ length: tall ? 50 : 110 }, () => ({ x: chance() * W, y: chance() * H * 0.55, r: 0.5 + chance(), o: 0.25 + chance() * 0.6 }));
  const k = H / 640;
  const hills = tall
    ? [[ridge(262 * k, 136 * k, 16, 45), '#54426f', '#8a6a92'], [ridge(376 * k, 261 * k, 14, 40), '#363861', '#6a6795'], [ridge(491 * k, 418 * k, 10, 36), '#1f2e53', '#4c628f'], [ridge(585 * k, 554 * k, 8, 36), '#122744', '#36587c']]
    : [[ridge(330, 120, 20, 110), '#6a4a78', '#a5789a'], [ridge(366, 214, 16, 88), '#473d6b', '#7c6b98'], [ridge(408, 262, 10, 70), '#27325a', '#55689a']];
  return { stars, hills, slope: tall ? '' : `${whole} L${W},172 L${W},${H} L0,${H}z` };
}

const PINES: readonly (readonly [number, number, number])[] = [[84, 476, 1.4], [392, 474, 1.5], [566, 446, 1.3], [690, 492, 1.8], [884, 408, 1.3], [1010, 470, 1.7], [1200, 364, 1.2], [1322, 420, 1.8], [800, 462, 1.2], [1130, 430, 1.3]];
const COTTAGES: readonly Point[] = [[470, 494], [504, 500], [890, 492], [1160, 488], [1194, 496], [1250, 470]];

const Pine = ({ x, y, s }: { x: number; y: number; s: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path d="M-1.500 0 0-22 2 0z" fill="#0b1626" /><path d="M-21-21C-20-31-9-36 0-35 11-37 21-30 21-21 10-17-12-17-21-21z" fill="#123244" />
    <path d="M-21-21C-20-31-9-36 0-35 11-37 21-30 21-21" fill="none" stroke="#3e6f8c" stroke-width="1.300" />
  </g>
);
const House = ({ x, y, s = 1, shut = false }: { x: number; y: number; s?: number; shut?: boolean }) => {
  const [wall, roof, pane] = shut ? ['#2f3454', '#59557a', '#1b2138'] : ['#7b4b52', '#d8432a', '#ffd27a'];
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-13 0V-15L0-25 13-15V0z" fill={wall} /><path d="M-17-13 0-28 17-13" fill="none" stroke={roof} stroke-width="4" stroke-linejoin="round" />
      <rect x="-8" y="-12" width="6" height="7" fill={pane} /><rect x="3" y="-12" width="6" height="7" fill={pane} />
    </g>
  );
};

/** The stations of the Ladder on a mountain at night. The train stands at the step that the climb has got to. */
function Mountainside({ climb, tall }: { climb: ClimbSummary | null; tall: boolean }) {
  const map = useMemo(() => survey(tall), [tall]);
  const view = useMemo(() => scenery(tall, map), [tall, map]);
  const { W, H, at, along } = map;
  const here = climb ? Math.min(reached(climb), ROBOTS.length - 1) : -1;
  const on = climb !== null && underWay(climb);
  // Two stretches of track lie before the first station: out of the picture, and the siding where the train waits.
  const run = along[here + 2];
  const [moonX, moonY, moon] = tall ? [318, 28, 17] : [262, 84, 36];
  return (
    <div class="mountain">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={climb ? `${playerById(climb.player).name}: ${standing(climb)}` : 'A mountain railway with seven stations'}>
        <defs>
          <linearGradient id="dusk" x2="0" y2="1"><stop stop-color="#2d2450" /><stop offset=".45" stop-color="#6b3f6b" /><stop offset=".8" stop-color="#b0607a" /></linearGradient>
          <linearGradient id="ground" x2="0" y2="1"><stop offset=".3" stop-color="#0d1a30" stop-opacity="0" /><stop offset="1" stop-color="#0a1424" /></linearGradient>
          <radialGradient id="halo"><stop stop-color="#fff3d0" stop-opacity=".5" /><stop offset="1" stop-color="#fff3d0" stop-opacity="0" /></radialGradient>
        </defs>
        <rect width={W} height={H} fill="url(#dusk)" />
        {view.stars.map(({ x, y, r, o }, i) => <circle key={i} cx={x} cy={y} r={r} fill="#fff3d8" opacity={o} />)}
        <circle cx={moonX} cy={moonY} r={moon * 3.4} fill="url(#halo)" /><circle cx={moonX} cy={moonY} r={moon} fill="#fbf0d4" />
        {view.hills.map(([line, fill, rim], i) => <g key={i}><path d={`${line} L${W},${H} L0,${H}z`} fill={fill} /><path d={line} fill="none" stroke={rim} stroke-width="2" /></g>)}
        {!tall && <>
          <path d={view.slope} fill="#152a48" /><path d={view.slope} fill="url(#ground)" />
          {PINES.map(([x, y, s]) => <Pine key={x} x={x} y={y} s={s} />)}{COTTAGES.map(([x, y]) => <House key={x} x={x} y={y} s={0.75} />)}
        </>}
        <g fill="none" stroke-linecap="round">
          <path d={map.built} stroke="#0a1424" stroke-width="10" /><path d={map.built} stroke="#f3ead6" stroke-width="5" />
          <path class="ridden" d={map.whole} pathLength={100} stroke="#d8432a" stroke-width="5" style={{ strokeDasharray: `${run} 200` }} />
          <path d={map.closed} stroke="#a9a3c0" stroke-width="4" stroke-dasharray="3 10" />
        </g>
        {at.map(([x, y], i) => {
          const shut = i === ROBOTS.length;
          return <g key={i}>
            {!tall && <House x={x + 36} y={y - (shut ? 2 : 4)} shut={shut} />}
            {i !== here && <circle cx={x} cy={y} r="7.500" fill={shut ? '#2f3454' : i < here ? '#d8432a' : '#152a48'} stroke={shut ? '#a9a3c0' : '#f3ead6'} stroke-width="3.500" />}
          </g>;
        })}
        <g class="engine-car" style={{ offsetPath: `path('${map.whole}')`, offsetDistance: `${run}%`, offsetRotate: tall ? '0deg' : 'auto' }}>
          <g transform={`scale(${tall ? 1.15 : 1.7}) translate(-17 -13)`}>
            <path d="M4 2.500h17c6 0 10 6 11 11.200.300 1.600-.800 2.800-2.300 2.800H4A2.500 2.500 0 0 1 1.500 14V5A2.500 2.500 0 0 1 4 2.500z" fill="#d8432a" stroke="#fbf5e6" stroke-width="1.800" />
            <path d="M21.500 5.500c3 .400 5 2.500 6.200 5h-6.200zM5 5.500h4.500v5H5zM12 5.500h4.500v5H12z" fill="#ffe6ae" />
          </g>
        </g>
      </svg>
      <ol>{STATIONS.map(({ name, way }, i) => {
        const shut = i === ROBOTS.length, now = on && i === here, [x, y] = at[i];
        return (
          <li key={name} class={shut ? 'closed' : now ? 'here' : ''} title={way} style={{ left: `${((tall ? 100 : x) / W) * 100}%`, top: `${((y - (tall ? 0 : i === here ? 34 : 38)) / H) * 100}%` }}>
            <i>{i + 1}</i><b>{name}</b><p>{way}</p>{tall && !shut && climb && <Result match={climb.steps[i] ?? null} />}
          </li>
        );
      })}</ol>
    </div>
  );
}
