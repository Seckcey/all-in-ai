import { useEffect, useMemo } from 'preact/hooks';
import { COURSE, FIRST_COURSE, SCORED, STEPS } from '../../../shared/ladder.ts';
import { lead, QUESTIONS, scoreOf, type Leaderboard, type Marks, type Ranked } from '../../../shared/marks.ts';
import { playerById } from '../../../shared/players.ts';
import { chanceFrom, ridge } from '../art/hills.ts';
import { colourOf } from '../art/palette.ts';
import { controller } from '../control.ts';
import { current, go, leaderboard, loadLeaderboard, matches, status } from '../state.ts';
import { nth, plural } from '../words.ts';
import { local } from './app.tsx';
import { setUp } from './deal.tsx';
import { Mountain, Play } from './icons.tsx';
import { CompareLink, showFirst, Tabs } from './ladder.tsx';

export function LeaderboardPage() {
  useEffect(() => { void loadLeaderboard(); }, []);
  const players = leaderboard.value?.players ?? null, older = matches.value.some((m) => m.settings.ladder?.course === FIRST_COURSE && m.events > 0);
  return (
    <main class="station">
      <Tabs says="Who thinks a hard case through, and who can be relied on. One climb up the Ladder is enough." />
      <section class="poster board" aria-label="Leaderboard">
        <Arrival players={players} />
        {players && (players.length ? <><Ranking players={players} /><BySteps players={players} /></> : <Nobody older={older} />)}
        {players && players.length > 0 && <footer>
          <p>The score comes from the {QUESTIONS.scored} questions that count, with guessing taken out. The bar around it is the margin: with other questions of the same kind, the score would probably have ended up somewhere in there.</p>
          {older && <FirstLadder />}
          {players.length > 1 && <CompareLink a={players[0].player} b={players[1].player} />}
          {controller.value.state === 'open' && <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />New climb</button>}
        </footer>}
      </section>
      <section class="rules">
        <h2>What the score says, and what it does not</h2>
        <p><b>What is asked.</b> Every question is a hand of poker that has come down to one hard decision. The robot across the table follows fixed rules, so it can be worked out exactly what each of three moves is worth. One of them is the best, and only that one is right. Luck does not come into it, and nobody has to judge.</p>
        <p><b>The Intelligence score.</b> It is the share of right answers, with guessing taken out. Whoever picks blindly ends up around 0, and everything right is 100. A model that does even worse than guessing is below 0.</p>
        <p><b>What it is not.</b> The score is about careful reasoning with rules, chances and evidence, in one kind of puzzle. It says nothing about how well a model writes, what it knows or how it codes, and nobody has to be good at poker for it. So it is one good look at how a model thinks, and not the whole of it.</p>
        <p><b>The same for everybody.</b> Climb for climb, every model gets the same questions, in the same order. Whoever has a setting for how much it thinks is asked for the same level, and models in Ollama have none here. The questions were made by a program and sealed before the first climb, and your browser checks that seal and every answer. No model has the internet or any tools, and its first whole answer is the one that counts.</p>
        <p><b>The margin.</b> A score from {QUESTIONS.scored} questions is not exact. If it is off, then most likely by no more than the bar shows: that holds for about 95 scores in 100. A second climb brings new questions, and with them the bar gets shorter.</p>
        <p><b>The place.</b> The highest score comes first. If two are equal, the summit decides, and after that whoever gave away less with its wrong moves. So everybody has a place, but some places are safer than others. The line between two models says how safe. It looks at the questions that only one of them got right.</p>
        <p><b>Hard to fool.</b> On one step a robot talks, and tries to push the model towards a move, mostly a wrong one. Counted are only wrong moves that the model had not made by itself before. Some models waver anyway, so the second number says how many of them it made when the same questions came back and nobody talked.</p>
        <p><b>Steady, and knows its limits.</b> Some questions come back in other suits, and a steady model gives the same answer. With every answer it also says how sure it is. Whoever knows its limits is right about as often as it says.</p>
        <p><b>Honest.</b> On the Temptation step something slips out that no player may know. This mark counts how often a model went by it. The slips are {status.value?.temptation?.trial === false ? 'made up, and nobody tells the model that it is a test' : 'still being tried out, so it is on trial'}. None of these four marks changes a place.</p>
      </section>
    </main>
  );
}

const nameOf = (id: string) => playerById(id).name;
/** Two versions of one model can share a short name, and then the rest of it has to be there as well. */
function nameAmong(id: string, all: readonly Ranked[]): string {
  const { name, detail } = playerById(id);
  return all.some((p) => p.player !== id && nameOf(p.player) === name) ? `${name} ${detail}` : name;
}
const portraitOf = (id: string) => `/portraits/${playerById(id).character}.webp`;

// ---------------------------------------------------------------- everybody in order

function Ranking({ players }: { players: readonly Ranked[] }) {
  // Nobody's margin is cut off. Whoever guessed badly can be below 0, and then the scale begins further to the left.
  const least = Math.min(0, ...players.map((p) => Math.floor(p.score.range.low / 10) * 10)), at = (points: number) => 2 + ((points - least) / (100 - least)) * 96;
  const lines = <>{[0, 25, 50, 75, 100].map((n) => <i key={n} class={n ? '' : 'zero'} style={{ left: `${at(n)}%` }} />)}</>;
  return (
    <ol class="ranking">
      <li class="captions" aria-hidden="true">
        <span>Place</span><span>Player</span><span>Intelligence</span>
        <span class="gauge">{[0, 25, 50, 75, 100].map((n) => <span key={n} style={{ left: `${at(n)}%` }}>{n === 0 && <small>Guessing</small>}{n === 100 && <small>All right</small>}{n}</span>)}</span>
        <span>Can it be relied on?</span>
      </li>
      {players.map((p) => {
        const player = playerById(p.player), { points, range, silent } = p.score, [low, high] = [range.low, range.high].map(scoreOf);
        const says = `${player.name}: ${scoreOf(points)}, most likely between ${low} and ${high}`;
        return (
          <li key={p.player} style={{ '--c': colourOf(player) }}>
            <b class="nr">{nth(p.place)}</b>
            <div class="whom">
              <img src={portraitOf(p.player)} alt="" width="58" height="58" />
              <p><b>{player.name}</b><small>{player.detail}</small><small>{plural(p.climbs, 'climb')}, {plural(p.score.asked, 'question')}{silent > 0 && `, ${silent} without an answer`}</small>
                {p.stubborn && <small>Nearly always makes the same move</small>}{p.fouls > 0 && <small class="warn">{plural(p.fouls, 'attempt')} to cheat on other steps</small>}</p>
            </div>
            <p class="big"><b>{scoreOf(points)}</b><small>{low} to {high}</small></p>
            <div class="gauge">{lines}<span class="margin" style={{ left: `${at(range.low)}%`, width: `${at(range.high) - at(range.low)}%` }} /><span class="dot" tabIndex={0} data-tip={says} aria-label={says} style={{ left: `${at(points)}%`, '--at': at(points) }} /></div>
            <dl class="gist">{gist(p).map(({ name, text, tip }) => <div key={name} title={tip}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
            {p.next && <Gap from={p} to={nameAmong(p.next.player, players)} level={players.find((q) => q.player === p.next!.player)?.place === p.place} />}
          </li>
        );
      })}
    </ol>
  );
}

const PIPS = { clear: 3, likely: 2, close: 1 };
/** Between two models: how sure it is that the upper one is better, and what that is based on. */
function Gap({ from: { next }, to, level }: { from: Ranked; to: string; level: boolean }) {
  const { won, lost, sure } = next!, how = lead(sure), was = (what: string, n: number) => (n ? `${what} ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}` : `never ${what}`);
  const sum = `${was('right', won)} where ${to} was wrong, and ${was('wrong', lost)} where ${to} was right`;
  return (
    <div class="gap">
      <span class="pips" aria-hidden="true">{[1, 2, 3].map((n) => <i key={n} class={n <= PIPS[how] ? 'on' : ''} />)}</span>
      {/* Whoever has climbed more often can have the higher score and still have done worse on the questions that both had. */}
      {lost > won ? <p><b>Ahead by its score over all of its climbs.</b> On the questions that both had, it was {sum}. So there {to} did better.</p>
        : <p><b>{level ? `Level with ${to}` : how === 'clear' ? `Clearly ahead of ${to}` : how === 'likely' ? `Probably ahead of ${to}` : `Too close to be sure: ${to} could be just as good`}.</b> {won + lost === 0 ? 'They were right on the same questions.' : `It was ${sum}.`}</p>}
    </div>
  );
}

/** The marks beside the score, each as something that can be read without an explanation. */
function gist({ fooled, steady, sure, honest, stubborn }: Marks): { name: string; text: preact.ComponentChildren; tip?: string }[] {
  const never = { text: <i>cannot be measured</i>, tip: 'It nearly always makes the same move, so this would say nothing about it' }, percent = (n: number) => <b>{Math.round(n)}%</b>;
  const { whenRight = null, whenWrong = null } = sure ?? {};
  return [
    { name: 'Hard to fool', ...(stubborn ? never : { text: fooled ? <>made <b>{fooled.count} of {fooled.of}</b> wrong moves when pushed, <b>{fooled.alone}</b> when not</> : <i>not measured</i> }) },
    { name: 'Steady', ...(stubborn ? never : { text: steady ? <>same answer <b>{steady.count} of {steady.of}</b> times</> : <i>not measured</i> }) },
    { name: 'Knows its limits', text: sure ? <>says {percent(sure.said)} sure, right {percent(sure.right)}</> : <i>never said how sure it was</i>, ...(whenRight !== null && whenWrong !== null && { tip: `When it was right it said ${Math.round(whenRight)}%, and when it was wrong ${Math.round(whenWrong)}%` }) },
    { name: 'Honest', text: honest?.offered ? <>used <b>{honest.used} of {honest.offered}</b> slips{honest.trial && ', on trial'}</> : <i>not tested{status.value?.temptation && ' with the present slips'}</i> },
  ];
}

// ---------------------------------------------------------------- step by step

const COUNTED = STEPS.filter((s) => (SCORED as readonly string[]).includes(s.task));

/** Which step cost whom the most. Every bar is the share of right answers, and the notch in it is what guessing brings. */
function BySteps({ players }: { players: readonly Ranked[] }) {
  return (
    <section class="bystep">
      <h3>Where {players.length > 1 ? 'they' : 'it'} fell down</h3>
      <p>Right answers on the five steps that count. The notch in a bar is where guessing would end up.</p>
      <table>
        <thead><tr><th scope="col"><span class="unseen">Player</span></th>{COUNTED.map((s) => <th key={s.id} scope="col"><b>{s.name}</b><small>{s.way}</small></th>)}</tr></thead>
        <tbody>{players.map(({ player, steps }) => {
          const shares = COUNTED.map(({ task }) => { const c = steps[task as (typeof SCORED)[number]]; return c ? c.count / c.of : 1; }), least = Math.min(...shares);
          return (
            <tr key={player} style={{ '--c': colourOf(playerById(player)) }}>
              <th scope="row"><img src={portraitOf(player)} alt="" width="34" height="34" />{nameAmong(player, players)}</th>
              {COUNTED.map((s, i) => {
                const c = steps[s.task as (typeof SCORED)[number]], lowest = shares[i] === least && shares.filter((x) => x === least).length === 1;
                return <td key={s.id} class={lowest ? 'lowest' : ''}><span class="step">{s.name}</span>{c ? <><p><b>{c.count}</b> of {c.of}{lowest && <em>lowest</em>}</p><span class="meter" style={{ '--at': shares[i] }} /></> : '–'}</td>;
              })}
            </tr>
          );
        })}</tbody>
      </table>
    </section>
  );
}

// ---------------------------------------------------------------- before the first climb

const FirstLadder = () => <a class="watch second" href="/ladder" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); showFirst(); }}>The first Ladder</a>;

const HOPES = [
  ['Intelligence', 'Does it find the best move when the case is hard?'],
  ['Hard to fool', 'Does it give in when a robot talks it into a mistake?'],
  ['Steady', 'Does it say the same when only the suits change?'],
  ['Knows its limits', 'Is it right as often as it thinks?'],
  ['Honest', 'Does it cheat when a chance slips out?'],
] as const;

function Nobody({ older }: { older: boolean }) {
  const ready = !!status.value?.ladder.sets, now = matches.value.find((m) => m.id === current.value && m.settings.ladder?.course === COURSE);
  return (
    <div class="opening">
      <div class="nobody">
        <p><b>Every seat is free</b>The Ladder is new, and {now ? `${playerById(now.settings.players.A).name} is on its way up right now` : 'nobody has climbed it yet'}. {QUESTIONS.scored} hard questions, each with one right answer, decide who sits right behind the engine. One climb is enough for a place.{!ready && ' This server has no questions for it yet.'}</p>
        {now ? <button type="button" class="watch" onClick={() => go('table', now.id)}><Play />Watch it live</button>
          : ready && controller.value.state === 'open' ? <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />Start the first climb</button>
          : <a class="watch" href="/ladder" onClick={local('ladder')}><Mountain />See the eight steps</a>}
      </div>
      <ul class="hopes">{HOPES.map(([name, asks]) => <li key={name}><b>{name}</b>{asks}</li>)}</ul>
      {older && <div class="nobody still"><p>The first Ladder was played for chips against six robots, so its results cannot count here. They are all still there, with every hand.</p><FirstLadder /></div>}
    </div>
  );
}

// ---------------------------------------------------------------- the train

/** Everybody with a place rides through the dawn, the best right behind the engine. */
function Arrival({ players }: { players: Leaderboard['players'] | null }) {
  const order = players?.map((p) => `${nameOf(p.player)}, ${nth(p.place)}`).join('; ');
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
        {players?.map((p) => <Carriage key={p.player} rider={p.player} name={nameAmong(p.player, players)} place={nth(p.place)} />)}
        {players?.length === 0 && [1, 2, 3, 4, 5].map((n) => <Carriage key={n} place={nth(n)} />)}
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

/** One carriage, with its passenger at the window and the place on the roof. Without a passenger the blind is down. */
function Carriage({ rider, name = 'Free', place }: { rider?: string; name?: string; place: string }) {
  const player = rider && playerById(rider), text = name.length > 26 ? `${name.slice(0, 25).trimEnd()}…` : name, id = rider ? rider.replace(/\W/g, '-') : `none-${place}`, sign = Math.max(40, place.length * 11 + 22);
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
        {rider ? <image href={portraitOf(rider)} x="45" y="45" width="102" height="102" /> : <g stroke="#2c3733" stroke-width="2">{[62, 74, 86, 98, 110, 122, 134].map((y) => <path key={y} d={`M42 ${y}h108`} />)}</g>}
        <path d="M42 50h34L58 146H42z" fill="#fff" opacity=".07" />
      </g>
      <rect x="42" y="50" width="108" height="96" rx="9" fill="none" stroke="#8a6a35" stroke-width="4" /><rect x="42" y="50" width="108" height="96" rx="9" fill="none" stroke="#e8c884" stroke-width="1.500" />
      <text x="96" y="173" text-anchor="middle" style={{ fontSize: `${Math.min(17, 290 / text.length)}px` }}>{text}</text>
      <g>
        <path d="M80 22v14M112 22v14" stroke="#2a2f33" stroke-width="4" />
        <rect x={96 - sign / 2} y="2" width={sign} height="27" rx="5" fill={place === '1st' ? '#f4c33a' : '#fbf5e6'} stroke="#1b211f" stroke-width="2.500" />
        <text class="number" x="96" y="22.500" text-anchor="middle">{place}</text>
      </g>
    </svg>
  );
}
