import { Fragment } from 'preact';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { DEALS_PER_STEP, HANDS_PER_STEP, ROBOTS } from '../../../shared/ladder.ts';
import { playerById } from '../../../shared/players.ts';
import type { Leaderboard, RatedStanding, Standing, Tie } from '../../../shared/protocol.ts';
import { DEALS_FOR_RATING, MARGIN_FOR_PLACE, PRACTICE } from '../../../shared/rating.ts';
import { MOST_CLIMBS } from '../../../shared/ties.ts';
import { chanceFrom, ridge } from '../art/hills.ts';
import { colourOf } from '../art/palette.ts';
import { controller } from '../control.ts';
import { leaderboard, loadLeaderboard } from '../state.ts';
import { count, listed, nth, plural, signed } from '../words.ts';
import { setUp } from './deal.tsx';
import { Mountain } from './icons.tsx';
import { CompareLink, Tabs } from './ladder.tsx';
import { useWidth } from './size.ts';

export function LeaderboardPage() {
  useEffect(() => { void loadLeaderboard(); }, []);
  const board = leaderboard.value, climbers = board?.players.filter((p) => p.climbs) ?? [];
  return (
    <main class="station">
      <Tabs says="One rating for every AI, from the Ladder and the Benchmark battles together." />
      <section class="poster board" aria-label="Leaderboard">
        <Arrival board={board} />
        {board && (board.players.length ? <Ratings {...board} /> : <Nobody />)}
        {board && board.waiting.length > 0 && <Waiting waiting={board.waiting} />}
        {board && board.players.length > 0 && <footer>
          <p>Big blinds won per 100 hands from the six robots of the Ladder, on average. ± is the margin of error: with 95% confidence the true rating is no further off than that. Players are tied as long as luck could still explain the difference between them. A question mark means that it is too early for a place.</p>
          {climbers.length > 1 && <CompareLink a={climbers[0].player} b={climbers[1].player} />}
          {controller.value.state === 'open' && <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />New climb</button>}
        </footer>}
      </section>
      <section class="rules">
        <h2>How the rating works</h2>
        <p>The six robots of the Ladder are the yardstick, because they never change. A rating says what a player wins from them per 100 hands, on average, with lucky cards taken out. Zero is as good as the average robot. After one climb the rating is simply the average of its six steps.</p>
        <p>A Benchmark battle counts as well. It shows how far apart two players are, so it can rate somebody who has never climbed, through an opponent who has a rating. That is less sure: a player can do well against one style and badly against another. How much that matters was measured in {PRACTICE.matches} practice matches of 1,000 deals each, and it is part of the margin.</p>
        <p>Only plain poker with 200 chips each counts, so that every number means the same. Tells, win chance questions, other numbers of chips, final tables and tests with the card sharp stay out. Every extra climb brings new cards, so it counts in full and makes the ± smaller. Only a climb that was ended early is taken again with the same cards, and that counts as a second look at the same deals. A rating takes at least {DEALS_FOR_RATING} deals, and a place a margin of {MARGIN_FOR_PLACE} or less, which one climb is enough for.</p>
        <p>Players are tied as long as luck could still explain the difference between them. A place says how many are clearly better, so somebody with a wide ± can stand above a slightly better rating. Those who climbed with the same cards had much of the same luck, and the places allow for that.</p>
        <p>How many more climbs it takes is a forecast. With that many, the chance that one of those who are tied is clearly ahead of the others is about even. It takes today’s ratings for the best guess, so it changes with every climb. Two who play equally well may stay tied however often they climb, and that is a result as well.</p>
      </section>
    </main>
  );
}

const placeOf = ({ places }: RatedStanding): string => (places ? nth(places[0]) : '?');
/** Those it shares its place with. Somebody can also be too close to call with players on other places only, and then has a place of its own. */
const tieOf = ({ ties }: Leaderboard, { player }: RatedStanding): Tie | undefined => ties.find((t) => t.players.includes(player));
/** Two versions of one model can share a short name, and then the rest of it has to be there as well. */
function nameAmong(id: string, all: readonly Standing[]): string {
  const { name, detail } = playerById(id);
  return all.some((p) => p.player !== id && playerById(p.player).name === name) ? `${name} ${detail}` : name;
}
const portraitOf = (id: string) => { const { character } = playerById(id); return `/portraits/${character}.webp`; };
const played = ({ deals, climbs, battles }: Standing) => [climbs && plural(climbs, 'climb'), battles && plural(battles, 'battle'), plural(deals, 'deal')].filter(Boolean).join(', ');

// ---------------------------------------------------------------- the ratings

function Ratings(board: Leaderboard) {
  const { players } = board;
  const plot = useRef<HTMLTableCellElement>(null);
  const room = useWidth(plot, 600);
  const robots = ROBOTS.map((r) => ({ ...r, at: PRACTICE.robots[r.id] }));
  const low = Math.min(...robots.map((r) => r.at), ...players.map((p) => p.rating - p.margin)), high = Math.max(...robots.map((r) => r.at), ...players.map((p) => p.rating + p.margin));
  const x = (v: number) => 3 + ((v - low) / (high - low)) * 94;
  // Names that would run into each other go one line up. Where that takes too many lines, one name stands for all of them.
  const ends: number[] = [];
  const posts = [...robots].sort((a, b) => a.at - b.at).map((r) => {
    const half = r.name.length * 3.6 + 7, middle = (x(r.at) / 100) * room;
    let lane = ends.findIndex((end) => end < middle - half);
    if (lane < 0) lane = ends.length;
    ends[lane] = middle + half;
    return { ...r, lane };
  });
  const crowded = ends.length > 3, lines = crowded ? 1 : ends.length;
  return (
    <table>
      <thead><tr>
        <th scope="col">Place</th><th scope="col">Player</th>
        <th scope="col" class="posts" ref={plot} style={{ height: `${lines * 20 + 14}px` }}>
          <span class="unseen">Rating and its margin of error, next to the robots</span>
          {crowded ? <span aria-hidden="true" class="all" style={{ left: `${(x(posts[0].at) + x(posts.at(-1)!.at)) / 2}%`, bottom: '3px' }}>The six robots</span>
            : posts.map((r) => <span key={r.id} aria-hidden="true" title={`${r.name}, robot: ${signed(r.at)}`} style={{ left: `${x(r.at)}%`, bottom: `${r.lane * 20 + 3}px`, '--lane': r.lane }}>{r.name}</span>)}
        </th>
        <th scope="col">Rating</th>
      </tr></thead>
      <tbody>{players.map((p, i) => {
        const player = playerById(p.player), from = x(p.rating - p.margin), to = x(p.rating + p.margin);
        const says = `${player.name}: ${signed(p.rating)}, give or take ${Math.round(p.margin)}. Between ${signed(p.rating - p.margin)} and ${signed(p.rating + p.margin)}`;
        const tie = tieOf(board, p), last = tie?.players.at(-1) === p.player;
        // Nearly always everybody ties with everybody in the group. Where that is not all of it, the rest has to be said.
        const besides = p.tied.filter((id) => !tie?.players.includes(id)), names = (ids: readonly string[]) => listed(ids.map((id) => nameAmong(id, players)));
        return <Fragment key={p.player}>
          <tr class={`${p.places ? '' : `unsure ${i && players[i - 1].places ? 'first' : ''}`} ${tie ? `tied ${tie.place === 1 ? 'gold' : ''}` : ''}`} style={{ '--c': colourOf(player) }}>
            <td class="place" title={!p.places ? 'Too early for a place' : p.tied.length ? `Too close to call with ${names(p.tied)}` : undefined}>{tie && <small>Tied for </small>}{placeOf(p)}</td>
            <th scope="row"><img src={portraitOf(p.player)} alt="" width="46" height="46" /><b>{player.name} <span>{player.detail}</span></b><small>{played(p)}</small>{besides.length > 0 && <small>{tie ? 'Also too' : 'Too'} close to call with {besides.length > 1 ? `${besides.length} others` : names(besides)}</small>}{p.fouls > 0 && <small class="warn">{plural(p.fouls, 'attempt')} to cheat</small>}</th>
            <td class="reach">
              {posts.map((r) => <i key={r.id} class="post" style={{ left: `${x(r.at)}%` }} />)}
              <span class="bar" style={{ left: `${from}%`, width: `${to - from}%` }} />
              <span class="dot" tabIndex={0} data-tip={says} aria-label={says} style={{ left: `${x(p.rating)}%` }} />
            </td>
            <td class="worth"><b>{signed(p.rating)}</b><small>±{Math.round(p.margin).toLocaleString('en-US')}</small></td>
          </tr>
          {tie && last && <tr class={`untie ${tie.place === 1 ? 'gold' : ''}`}><td colSpan={4}><Untie {...tie} /></td></tr>}
        </Fragment>;
      })}</tbody>
    </table>
  );
}

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
/** After how many more climbs the chance is shown. */
const LOOKS = [1, 3, 5, 10, 20];

/** What it would take to tell those apart who share a place. Whoever leads is what everybody wants to know, so only the first place gets the whole picture. */
function Untie({ place, players, climbs, chances }: Tie) {
  const percent = (n: number) => { const c = Math.round(chances[n - 1] * 100); return c < 1 ? 'under 1%' : c > 99 ? 'over 99%' : `${c}%`; };
  const hands = (n: number) => `${count(n * HANDS_PER_STEP * ROBOTS.length)} hands`;
  return (
    <div class="untying">
      <p><b>{NUMBERS[players.length] ?? players.length} players are tied for {nth(place)}</b> {place === 1 && 'Luck could still explain the difference. '}
        {climbs === null ? `Even ${MOST_CLIMBS} more climbs each would probably not settle it. As far as anybody can tell, they play equally well.`
          : climbs === 1 ? `One more climb each (${hands(1)}) has a ${percent(1)} chance to put one of them clearly ahead.`
            : `About ${climbs} more climbs each (${hands(climbs)}) would give an even chance that one of them is clearly ahead.`}</p>
      {place === 1 && <dl aria-label="The chance that one of them is clearly ahead by then">
        <dt>Chance that it is settled after this many more climbs</dt>
        {LOOKS.map((n) => <div key={n} style={{ '--at': chances[n - 1] }}><dt>{n}</dt><dd>{percent(n)}</dd><i /></div>)}
      </dl>}
    </div>
  );
}

function Nobody() {
  return (
    <div class="nobody">
      <p><b>The carriages are empty</b>Nobody has a rating yet. One climb of the Ladder is enough: {HANDS_PER_STEP * ROBOTS.length} hands against the six robots.</p>
      <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />Start a climb</button>
    </div>
  );
}

const Waiting = ({ waiting }: Pick<Leaderboard, 'waiting'>) => (
  <div class="waiting">
    <h3>No rating yet</h3>
    <ul>{waiting.map((w) => (
      <li key={w.player} style={{ '--c': colourOf(playerById(w.player)) }}><b>{playerById(w.player).name}</b> {playerById(w.player).detail}: {w.why === 'few' ? `${plural(w.deals, 'deal')} so far, and a rating takes ${DEALS_FOR_RATING}` : `${plural(w.deals, 'deal')}, but only against players without a rating`}</li>
    ))}</ul>
  </div>
);

// ---------------------------------------------------------------- the train

/** Everybody with a rating rides through the dawn, the best right behind the engine. Those who share a place share one long sign over their carriages. */
function Arrival({ board }: { board: Leaderboard | null }) {
  const players = board?.players ?? null;
  const order = players?.map((p) => { return `${playerById(p.player).name}, ${p.places ? `${tieOf(board!, p) ? 'tied for ' : ''}${placeOf(p)}` : 'no place yet'}`; }).join('; ');
  const carriage = (p: RatedStanding, place?: string) => <Carriage key={p.player} rated={p} name={nameAmong(p.player, players!)} place={place} />;
  return (
    <div class="arrival">
      <Dawn />
      <svg class="viaduct" width="100%" height="124" aria-hidden="true">
        <defs><pattern id="arch" width="138" height="124" patternUnits="userSpaceOnUse">
          <path d="M0 12H138V124H122V84A53 53 0 0 0 16 84V124H0z" fill="#3b3350" /><path d="M16 124V84A53 53 0 0 1 122 84V124" fill="none" stroke="#7b5a74" stroke-width="3" />
          <path d="M0 24H138M0 44H20M118 44H138M0 64H9M129 64H138" stroke="#2f2942" stroke-width="2" /><path d="M66 12h6l3 19h-12z" fill="#54466a" />
          <path d="M0 4H138V13H0z" fill="#8a6a80" /><path d="M0 3H138" stroke="#f3b98a" stroke-width="2.500" /><path d="M34 4v9M69 4v9M103 4v9M138 4v9" stroke="#5f4a66" stroke-width="1.500" />
        </pattern></defs>
        <rect width="100%" height="124" fill="url(#arch)" />
      </svg>
      <div class="coaches" role="img" aria-label={order ? `A train with the players in order. ${order}` : 'A train without passengers'} tabIndex={players && players.length > 2 ? 0 : undefined}>
        <Engine />
        {players?.map((p) => {
          const tie = tieOf(board!, p);
          if (!tie) return carriage(p, placeOf(p));
          if (tie.players[0] === p.player) return <div key={p.player} class={`together ${tie.place === 1 ? 'gold' : ''}`}><p><span>Tied for {nth(tie.place)}</span></p>{players.filter((q) => tie.players.includes(q.player)).map((q) => carriage(q))}</div>;
        })}
        {players?.length === 0 && <Carriage />}
      </div>
    </div>
  );
}

function Dawn() {
  const { stars, hills } = useMemo(() => {
    const chance = chanceFrom(11), W = 1400;
    const stars = Array.from({ length: 90 }, () => ({ x: chance() * W, y: chance() * 130, r: 0.5 + chance() * 0.9, o: 0.15 + chance() * 0.6 }));
    const hills = [[ridge(chance, W, 236, 196, 40, 118), '#8d6286', '#d99a93'], [ridge(chance, W, 262, 250, 26, 96), '#6a5180', '#a97a93'], [ridge(chance, W, 296, 286, 15, 74), '#4a4270', '#7c6790']] as const;
    return { stars, hills };
  }, []);
  return (
    <svg class="dawn" viewBox="0 0 1400 380" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="early" x2="0" y2="1"><stop stop-color="#1b2a52" /><stop offset=".3" stop-color="#4a4a7c" /><stop offset=".52" stop-color="#b86f82" /><stop offset=".7" stop-color="#f4ae7c" /></linearGradient>
        <radialGradient id="sunrise"><stop stop-color="#fff0c2" stop-opacity=".95" /><stop offset=".35" stop-color="#ffd18f" stop-opacity=".5" /><stop offset="1" stop-color="#ffb27a" stop-opacity="0" /></radialGradient>
        <linearGradient id="water" x2="0" y2="1"><stop stop-color="#f0a883" /><stop offset=".5" stop-color="#96678a" /><stop offset="1" stop-color="#3d3a66" /></linearGradient>
      </defs>
      <rect width="1400" height="380" fill="url(#early)" />
      {stars.map(({ x, y, r, o }, i) => <circle key={i} cx={x} cy={y} r={r} fill="#fff3d8" opacity={o * (1 - y / 150)} />)}
      <circle cx="905" cy="214" r="190" fill="url(#sunrise)" /><circle cx="905" cy="214" r="34" fill="#fff3cf" />
      {hills.map(([line, fill, rim], i) => <g key={i}><path d={`${line} L1400,380 L0,380z`} fill={fill} /><path d={line} fill="none" stroke={rim} stroke-width="2" /></g>)}
      <path d="M0 318C300 306 520 314 760 310S1180 304 1400 314V380H0z" fill="url(#water)" />
      <g stroke="#ffe2b0" stroke-linecap="round" stroke-width="2.500" opacity=".75"><path d="M868 322h74M884 331h58M860 341h40M912 341h44M888 352h50M872 364h34M922 366h26" /></g>
    </svg>
  );
}

const Wheels = ({ x }: { x: number }) => (
  <g transform={`translate(${x} 194)`}>
    <rect x="-28" y="-14" width="56" height="10" rx="3" fill="#20262b" />
    {[-16, 16].map((at) => <g key={at}><circle cx={at} r="10.500" fill="#171c20" /><circle cx={at} r="7" fill="#59616a" /><circle cx={at} r="2.500" fill="#171c20" /></g>)}
  </g>
);

const Engine = () => (
  <svg class="loco" viewBox="0 0 258 206" width="258" height="206" aria-hidden="true">
    <defs>
      <linearGradient id="red" x2="0" y2="1"><stop stop-color="#ee6a4a" /><stop offset=".28" stop-color="#d8432a" /><stop offset="1" stop-color="#a62c17" /></linearGradient>
      <linearGradient id="beam" x1="1" x2="0"><stop stop-color="#fff1c4" stop-opacity=".85" /><stop offset="1" stop-color="#fff1c4" stop-opacity="0" /></linearGradient>
    </defs>
    <path d="M32 132-40 112V176L32 142z" fill="url(#beam)" />
    <Wheels x={78} /><Wheels x={206} />
    <path d="M256 40H142C104 40 84 52 66 80C38 88 16 112 12 146C10 164 12 174 18 182H256z" fill="url(#red)" />
    <path d="M256 40H142C104 40 84 52 66 80" fill="none" stroke="#ffb59c" stroke-width="2.500" />
    <path d="M150 32h74l6 9h-86z" fill="#39322f" />
    <path d="M12 146C60 120 120 128 256 126V140C124 142 66 138 11 162z" fill="#f3ead6" /><path d="M11 168C70 148 130 152 256 150" fill="none" stroke="#f3ead6" stroke-width="3" />
    <path d="M78 82C92 60 106 53 124 52V84z" fill="#22344a" stroke="#f3ead6" stroke-width="3" /><path d="M90 78C98 66 106 60 116 58L104 80z" fill="#6f8fae" opacity=".8" />
    <rect x="134" y="54" width="30" height="30" rx="4" fill="#ffd88f" stroke="#f3ead6" stroke-width="3" />
    {[182, 194, 206, 218, 230].map((x) => <rect key={x} x={x} y="58" width="6" height="46" rx="2" fill="#8c2615" />)}
    <circle cx="34" cy="136" r="10" fill="#fff6d8" stroke="#7a1d0e" stroke-width="3" />
    <path d="M18 182H256V188H22z" fill="#2a2f33" />
  </svg>
);

/** One carriage, with its passenger at the window and the place on the roof, unless a longer sign says it for several. Without a passenger the blind is down. */
function Carriage({ rated, name = 'Free', place }: { rated?: RatedStanding; name?: string; place?: string }) {
  const player = rated && playerById(rated.player), id = rated ? rated.player.replace(/\W/g, '-') : 'none';
  const sign = Math.max(40, (place ? place.length : 0) * 11 + 22);
  return (
    <svg class="coach" viewBox="0 0 192 206" width="192" height="206" aria-hidden="true">
      <defs>
        <linearGradient id="paint" x2="0" y2="1"><stop stop-color="#e6ebd9" /><stop offset="1" stop-color="#bcc6aa" /></linearGradient>
        <radialGradient id="lamplight" cy=".35" r=".8"><stop stop-color="#ffeab8" /><stop offset="1" stop-color="#e09a4a" /></radialGradient>
        <clipPath id={`pane-${id}`}><rect x="42" y="50" width="108" height="96" rx="9" /></clipPath>
      </defs>
      <path d="M-8 174H200V180H-8z" fill="#2a2f33" /><Wheels x={44} /><Wheels x={148} />
      <path d="M4 46C4 36 14 31 28 30H164C178 31 188 36 188 46z" fill="#39463f" /><path d="M8 40C12 34 20 32 30 32H162C172 32 180 34 184 40" fill="none" stroke="#b98d84" stroke-width="2" />
      <path d="M4 44H188V182H4z" fill="url(#paint)" />
      <path d="M4 152H188V182H4z" fill={player ? colourOf(player) : '#1c3a33'} /><path d="M4 151H188" stroke="#c79a45" stroke-width="2.500" />
      {[12, 160].map((x) => <g key={x}>
        <rect x={x} y="58" width="20" height="66" rx="5" fill={player ? 'url(#lamplight)' : '#26343a'} stroke="#8a6a35" stroke-width="2.500" />
        {player && <path d={`M${x + 2} 60h16c0 22-5 38-8 44-3-6-8-22-8-44z`} fill="#8e2f28" opacity=".9" />}
      </g>)}
      <g clip-path={`url(#pane-${id})`}>
        <rect x="42" y="50" width="108" height="96" fill={player ? 'url(#lamplight)' : '#3d4a44'} />
        {rated ? <image href={portraitOf(rated.player)} x="45" y="45" width="102" height="102" /> : <g stroke="#2c3733" stroke-width="2">{[62, 74, 86, 98, 110, 122, 134].map((y) => <path key={y} d={`M42 ${y}h108`} />)}</g>}
        <path d="M42 50h34L58 146H42z" fill="#fff" opacity=".07" />
      </g>
      <rect x="42" y="50" width="108" height="96" rx="9" fill="none" stroke="#8a6a35" stroke-width="4" /><rect x="42" y="50" width="108" height="96" rx="9" fill="none" stroke="#e8c884" stroke-width="1.500" />
      <text x="96" y="173" text-anchor="middle" style={{ fontSize: `${Math.min(17, 290 / name.length)}px` }}>{name}</text>
      {place && <g>
        <path d="M80 22v14M112 22v14" stroke="#2a2f33" stroke-width="4" />
        <rect x={96 - sign / 2} y="2" width={sign} height="27" rx="5" fill={place === '1st' ? '#f4c33a' : '#fbf5e6'} stroke="#1b211f" stroke-width="2.500" />
        <text class="number" x="96" y="22.500" text-anchor="middle">{place}</text>
      </g>}
    </svg>
  );
}
