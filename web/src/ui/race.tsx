import { useMemo, useRef } from 'preact/hooks';
import { dealsIn, DEALS_FOR_GAP, leaderIn, type Comparison } from '../../../shared/compare.ts';
import { ROBOTS } from '../../../shared/ladder.ts';
import type { PlayerId } from '../../../shared/protocol.ts';
import { chanceFrom, ridge } from '../art/hills.ts';
import { skyOf } from '../art/skies.ts';
import { count, plural, signed } from '../words.ts';
import { narrow, useWidth } from './size.ts';

/** One of the two climbers. When both come from one company, the second wears charcoal, as at the table. */
export interface Racer { id: PlayerId; name: string; detail: string; portrait: string; colour: string }

/** What the sign over the tracks says. */
function verdict(racers: [Racer, Racer], found: Comparison): { title: string; line: string } {
  const all = dealsIn(found).length, { gap, over } = found;
  if (!gap) return { title: 'Too early to say', line: all ? `${plural(all, 'deal')} with the same cards so far. It takes ${DEALS_FOR_GAP} against one robot.` : 'They have not played the same cards yet.' };
  const lead = count(Math.round(Math.abs(gap.lead))), i = gap.lead > 0 ? 0 : 1, ahead = racers[i].name, behind = racers[1 - i].name, margin = count(Math.round(gap.margin));
  const deals = `${over < ROBOTS.length ? `So far, against ${over} of the 6 robots` : `After ${plural(all, 'deal')} with the same cards`}`;
  if (leaderIn(gap) !== null) return { title: `${ahead} is ahead`, line: `${deals}, it leads ${behind} by ${lead}, give or take ${margin}.` };
  return { title: 'Too close to call', line: lead === '0' ? `${deals}, the two are level, give or take ${margin}.` : `${deals}, ${ahead} is ${lead} in front of ${behind}, give or take ${margin}.` };
}

/** Where everything stands, for a wide picture and for a phone: the rails of both tracks, how big the trains are, and the ruler. */
export const WIDE = { H: 456, far: { y: 243, s: 0.85 }, near: { y: 400, s: 1 }, ruler: { y: 413, h: 35 }, land: 206, from: 0.35, left: 0.35, right: 46, apart: 66 };
export const TALL = { H: 238, far: { y: 100, s: 0.5 }, near: { y: 194, s: 0.6 }, ruler: { y: 202, h: 28 }, land: 80, from: 0.4, left: 0.03, right: 12, apart: 44 };
const STEPS = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

/**
 * A photo finish at night. The leader runs on the far track, so its nose shows ahead of the other one. The distance between
 * the two noses is the lead, and the lit part of the ruler is where the leader's nose could really be.
 */
export function Race({ racers, found, set }: { racers: [Racer, Racer] | null; found: Comparison | null; set: number }) {
  const box = useRef<HTMLDivElement>(null), W = Math.max(300, useWidth(box, innerWidth - 60)), tall = narrow.value, g = tall ? TALL : WIDE;
  const gap = found?.gap ?? null, lead = Math.abs(gap?.lead ?? 0), margin = gap?.margin ?? 0, apart = Math.max(margin, found?.apart ?? 0), first = gap && gap.lead < 0 ? 1 : 0;
  // As large as possible, with the whole margin in the picture and enough of the second train to see who drives it.
  const low = Math.min(0, lead - apart), high = lead + apart || 1, room = W * (1 - g.left) - g.right;
  let scale = Math.min(tall ? 1.6 : 3, room / (high - low));
  const zero = Math.max(W * g.from, W * g.left + (room - (high - low) * scale) / 2 - low * scale);
  scale = Math.min(scale, (W - g.right - zero) / high);
  const x = (v: number) => zero + v * scale, step = STEPS.find((n) => n * scale >= g.apart) ?? STEPS.at(-1)!;
  const marks = Array.from({ length: Math.floor((W - zero) / scale / step) + Math.floor(zero / scale / step) + 1 }, (_, i) => (i - Math.floor(zero / scale / step)) * step);
  const sign = racers && found ? verdict(racers, found) : { title: 'Card by card', line: 'Two AIs, the very same cards, and every move where they went different ways.' };
  const { ruler } = g, nose = (at: { y: number; s: number }) => at.y - 57 * at.s;
  return (
    <div class="race" ref={box}>
      <header><h2>{sign.title}</h2><p>{sign.line}</p></header>
      <svg width="100%" height={g.H} role="img" aria-label={`${sign.title}. ${sign.line}`}>
        <Night W={W} set={set} g={g} />
        {gap && <rect x={x(lead - margin)} y={g.land} width={2 * margin * scale} height={ruler.y - g.land} fill="url(#r-beam)" />}
        <Rails y={g.far.y} s={g.far.s} W={W} /><Train racer={racers?.[first]} x={x(lead)} {...g.far} name="far" />
        {racers && gap && <Plumb x={x(lead)} from={nose(g.far)} to={ruler.y} />}
        <Rails y={g.near.y} s={g.near.s} W={W} /><Train racer={racers?.[1 - first]} x={x(0)} {...g.near} name="near" />
        {racers && gap && <Plumb x={x(0)} from={nose(g.near)} to={ruler.y} />}
        <g>
          <rect y={ruler.y} width={W} height={g.H - ruler.y} fill="#0a1220" /><rect y={ruler.y} width={W} height={ruler.h} fill="#efe5c9" />
          {gap && <><rect x={x(lead - apart)} y={ruler.y} width={2 * apart * scale} height={ruler.h} fill="#f3d684" opacity=".75" /><rect x={x(lead - margin)} y={ruler.y} width={2 * margin * scale} height={ruler.h} fill="#f5bd2c" /></>}
          <path d={`M0 ${ruler.y}H${W}`} stroke="#fffaf0" stroke-width="2" />
          {gap && <g stroke="#1b211f">
            {marks.flatMap((v) => [0.2, 0.4, 0.6, 0.8].map((f) => <path key={v + f} d={`M${x(v + f * step)} ${ruler.y}v5`} stroke-width="1" opacity=".55" />))}
            {marks.map((v) => <path key={v} d={`M${x(v)} ${ruler.y}v${v ? 9 : 11}`} stroke-width={v ? 1.5 : 2.5} />)}
          </g>}
          {gap && marks.map((v) => x(v) > 24 && x(v) < W - 24 && <text key={v} class="tick" x={x(v)} y={ruler.y + ruler.h - (tall ? 6 : 8)} text-anchor="middle">{v ? signed(v) : 'Level'}</text>)}
          {racers && gap && [[x(0), racers[1 - first], -1] as const, [x(lead), racers[first], 1] as const].map(([at, r, side]) => (
            // Two that are level share one pointer, half and half.
            <path key={r.id} d={lead * scale < 9 ? `M${at} ${ruler.y + 10}l${9 * side}-17h${-9 * side}z` : `M${at} ${ruler.y + 10}l-8.500-16h17z`} fill={r.colour} stroke="#fffaf0" stroke-width="2" stroke-linejoin="round" />
          ))}
        </g>
      </svg>
    </div>
  );
}

/** From the nose of a train straight down to the ruler. */
export const Plumb = ({ x, from, to }: { x: number; from: number; to: number }) => <path d={`M${x} ${from}V${to}`} stroke="#fff6dc" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" />;

export const Rails = ({ y, s, W }: { y: number; s: number; W: number }) => {
  const every = 22 * s, n = Math.ceil(W / every) + 1;
  return (
    <g>
      <path d={`M0 ${y + 3 * s}H${W}V${y + 17 * s}H0z`} fill="#0d1626" opacity=".85" />
      <path d={Array.from({ length: n }, (_, i) => `M${i * every} ${y + 5 * s}h${11 * s}`).join('')} stroke="#4a4038" stroke-width={5 * s} />
      <path d={`M0 ${y + 1.5 * s}H${W}`} stroke="#c9c2b4" stroke-width={3 * s} /><path d={`M0 ${y + 11 * s}H${W}`} stroke="#8b8478" stroke-width={2 * s} />
    </g>
  );
};

export function Night({ W, set, g }: { W: number; set: number; g: typeof WIDE }) {
  const sky = skyOf(set), { H, land } = g, far = land / 214;
  const { stars, hills, pines } = useMemo(() => {
    const chance = chanceFrom(31);
    return {
      stars: Array.from({ length: Math.round(W / 11) }, () => ({ x: chance() * W, y: chance() * land * 0.8, r: 0.5 + chance() * 0.9, o: 0.25 + chance() * 0.65 })),
      hills: [ridge(chance, W + 160, land * 0.72, land * 0.5, 22 * far, 132 * far), ridge(chance, W + 160, land * 0.86, land * 0.7, 15 * far, 104 * far), ridge(chance, W + 160, land * 0.98, land * 0.88, 9 * far, 84 * far)],
      pines: Array.from({ length: Math.ceil(W / (74 * far)) }, (_, i) => ({ x: (i + chance() * 0.7) * 74 * far, y: land + (6 + chance() * 16) * far, s: (0.7 + chance() * 0.6) * far })),
    };
  }, [W, land]);
  const every = 176 * Math.max(0.6, far), poles = Array.from({ length: Math.ceil(W / every) + 1 }, (_, i) => (i + 0.35) * every), top = land - 62 * far, foot = g.far.y;
  return <>
    <defs>
      <linearGradient id="r-air" x2="0" y2="1">{sky.air.map((colour, i) => <stop key={i} offset={[0, 0.5, 0.95][i]} stop-color={colour} />)}</linearGradient>
      <linearGradient id="r-land" x2="0" y2="1"><stop stop-color={sky.slope} /><stop offset="1" stop-color="#0a1322" /></linearGradient>
      <radialGradient id="r-moon"><stop stop-color={sky.light.glow} stop-opacity=".5" /><stop offset="1" stop-color={sky.light.glow} stop-opacity="0" /></radialGradient>
      <linearGradient id="r-beam" x2="0" y2="1"><stop stop-color="#ffd766" stop-opacity="0" /><stop offset=".5" stop-color="#ffd766" stop-opacity=".16" /><stop offset="1" stop-color="#ffd766" stop-opacity=".5" /></linearGradient>
      <linearGradient id="r-lamp" x2="1"><stop stop-color="#fff1c4" stop-opacity=".75" /><stop offset="1" stop-color="#fff1c4" stop-opacity="0" /></linearGradient>
      <linearGradient id="r-paint" x2="0" y2="1"><stop stop-color="#e6ebd9" /><stop offset="1" stop-color="#b3be9f" /></linearGradient>
      <radialGradient id="r-glow" cy=".35" r=".8"><stop stop-color="#ffeab8" /><stop offset="1" stop-color="#e09a4a" /></radialGradient>
    </defs>
    <rect width={W} height={land + 20} fill="url(#r-air)" />
    <g opacity={Math.min(1, sky.stars)}>{stars.map(({ x, y, r, o }, i) => <circle key={i} cx={x} cy={y} r={r} fill="#fff3d8" opacity={o} />)}</g>
    <circle cx={W * 0.86} cy={land * 0.34} r={92 * far} fill="url(#r-moon)" /><circle cx={W * 0.86} cy={land * 0.34} r={27 * far} fill={sky.light.colour} />
    {hills.map((line, i) => <g key={i}><path d={`${line} L${W + 160} ${H} L0 ${H}z`} fill={sky.wide[i][0]} /><path d={line} fill="none" stroke={sky.wide[i][1]} stroke-width="1.500" /></g>)}
    <rect y={land} width={W} height={H - land} fill="url(#r-land)" />
    {pines.map(({ x, y, s }, i) => <g key={i} transform={`translate(${x} ${y}) scale(${s})`}><path d="M-1.500 0 0-22 2 0z" fill="#0b1626" /><path d="M-21-21C-20-31-9-36 0-35 11-37 21-30 21-21 10-17-12-17-21-21z" fill={sky.trees[0]} /><path d="M-21-21C-20-31-9-36 0-35 11-37 21-30 21-21" fill="none" stroke={sky.trees[1]} stroke-width="1.300" /></g>)}
    <g stroke="#0c1424" fill="none">
      {poles.map((x) => <g key={x}><path d={`M${x} ${top}V${foot}`} stroke-width={4 * far} /><path d={`M${x - 13 * far} ${top + 8 * far}h${26 * far}`} stroke-width={3.5 * far} /></g>)}
      <path d={poles.slice(1).map((x, i) => [-11, 11].map((o) => `M${poles[i] + o * far} ${top + 7 * far}Q${(x + poles[i]) / 2} ${top + 25 * far} ${x + o * far} ${top + 7 * far}`).join('')).join('')} stroke-width="1.200" opacity=".8" />
    </g>
  </>;
}

const Wheels = ({ x }: { x: number }) => (
  <g transform={`translate(${x} -10.500)`}>
    <rect x="-28" y="-14" width="56" height="10" rx="3" fill="#20262b" />
    {[-16, 16].map((at) => <g key={at}><circle cx={at} r="10.500" fill="#171c20" /><circle cx={at} r="7" fill="#59616a" /><circle cx={at} r="2.500" fill="#171c20" /></g>)}
  </g>
);

/** A train that comes in from the left, with its nose at `x`. The driver looks out of the big window. Without one it is an empty train in the dark. */
export function Train({ racer, x, y, s, name }: { racer?: Racer; x: number; y: number; s: number; name: string }) {
  const c = racer?.colour ?? '#3f5a50', coaches = Math.max(1, Math.ceil((x / s - 246) / 196));
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <defs>
        <linearGradient id={`r-${name}`} x2="0" y2="1"><stop style={{ stopColor: `color-mix(in srgb, ${c} 76%, #fff)` }} /><stop offset=".3" stop-color={c} /><stop offset="1" style={{ stopColor: `color-mix(in srgb, ${c} 70%, #000)` }} /></linearGradient>
        <clipPath id={`r-pane-${name}`}><rect x="-222" y="-156" width="92" height="82" rx="9" /></clipPath>
      </defs>
      {racer && <path d="M-20-70 250-104V-22L-20-62z" fill="url(#r-lamp)" opacity=".7" />}
      {Array.from({ length: coaches }, (_, i) => (
        <g key={i} transform={`translate(${-441 - i * 196} 0)`}>
          <path d="M-6-31H202V-24H-6z" fill="#2a2f33" /><Wheels x={42} /><Wheels x={148} />
          <path d="M2-158C2-168 12-173 26-174H164C178-173 188-168 188-158z" fill="#39463f" /><path d="M2-160H188V-23H2z" fill="url(#r-paint)" />
          <path d="M2-53H188V-23H2z" fill={c} /><path d="M2-54H188" stroke="#c79a45" stroke-width="2.500" />
          {[16, 58, 100, 142].map((at) => <g key={at}><rect x={at} y="-142" width="32" height="66" rx="6" fill={racer ? 'url(#r-glow)' : '#26343a'} stroke="#8a6a35" stroke-width="2.500" />{racer && <path d={`M${at + 2}-140h9c0 24-3 46-9 56zM${at + 30}-140h-9c0 24 3 46 9 56z`} fill="#8e2f28" opacity=".85" />}</g>)}
        </g>
      ))}
      <Wheels x={-67} /><Wheels x={-195} />
      <g transform="translate(11 -204.500) scale(-1 1)">
        <path d="M256 40H142C104 40 84 52 66 80C38 88 16 112 12 146C10 164 12 174 18 182H256z" fill={`url(#r-${name})`} />
        <path d="M256 40H142C104 40 84 52 66 80" fill="none" style={{ stroke: `color-mix(in srgb, ${c} 45%, #fff)` }} stroke-width="2.500" /><path d="M150 32h74l6 9h-86z" fill="#39322f" />
        <path d="M12 145C52 128 110 136 256 136V148C124 150 66 144 11 160z" fill="#f3ead6" />
        <path d="M78 82C92 60 106 53 124 52V84z" fill="#22344a" stroke="#f3ead6" stroke-width="3" /><path d="M90 78C98 66 106 60 116 58L104 80z" fill="#6f8fae" opacity=".8" />
        <circle cx="34" cy="133" r="10" fill={racer ? '#fff6d8' : '#5d6a64'} stroke="#1b211f" stroke-opacity=".6" stroke-width="3" /><path d="M18 182H256V188H22z" fill="#2a2f33" />
      </g>
      <g clip-path={`url(#r-pane-${name})`}><rect x="-222" y="-156" width="92" height="82" fill={racer ? 'url(#r-glow)' : '#26343a'} />{racer && <image href={racer.portrait} x="-222" y="-159" width="92" height="92" />}</g>
      <rect x="-222" y="-156" width="92" height="82" rx="9" fill="none" stroke="#f3ead6" stroke-width="3.500" />
      {racer && <text class="driver" x="-128" y="-32" text-anchor="middle" style={{ fontSize: `${Math.min(19, 330 / racer.name.length)}px` }}>{racer.name}</text>}
    </g>
  );
}
