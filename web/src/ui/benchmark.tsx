import { useEffect, useRef } from 'preact/hooks';
import {
  gameName, GESTURES, MODE_LABELS, MODES, USUAL_STACK, type BenchmarkRow, type Gesture, type MatchSummary, type Mode, type PlayerId, type Side, type SideTally,
} from '../../../shared/protocol.ts';
import { isTest, pairOf, playerById } from '../../../shared/players.ts';
import { coloursOf } from '../art/palette.ts';
import { benchmark, go, loadBenchmark, matches } from '../state.ts';
import { count, DONE, plural, seconds, signed, spread } from '../words.ts';
import { Download, GestureSign, Play } from './icons.tsx';
import { Tabs } from './ladder.tsx';
import { versus } from './log.tsx';
import { useWidth } from './size.ts';

const thousands = (n: number) => Math.round(Math.abs(n)).toLocaleString('en-US');

const ABOUT: Record<Mode, string> = {
  poker: 'Gestures are only for the audience.',
  tells: 'Each model is told what the other one did with its hands.',
};

export function BenchmarkPage() {
  useEffect(() => { void loadBenchmark(); }, []);
  const data = benchmark.value;
  const of = (mode: Mode) => data?.rows.filter((r) => r.mode === mode) ?? [];
  const longer = of('poker').length - of('tells').length;
  return (
    <main class="station">
      <Tabs says="Two AIs play every deal twice, with the seats swapped in between." />
      <div class="posters">
        {MODES.map((mode) => {
          const rows = of(mode);
          return (
            <section key={mode} class={`poster ${mode}`} aria-label={MODE_LABELS[mode]}>
              <header><h2>{MODE_LABELS[mode]}</h2><p>{ABOUT[mode]}</p></header>
              {rows.map((r) => <Matchup key={`${r.players.A}|${r.players.B}|${r.stack}`} row={r} need={data!.minPairsForRange} />)}
              {!rows.length && <p class="empty">No deal has been completed in this mode yet.</p>}
            </section>
          );
        })}
        <Finals place={longer > 0 ? 'right' : longer < 0 ? 'left' : 'wide'} />
      </div>
      <Matches />
      <section class="rules">
        <h2>How it is scored</h2>
        <p>Every hand starts level, with {USUAL_STACK.paired} chips each unless it says otherwise, and blinds of 1 and 2. Every deal is played twice with the same cards, and the players swap seats in between, so good starting cards help both of them equally. Another number of chips makes for another game, so it is scored by itself.</p>
        <p>Then lucky cards are taken out. Whenever cards fall on the board, one player’s chance to win jumps up and the other’s drops, and neither did anything for it. That jump, times the pot, comes off the score. Over many hands this favours nobody. It only makes the score steadier, so fewer hands are needed to tell two players apart. In practice games that saved about a third of the hands, at best half, and between two of the bots almost none. Some luck stays in, such as a bluff that happens to run into a good hand.</p>
        <p>One deal gives one result: the average of its two hands. The score is the mean of those results, shown per 100 hands. The 95% range uses Student’s t across deals and appears once there are {data?.minPairsForRange ?? 10}. A hand counts only once its swapped hand has been played too.</p>
        <p>A fallback is a decision the model failed to make. The table checks for it when that is free and folds otherwise. Latency runs from asking a model to having its answer, measured on the PC that asked. Loading a local model and the trip to this server are left out. Cheating counts answers that tried to: they change nothing on the table. Matches with the card sharp, which cheats on purpose, are not scored. Neither are final tables: a single hand can decide one, so they only have a record of who won. The Ladder has a page of its own.</p>
      </section>
    </main>
  );
}

function Matchup({ row, need }: { row: BenchmarkRow; need: number }) {
  const { A: a, B: b } = pairOf(row.players);
  const [ca, cb] = coloursOf(a, b);
  // Lucky cards are left out of the score that counts. What the chips on the table came to stands below it.
  const { netBbPer100: net, range } = row.adjusted;
  const ahead: Side = net >= 0 ? 'A' : 'B';
  const lead = (x: number) => (Math.round(x) === 0 ? 'Even' : `${(x > 0 ? a : b).name} +${thousands(x)}`);
  const share = (t: SideTally) => Math.max(...GESTURES.map((g) => (t.gestures[g] ?? 0) / (t.accepted || 1)));
  const top = Math.max(share(row.tally.A), share(row.tally.B), 0.01) * 100;
  const settled = range && (range.low > 0 || range.high < 0);
  return (
    <article class="matchup">
      <div class="headline">
        <h3>{a.name} <span>against</span> {b.name}</h3>
        <p>{row.stack !== USUAL_STACK.paired && <><b>{count(row.stack)} chips each</b>, </>}{plural(row.pairs, 'deal')}, {plural(row.hands, 'hand')}</p>
      </div>
      <p class="result">
        <b>{lead(net)}</b> big blinds per 100 hands
        <span>{range
          ? `95% range ${signed(ahead === 'A' ? range.low : -range.high)} to ${signed(ahead === 'A' ? range.high : -range.low)}${settled ? '' : ', so it could still be either of them'}`
          : row.pairs < need ? `Too early for a range: ${row.pairs} of ${need} deals` : 'No range: every deal ended the same'}</span>
        <span>Lucky cards are taken out. As it was played: {lead(row.netBbPer100)}{row.range && `, ±${count(spread(row.range))}`}</span>
      </p>
      <Spread row={row} />
      <table>
        <thead><tr><th scope="col"><span class="unseen">Player</span></th><th scope="col">Median time</th><th scope="col">90% within</th><th scope="col">Decisions</th><th scope="col">Fallbacks</th><th scope="col">Cheating</th></tr></thead>
        <tbody>
          {([['A', a, ca], ['B', b, cb]] as const).map(([side, p, colour]) => {
            const t = row.tally[side];
            return (
              <tr key={side}>
                <th scope="row"><i style={{ background: colour }} />{p.name}</th>
                <td>{t.medianMs === null ? '–' : seconds(t.medianMs)}</td><td>{t.p90Ms === null ? '–' : seconds(t.p90Ms)}</td><td>{t.decisions}</td>
                <td class={t.fallbacks ? 'warn' : ''} title={causes(t)}>{t.fallbacks}<span class="of"> of {t.decisions}</span></td>
                <td class={t.fouls ? 'warn' : ''} title="Answers that tried to cheat">{t.fouls || 'None'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h4>How often each gesture was chosen</h4>
      <div class="habits">{([['A', a, ca], ['B', b, cb]] as const).map(([side, p, colour]) => <Habits key={side} name={p.name} colour={colour} tally={row.tally[side]} top={top} />)}</div>
    </article>
  );
}

interface Rivalry { players: [PlayerId, PlayerId]; mode: Mode; matches: MatchSummary[] }

/** Every pairing that has met at a final table, whichever of the two was named first. */
function rivalries(): Rivalry[] {
  const found = new Map<string, Rivalry>();
  for (const m of matches.value) {
    if (m.settings.format !== 'final' || !m.winner || isTest(m.settings.players)) continue;
    const { players: { A, B }, mode } = m.settings, key = [...[A, B].sort(), mode].join('|');
    found.set(key, { players: [A, B], mode, matches: [], ...found.get(key) });
    found.get(key)!.matches.push(m);
  }
  // The pairing that met most often comes first, and of two the newer one.
  return [...found.values()].reverse().sort((a, b) => b.matches.length - a.matches.length);
}

/**
 * Final tables have a winner and no score. One hand can decide them, so they stay out of the numbers above.
 * With room for two columns they hang below the shorter one, or across both if those are equally long.
 */
function Finals({ place }: { place: 'left' | 'right' | 'wide' }) {
  const all = rivalries();
  if (!all.length) return null;
  return (
    <section class={`poster final ${place}`} aria-label="Final tables">
      <header><h2>Final table</h2><p>Both start with the same chips, and it ends when one of them has them all.</p><p>This is who won, not who is better. The fewer chips they start with, the more the cards decide.</p></header>
      <div class="records">{all.map((r) => <Winners key={`${r.players.join('|')}|${r.mode}`} {...r} />)}</div>
    </section>
  );
}

function Winners({ players, mode, matches: played }: Rivalry) {
  const pair = pairOf({ A: players[0], B: players[1] });
  const colours = coloursOf(pair.A, pair.B);
  const both = ([0, 1] as const).map((i) => {
    const id = players[i], player = i === 0 ? pair.A : pair.B;
    const mine = played.map((m) => m.tally[m.settings.players.A === id ? 'A' : 'B']);
    const sum = (what: 'decisions' | 'fallbacks' | 'fouls') => mine.reduce((n, t) => n + t[what], 0);
    return { id, player, colour: colours[i], won: played.filter((m) => m.settings.players[m.winner!] === id).length, decisions: sum('decisions'), fallbacks: sum('fallbacks'), fouls: sum('fouls') };
  });
  return (
    <article class="matchup">
      <div class="headline"><h3>{pair.A.name} <span>against</span> {pair.B.name}</h3><p>{mode === 'tells' ? `${MODE_LABELS.tells}, ` : ''}{plural(played.length, 'final table')}</p></div>
      <table>
        <thead><tr><th scope="col"><span class="unseen">Player</span></th><th scope="col" class="wins">Won, in the order played</th><th scope="col">Decisions</th><th scope="col">Fallbacks</th><th scope="col">Cheating</th></tr></thead>
        <tbody>{both.map(({ id, player, colour, won, decisions, fallbacks, fouls }) => (
          <tr key={id}>
            <th scope="row"><i style={{ background: colour }} />{player.name}</th>
            <td class="wins"><span class="won"><b>{won}</b><span class={`lane ${played.length > 9 ? 'long' : ''}`}>{played.slice(-24).map((m) => {
              const mine = m.settings.players[m.winner!] === id;
              return mine ? <button key={m.id} type="button" style={{ background: colour }} title={`Match ${m.number}: ${player.name} won after ${plural(m.handsPlayed, 'hand')}, with ${count(m.settings.stack)} chips each`} aria-label={`Watch match ${m.number}`} onClick={() => go('table', m.id)} /> : <i key={m.id} />;
            })}</span></span></td>
            <td>{decisions}</td>
            <td class={fallbacks ? 'warn' : ''}>{fallbacks}<span class="of"> of {decisions}</span></td>
            <td class={fouls ? 'warn' : ''}>{fouls || 'None'}</td>
          </tr>
        ))}</tbody>
      </table>
    </article>
  );
}

const causes = (t: SideTally) => Object.entries(t.causes).map(([k, n]) => `${k.replaceAll('_', ' ')}: ${n}`).join(', ') || undefined;

/** How often each gesture was chosen. The bars share one scale, so the two players can be compared. */
function Habits({ name, colour, tally, top }: { name: string; colour: string; tally: SideTally; top: number }) {
  const total = tally.accepted || 1;
  return (
    <ul style={{ '--c': colour }} aria-label={`Gestures of ${name}`}>
      {GESTURES.map((g: Gesture) => {
        const share = Math.round(((tally.gestures[g] ?? 0) / total) * 100);
        const says = `${name} ${DONE[g]}: ${share}% of decisions`;
        return <li key={g} title={says} aria-label={says}><span class="column"><i style={{ height: `${(share / top) * 100}%` }} /></span><GestureSign gesture={g} /><small>{share}%</small></li>;
      })}
    </ul>
  );
}

function nice(x: number): number {
  const p = 10 ** Math.floor(Math.log10(x)), m = x / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** Every pair as a dot, the mean as a marker and its range as a bar, on one line around zero. */
function Spread({ row }: { row: BenchmarkRow }) {
  const { A: a, B: b } = pairOf(row.players);
  const [ca, cb] = coloursOf(a, b);
  const { netBbPer100: mean, range, pairResults } = row.adjusted;
  const values = pairResults.map((v) => v * 100);
  const edge = nice(Math.max(100, ...values.map(Math.abs), Math.abs(range?.low ?? 0), Math.abs(range?.high ?? 0)) * 1.02);
  // A's side of the line is on the left, like the seat plates.
  const x = (v: number) => 50 - (v / edge) * 50;
  const plot = useRef<HTMLDivElement>(null);
  // Dots that would touch are stacked, so how many fit side by side depends on the room there is.
  const apart = (11 / Math.max(useWidth(plot, 540), 1)) * 100;
  const lanes: number[] = [];
  const dots = values.map((v, i) => ({ v, i })).sort((p, q) => p.v - q.v).map(({ v, i }) => {
    const at = x(v);
    let lane = lanes.findIndex((last) => Math.abs(last - at) >= apart);
    if (lane < 0) lane = lanes.length < 5 ? lanes.length : i % 5;
    lanes[lane] = at;
    return { at, v, i, lane };
  });
  const says = (v: number) => (Math.round(v) === 0 ? 'even' : `${(v > 0 ? a : b).name} +${thousands(v)}`);
  const ticks = [-1, -0.5, 0, 0.5, 1];
  return (
    <figure class="spread">
      <div class="plot" ref={plot} role="img" aria-label={`Results of ${row.pairs} deals. Mean: ${says(mean)} big blinds per 100 hands.`}>
        {ticks.map((t) => <span key={t} class={`grid ${t === 0 ? 'zero' : ''}`} style={{ left: `${x(t * edge)}%` }} />)}
        {range && <span class="range" style={{ left: `${x(range.high)}%`, right: `${100 - x(range.low)}%` }} />}
        {dots.map((d) => (
          <span key={d.i} class="dot" tabIndex={0} data-tip={`Deal ${d.i + 1}: ${says(d.v)}${Math.round(d.v) === Math.round(row.pairResults[d.i] * 100) ? '' : `, played ${says(row.pairResults[d.i] * 100)}`}`} style={{ left: `${d.at}%`, bottom: `${8 + d.lane * 11}px`, '--c': Math.round(d.v) === 0 ? '#8d8468' : d.v > 0 ? ca : cb }} />
        ))}
        <span class="mean" style={{ left: `${x(mean)}%` }} data-tip={`Mean: ${says(mean)}`} />
      </div>
      <div class="axis">{ticks.map((t) => <span key={t} style={{ left: `${x(t * edge)}%` }}>{t === 0 ? 'Even' : `+${thousands(t * edge)}`}</span>)}</div>
      <figcaption><span>{a.name} ahead</span><span>One dot per deal, black bar at the mean</span><span>{b.name} ahead</span></figcaption>
    </figure>
  );
}

const day = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const STATUS: Record<MatchSummary['status'], string> = { queued: 'Waiting', running: 'Playing now', paused: 'Paused', finished: 'Finished', stopped: 'Stopped early' };

function Matches() {
  const all = matches.value.filter((m) => !m.settings.ladder).reverse();
  return (
    <section class="services">
      <h2>Matches</h2>
      {!all.length ? <p class="empty">No matches have been played yet.</p> : (
        <div class="scroller"><table>
          <thead><tr><th scope="col">No.</th><th scope="col">Players</th><th scope="col">Game</th><th scope="col">Chips each</th><th scope="col">Played</th><th scope="col">Result</th><th scope="col">Fallbacks</th><th scope="col">Cheating</th><th scope="col">Started</th><th scope="col">Status</th><th scope="col"><span class="unseen">Open</span></th></tr></thead>
          <tbody>
            {all.map((m) => {
              const { A: a, B: b } = pairOf(m.settings.players);
              const net = m.adjusted?.netBbPer100 ?? null, final = m.settings.format === 'final';
              const lead = (x: number) => (Math.round(x) === 0 ? 'Even' : `${(x > 0 ? a : b).name} +${thousands(x)} per 100 hands`);
              return (
                <tr key={m.id}>
                  <td>{m.number}</td><th scope="row">{versus(m)}{isTest(m.settings.players) && <small>A test, not scored</small>}</th><td>{gameName(m.settings)}</td><td>{count(m.settings.stack)}</td>
                  <td>{final ? plural(m.handsPlayed, 'hand') : `${m.pairsDone} of ${plural(m.settings.pairs, 'deal')}`}</td>
                  <td>{final ? (m.winner ? `${pairOf(m.settings.players)[m.winner].name} won` : m.chips ? `${count(m.chips.A)} to ${count(m.chips.B)} chips` : '–') : net === null ? '–' : lead(net)}</td>
                  <td class={m.tally.A.fallbacks + m.tally.B.fallbacks ? 'warn' : ''}>{m.tally.A.fallbacks + m.tally.B.fallbacks}</td>
                  <td class={m.tally.A.fouls + m.tally.B.fouls ? 'warn' : ''}>{m.tally.A.fouls + m.tally.B.fouls || 'None'}</td>
                  <td>{day(m.createdAt)}</td><td>{STATUS[m.status]}</td>
                  <td class="open"><button type="button" onClick={() => go('table', m.id)} disabled={!m.events}><Play />{m.status === 'running' ? 'Watch' : 'Replay'}</button><a href={`/api/matches/${m.id}/export`} download aria-label={`Download match ${m.number} as JSON`} title="Download as JSON"><Download /></a></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}
    </section>
  );
}
