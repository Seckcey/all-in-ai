import { signal } from '@preact/signals';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { Card } from '../../../shared/cards.ts';
import { chipsApart, climbersIn, compare, dealsIn, DEALS_FOR_GAP, isSame, leaderIn, type Comparison, type SharedDeal, type StepResults } from '../../../shared/compare.ts';
import { ROBOTS } from '../../../shared/ladder.ts';
import { playerById } from '../../../shared/players.ts';
import type { MatchDocument, PlayerId } from '../../../shared/protocol.ts';
import { mean } from '../../../shared/rating.ts';
import { colourOf, coloursOf } from '../art/palette.ts';
import { controller } from '../control.ts';
import { handsOf, sameHand, together, type Played, type Step } from '../replay/fork.ts';
import { climbed, compareWith, duel, go, loadClimbed, matches } from '../state.ts';
import { cardText, count, did, plural, signed, STREETS, uncapital, why } from '../words.ts';
import { setUp } from './deal.tsx';
import { Left, Mountain, Play, Right } from './icons.tsx';
import { Tabs } from './ladder.tsx';
import { Race, type Racer } from './race.tsx';

export function ComparePage() {
  useEffect(() => { void loadClimbed(); }, []);
  const steps = climbed.value, field = useMemo(() => (steps ? fieldOf(steps) : null), [steps]);
  const chosen = field && choose(field, duel.value), found = chosen && field.between(...chosen);
  const racers = chosen && racersOf(...chosen), set = found ? Math.max(1, ...dealsIn(found).map((d) => d.set)) : 1;
  return (
    <main class="station">
      <Tabs says="Two AIs with the very same cards: where did they part ways, and who got more out of it?" />
      <section class="poster duel" aria-label="Card by card" style={racers ? { '--a': racers[0].colour, '--b': racers[1].colour } : undefined}>
        <Race racers={racers} found={found} set={set} />
        {field && !chosen && <Nobody climbers={field.players.length} />}
        {field && chosen && racers && found && <>
          <Racers field={field} racers={racers} found={found} />
          {found.gap || dealsIn(found).length ? <><Rows racers={racers} found={found} /><Open racers={racers} found={found} /></>
            : <p class="apart">These two have no deals in common yet. As soon as both have played the same cards on one step of the Ladder, they show up here.</p>}
          {field.players.length > 2 && <Everybody field={field} racers={racers} />}
          <footer>
            <p>Big blinds per 100 hands, with lucky cards taken out. ± is the margin of error: with 95% confidence the true difference is no further off than that. As long as it is wider than the lead, luck could still explain who is ahead.</p>
            {controller.value.state === 'open' && <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />New climb</button>}
          </footer>
        </>}
      </section>
      <section class="rules">
        <h2>How the comparison works</h2>
        <p>Everybody climbs the Ladder with the same cards, climb for climb. And in the same spot a robot always does the same, whoever it plays. So when two AIs get one deal, everything is alike until one of the two makes another move. From there on, every difference is their own doing.</p>
        <p>A rating has to allow for the cards: maybe one of the two just had the better evening. Here both had the same evening, so most of that luck drops out and the ± gets smaller. How much smaller depends on how alike they play. In practice games of seven made-up players with the same cards, 94% to 99% of these margins were right.</p>
        <p>Every robot counts for the same share, from {DEALS_FOR_GAP} common deals on. After whole climbs the lead is the difference between the two ratings, and the places on the leaderboard go by this comparison as well. The Benchmark battles do not come in here, because there the two play each other. One big deal can still decide a lot, so more climbs help.</p>
      </section>
    </main>
  );
}

// ---------------------------------------------------------------- who against whom

interface Field { players: PlayerId[]; between: (a: PlayerId, b: PlayerId) => Comparison }

/** Everybody who has climbed, the best first, and any two of them held against each other. */
function fieldOf(steps: readonly StepResults[]): Field {
  const known = new Map<string, Comparison>();
  const between = (a: PlayerId, b: PlayerId) => {
    const key = `${a} ${b}`;
    if (!known.has(key)) known.set(key, compare(steps, a, b));
    return known.get(key)!;
  };
  // Held against itself, a player shows on how many robots it has got far enough, and what it won from them.
  const form = new Map(climbersIn(steps).map((id) => {
    const { robots, over } = between(id, id);
    return [id, { over, worth: mean(robots.filter((r) => r.deals.length).map((r) => mean(r.deals.map((d) => d.nets[0])))) }] as const;
  }));
  return { players: [...form.keys()].sort((p, q) => form.get(q)!.over - form.get(p)!.over || form.get(q)!.worth - form.get(p)!.worth), between };
}

/** Whoever the visitor asked for. Otherwise the best two of those who can be compared over the most robots. */
function choose({ players, between }: Field, { a, b }: { a?: PlayerId; b?: PlayerId }): [PlayerId, PlayerId] | null {
  const there = (id?: PlayerId): id is PlayerId => id !== undefined && players.includes(id);
  if (there(a) && there(b) && a !== b) return [a, b];
  const pairs = players.flatMap((p, i) => players.slice(i + 1).map((q): [PlayerId, PlayerId] => [p, q])).filter((pair) => !there(a) || pair.includes(a)).map((pair): [PlayerId, PlayerId] => (pair[1] === a ? [pair[1], pair[0]] : pair));
  return pairs.reduce<[PlayerId, PlayerId] | null>((best, pair) => (!best || between(...pair).over > between(...best).over ? pair : best), null);
}

function racersOf(a: PlayerId, b: PlayerId): [Racer, Racer] {
  const [p, q] = [a, b].map(playerById), colours = coloursOf(p, q), alike = p.name === q.name;
  return [p, q].map((x, i) => ({ id: x.id, name: alike ? `${x.name} ${x.detail}` : x.name, detail: alike ? '' : x.detail, portrait: `/portraits/${x.character}.webp`, colour: colours[i] })) as [Racer, Racer];
}

const chips = (n: number) => plural(Math.round(Math.abs(n)), 'chip').replace(/^\d+/, (d) => count(Number(d)));

function Racers({ field, racers, found }: { field: Field; racers: [Racer, Racer]; found: Comparison }) {
  const { gap, apart } = found;
  return (
    <div class="racers">
      {racers.map((r, i) => (
        <label key={i} class={`racer ${i ? 'b' : 'a'}`}>
          <img src={r.portrait} alt="" width="58" height="58" />
          <span><b>{r.name}</b><small>{r.detail}</small></span>
          {field.players.length > 2 && <>
            <span class="other">Change</span>
            <select aria-label={i ? 'Second player' : 'First player'} value={r.id} onChange={(e) => {
              const id = e.currentTarget.value, rest = racers[i ? 0 : 1].id, other = id === rest ? r.id : rest;
              compareWith(i ? { a: other, b: id } : { a: id, b: other });
            }}>
              {field.players.map((id) => { const p = playerById(id); return <option key={id} value={id}>{p.name} {p.detail}</option>; })}
            </select>
          </>}
        </label>
      ))}
      {gap && apart !== null && <dl class="reaches">
        <div><dt><i class="lit" />Margin with the same cards</dt><dd>±{count(Math.round(gap.margin))}</dd></div>
        <div><dt><i class="dim" />With cards of their own it would be</dt><dd>±{count(Math.round(apart))}</dd></div>
        <p>in big blinds per 100 hands</p>
      </dl>}
    </div>
  );
}

function Nobody({ climbers }: { climbers: number }) {
  return (
    <div class="nobody">
      <p><b>{climbers ? 'One train is still missing' : 'Both tracks are empty'}</b>{climbers ? 'Only one AI has climbed the Ladder so far. As soon as a second one has played the same cards, the two can be compared.' : 'As soon as two AIs have climbed the Ladder with the same cards, they can be compared here, deal by deal.'}</p>
      <button type="button" class="watch" onClick={() => setUp('ladder')}><Mountain />Start a climb</button>
    </div>
  );
}

// ---------------------------------------------------------------- every deal

/** The number a deal goes by in the address: card set, step and deal, all counted from 1. */
const keyOf = ({ set, step, deal }: SharedDeal) => `${set}.${step}.${deal + 1}`;
const bySize = (x: SharedDeal, y: SharedDeal) => Math.abs(chipsApart(y)) - Math.abs(chipsApart(x));
/** How deep the colour of a card is, from a few chips to a pile. */
const depth = (d: SharedDeal) => { const n = Math.abs(chipsApart(d)); return n < 2 ? 1 : n < 10 ? 2 : n < 40 ? 3 : 4; };

/** The deals that made a difference: what the first got more out of, and what the second did. The biggest first. */
function sorted(deals: readonly SharedDeal[]) {
  const apart = deals.filter((d) => !isSame(d)).sort(bySize);
  return { ours: apart.filter((d) => chipsApart(d) > 0), theirs: apart.filter((d) => chipsApart(d) < 0), same: deals.length - apart.length };
}

const shownIn = (found: Comparison): SharedDeal | undefined => dealsIn(found).find((d) => keyOf(d) === duel.value.deal) ?? dealsIn(found).filter((d) => !isSame(d)).sort(bySize)[0];

function Rows({ racers, found }: { racers: [Racer, Racer]; found: Comparison }) {
  const all = dealsIn(found), open = shownIn(found), sum = sorted(all), several = new Set(all.map((d) => d.set)).size > 1;
  const card = (d: SharedDeal, i: 0 | 1) => {
    const [x, y] = d.nets.map((n) => signed(n * 4)), tip = `Deal ${d.deal + 1}${several ? `, card set ${d.set}` : ''}: ${racers[0].name} ${x}, ${racers[1].name} ${y}`;
    return <button key={keyOf(d)} type="button" class={`gain ${i ? 'b' : 'a'} d${depth(d)}`} aria-pressed={d === open} aria-label={tip} data-tip={tip} onClick={() => { compareWith({ a: racers[0].id, b: racers[1].id, deal: keyOf(d) }); }}>{Math.max(1, Math.round(Math.abs(chipsApart(d))))}</button>;
  };
  return (
    <div class="alldeals">
      <div class="heads"><span>Robot</span><span><i class="a" />{racers[0].name} got more</span><span>Same</span><span>{racers[1].name} got more<i class="b" /></span><span>Lead</span></div>
      {ROBOTS.map((robot, i) => {
        const { deals, gap } = found.robots[i], { ours, theirs, same } = sorted(deals), leader = gap && Math.abs(gap.lead) >= 0.5 ? racers[gap.lead > 0 ? 0 : 1] : null;
        return (
          <section key={robot.id} aria-label={robot.name}>
            <h3><i style={{ '--c': colourOf(robot) }}>{i + 1}</i><b>{robot.name}</b><small>{robot.way}</small></h3>
            <div class="ours">{ours.map((d) => card(d, 0))}</div>
            <span class="evens" title={`${plural(same, 'deal')} came to the same for both`}>{deals.length ? same : '–'}</span>
            <div class="theirs">{theirs.map((d) => card(d, 1))}</div>
            <p class="lead">{gap ? <><b>{leader ? <><i class={gap.lead > 0 ? 'a' : 'b'} />+{count(Math.round(Math.abs(gap.lead)))}</> : '0'}</b><small>{leader && `${leader.name}, `}±{count(Math.round(gap.margin))}</small></>
              : <><b>–</b><small>{deals.length ? `${plural(deals.length, 'deal')} so far` : 'Not yet'}</small></>}</p>
          </section>
        );
      })}
      <section class="overall">
        <h3><b>All {found.over === ROBOTS.length ? 'six' : found.over || ''} robots</b><small>{plural(all.length, 'deal')}, {plural(all.length * 2, 'hand')} each</small></h3>
        <div class="ours"><b>{sum.ours.length}</b> {sum.ours.length === 1 ? 'deal' : 'deals'}</div>
        <span class="evens">{sum.same}</span>
        <div class="theirs"><b>{sum.theirs.length}</b> {sum.theirs.length === 1 ? 'deal' : 'deals'}</div>
        <p class="lead">{found.gap ? <><b>{Math.abs(found.gap.lead) < 0.5 ? '0' : <><i class={found.gap.lead > 0 ? 'a' : 'b'} />+{count(Math.round(Math.abs(found.gap.lead)))}</>}</b><small>±{count(Math.round(found.gap.margin))}</small></> : <><b>–</b><small>Too early</small></>}</p>
      </section>
      <p class="hint">{open && !isSame(open) ? 'Every card is one deal, and the number on it says how many chips the one got more than the other, over both of its hands. Press a card to see where they parted ways.' : 'Every deal came to the same for both.'}</p>
    </div>
  );
}

// ---------------------------------------------------------------- one deal, laid open

/** The matches that were opened to look at a deal. The record of a match only ever grows, so one with more deals takes the place of an older one. */
const records = signal<ReadonlyMap<string, { done: number; doc: MatchDocument | null }>>(new Map());
async function fetchRecord(id: string, done: number): Promise<void> {
  if ((records.peek().get(id)?.done ?? -1) >= done) return;
  const put = (doc: MatchDocument | null, at = done) => { records.value = new Map(records.peek()).set(id, { done: at, doc }); };
  put(records.peek().get(id)?.doc ?? null);
  try {
    const response = await fetch(`/api/matches/${encodeURIComponent(id)}`);
    if (!response.ok) throw new Error(String(response.status));
    put(await response.json() as MatchDocument);
  } catch { put(records.peek().get(id)?.doc ?? null, -1); }
}

function Open({ racers, found }: { racers: [Racer, Racer]; found: Comparison }) {
  const order = dealsIn(found).filter((d) => !isSame(d)).sort(bySize), d = shownIn(found);
  const wanted = d?.matches.map((id) => ({ id, done: matches.value.find((m) => m.id === id)?.pairsDone ?? 0 })) ?? [];
  useEffect(() => { for (const { id, done } of wanted) void fetchRecord(id, done); }, [wanted.map((w) => `${w.id} ${w.done}`).join()]);
  const docs = wanted.map(({ id }) => records.value.get(id)?.doc ?? null);
  const hands = useMemo(() => (d && docs.every((x) => x !== null) ? docs.map((x) => handsOf(x!.events, x!.summary.settings.stack, d.deal)) : null), [d && keyOf(d), ...docs]);
  if (!d) return null;
  const at = order.findIndex((x) => keyOf(x) === keyOf(d)), more = chipsApart(d), robot = ROBOTS[d.step - 1], several = new Set(dealsIn(found).map((x) => x.set)).size > 1;
  const turn = (by: number) => compareWith({ a: racers[0].id, b: racers[1].id, deal: keyOf(order[at + by]) });
  return (
    <section class="opened" aria-label="One deal, laid open">
      <header>
        <div>
          <h3>{at === 0 ? 'The deal that made the biggest difference' : `Deal ${d.deal + 1} against ${robot.name}`}</h3>
          <p>{at === 0 && `Deal ${d.deal + 1} against ${robot.name}${several ? `, card set ${d.set}` : ''}. `}{at !== 0 && several && `Card set ${d.set}. `}{isSame(d) ? 'It came to the same for both.' : <><b>{racers[more > 0 ? 0 : 1].name}</b> got {chips(more)} more out of it, lucky cards not counted.</>}</p>
        </div>
        {order.length > 1 && <nav aria-label="Other deals">
          <button type="button" aria-label="A deal that made a bigger difference" disabled={at <= 0} onClick={() => turn(-1)}><Left /></button>
          <span>{at < 0 ? '' : `${at + 1} of ${order.length}`}</span>
          <button type="button" aria-label="The deal that made the next smaller difference" disabled={at < 0 || at === order.length - 1} onClick={() => turn(1)}><Right /></button>
        </nav>}
      </header>
      {hands && hands[0].length === 2 && hands[1].length === 2 ? <>
        <div class="bothhands">{[0, 1].map((leg) => <Hand key={leg} racers={racers} robot={robot.name} played={[hands[0][leg], hands[1][leg]]} matches={d.matches} />)}</div>
        <Bill racers={racers} hands={hands} deal={d} />
      </> : <p class="fetching">{wanted.some(({ id }) => records.value.get(id)?.done === -1) ? 'The cards could not be fetched. Press the deal again to try once more.' : 'Fetching the cards …'}</p>}
    </section>
  );
}

const Cards = ({ cards }: { cards: readonly Card[] }) => <span class="inhand">{cards.map((c) => <span key={c} class={/[dh]$/.test(c) ? 'red' : ''}>{cardText(c)}</span>)}</span>;

/** A row of moves and cards in few words, the way somebody would tell it. */
const Told = ({ steps, robot }: { steps: readonly Step[]; robot: string }) => <>{steps.map((s, i) => (
  <span key={i} class={s.type === 'move' && s.own ? 'own' : ''}>{s.type === 'cards' ? <>{STREETS[s.street]} <Cards cards={s.cards} /></> : s.own ? did(s.event) : `${robot} ${uncapital(did(s.event))}`}</span>
))}</>;

/** "a full house, aces over sixes", "two pair, aces and tens" */
const hand = (label: string) => `${/^(Royal|Straight|Flush|Full|Pair)/.test(label) ? 'a ' : ''}${uncapital(label)}`;
const endOf = ({ net, shown }: Played) => `${net > 0 ? `Won ${count(net)}` : net < 0 ? `Lost ${count(-net)}` : 'Split the pot'}${shown ? ` with ${hand(shown[0].label)}` : ''}`;

/** One of the two hands: what both did, the move where they parted, and what came of it for each. */
function Hand({ racers, robot, played, matches: ids }: { racers: [Racer, Racer]; robot: string; played: [Played, Played]; matches: [string, string] }) {
  const [x, y] = played, same = sameHand(x, y), at = together(x, y), before = x.steps[at] ?? y.steps[at];
  const link = (i: number) => <a class="see" href={`/match/${ids[i]}?event=${played[i].from}`} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go('table', ids[i], played[i].from); }}><Play />Watch</a>;
  return (
    <section class="onehand">
      <h4>{x.leg ? 'Swapped hand' : 'First hand'}</h4>
      <p class="holding">Both hold <Cards cards={x.own} /> against <Cards cards={x.robot} /></p>
      {at > 0 && <p class="moves"><Told steps={x.steps.slice(0, at)} robot={robot} /></p>}
      {same ? <div class="alike"><p>Both played it the same way.</p><b>{endOf(x)}</b>{link(0)}</div> : <>
        <p class="junction">{before?.type === 'move' && (before.toCall ? `${count(before.pot)} in the middle, ${count(before.toCall)} to call` : `${count(before.pot)} in the middle, nothing to call`)}</p>
        <svg class="points" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><path d="M50 0C50 18 25 12 25 30" style={{ stroke: racers[0].colour }} /><path d="M50 0C50 18 75 12 75 30" style={{ stroke: racers[1].colour }} /></svg>
        <div class="ways">{played.map((p, i) => {
          const move = p.steps[at], rest = p.steps.slice(at + 1);
          return (
            <div key={i} class={i ? 'b' : 'a'}>
              <h5>{racers[i].name}</h5>
              {move?.type === 'move' ? <><b class="parted">{did(move.event)}</b>{move.event.cause && <small class="cause">{why(move.event)}</small>}</> : <b class="parted">–</b>}
              {rest.length > 0 && <p class="moves"><Told steps={rest} robot={robot} /></p>}
              <p class="outcome"><b>{endOf(p)}</b>{link(i)}</p>
            </div>
          );
        })}</div>
      </>}
    </section>
  );
}

/** How the number on the card comes about: both hands as they were played, and the same without lucky cards. */
function Bill({ racers, hands, deal }: { racers: [Racer, Racer]; hands: Played[][]; deal: SharedDeal }) {
  return (
    <table class="bill">
      <thead><tr><th scope="col">Chips</th><th scope="col">First hand</th><th scope="col">Swapped</th><th scope="col">Together</th><th scope="col">Without lucky cards</th></tr></thead>
      <tbody>{racers.map((r, i) => {
        const nets = hands[i].map((h) => h.net);
        return <tr key={r.id}><th scope="row"><i class={i ? 'b' : 'a'} />{r.name}{deal.looks[i] > 1 && <small>, on average over {deal.looks[i]} times</small>}</th>{[...nets, nets[0] + nets[1]].map((n, k) => <td key={k}>{signed(n)}</td>)}<td><b>{signed(deal.nets[i] * 4)}</b></td></tr>;
      })}</tbody>
    </table>
  );
}

// ---------------------------------------------------------------- everybody against everybody

/** Like the table of distances in a timetable: every pair of climbers, and how far they are apart. */
function Everybody({ field: { players, between }, racers }: { field: Field; racers: [Racer, Racer] }) {
  const box = useRef<HTMLDivElement>(null), name = (id: PlayerId) => { const { name: n, detail } = playerById(id); return players.some((p) => p !== id && playerById(p).name === n) ? `${n} ${detail}` : n; };
  return (
    <section class="distances">
      <h3>Everybody against everybody</h3>
      <p>How far the player on the left is ahead of the one at the top. Press a field to open the comparison.</p>
      <div class="scroller" ref={box}>
        <table>
          <thead><tr><td />{players.slice(1).map((q) => <th key={q} scope="col" style={{ '--c': colourOf(playerById(q)) }}><img src={`/portraits/${playerById(q).character}.webp`} alt="" width="34" height="34" />{name(q)}</th>)}</tr></thead>
          <tbody>{players.slice(0, -1).map((p, i) => (
            <tr key={p}><th scope="row" style={{ '--c': colourOf(playerById(p)) }}><img src={`/portraits/${playerById(p).character}.webp`} alt="" width="34" height="34" />{name(p)}</th>
              {players.slice(1).map((q, j) => {
                if (j < i) return <td key={q} />;
                const { gap, over } = between(p, q), leader = leaderIn(gap), on = racers.every((r) => r.id === p || r.id === q);
                return <td key={q}><button type="button" class={`far ${!gap ? 'none' : leader === null ? 'close' : leader ? 'behind' : 'ahead'}`} aria-pressed={on} aria-label={`${name(p)} against ${name(q)}`} onClick={() => { compareWith({ a: p, b: q }); box.current?.closest('.station')?.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                  {gap ? <><b>{signed(gap.lead)}</b><small>{leader === null ? 'Close' : leader ? 'Behind' : 'Ahead'} ±{count(Math.round(gap.margin))}</small>{over < ROBOTS.length && <small>over {plural(over, 'robot')}</small>}</> : <><b>–</b><small>Too early</small></>}
                </button></td>;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}
