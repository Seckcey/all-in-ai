import { useEffect, useMemo } from 'preact/hooks';
import { chipsApart, climbersIn, compare, dealsIn, DEALS_FOR_GAP, isSame, leaderIn, type Comparison, type SharedDeal, type StepResults } from '../../../shared/compare.ts';
import { climbs, COURSE, FIRST_COURSE, ROBOTS } from '../../../shared/ladder.ts';
import { complete, leaderboard } from '../../../shared/marks.ts';
import { isTest } from '../../../shared/players.ts';
import type { PlayerId } from '../../../shared/protocol.ts';
import { isRobot, mean } from '../../../shared/rating.ts';
import { colourOf } from '../art/palette.ts';
import { handsOf, sameHand, together, type Played, type Step } from '../replay/fork.ts';
import { climbed, compareWith, duel, loadClimbed, matches, status } from '../state.ts';
import { count, did, plural, signed, STREETS, uncapital, why } from '../words.ts';
import { Answers } from './answers.tsx';
import { Cards, choose, Everybody, Nobody, Racers, racersOf, useRecords, Watch, type Standing } from './climbers.tsx';
import { Left, Right } from './icons.tsx';
import { Tabs } from './ladder.tsx';
import { Race, type Racer } from './race.tsx';

/** Two climbers held against each other: question by question on the present Ladder, and deal by deal on the first one. */
export function ComparePage() {
  const all = matches.value, { course, a, b } = duel.value;
  const { ladder, now, before } = useMemo(() => {
    const ladder = climbs(all), present = ladder.filter((c) => complete(c));
    const first = ladder.filter((c) => c.course === FIRST_COURSE && !isRobot(c.player) && c.steps.some((m) => m && m.pairsDone && !isTest(m.settings.players)));
    return { ladder: present, now: leaderboard(present).players.map((p) => p.player), before: new Set(first.map((c) => c.player)).size };
  }, [all]);
  // An address that names nobody opens the present Ladder as soon as there are two to compare, and until then the first one, if there is something to see.
  const first = status.value ? before > 0 && (course === FIRST_COURSE || (course === undefined && now.length < 2 && before > 1)) : course === FIRST_COURSE;
  // Whoever has climbed both keeps their place when the visitor goes from one to the other.
  const to = (next: number) => () => { compareWith({ a, b, course: next }); };
  return (
    <main class="station">
      <Tabs says={first ? 'Two AIs with the very same cards: where did they part ways, and who got more out of it?' : 'Two AIs, the very same questions: which ones did only one of them get right?'} />
      {(before > 1 || first) && <div class="ladders"><div role="group" aria-label="Which Ladder">
        <button type="button" aria-pressed={!first} onClick={to(COURSE)}>The Ladder<span>, question by question</span></button>
        <button type="button" aria-pressed={first} onClick={to(FIRST_COURSE)}>The first Ladder<span>, card by card</span></button>
      </div></div>}
      {first ? <FirstLadder /> : <Answers climbs={ladder} players={now} ready={status.value !== null} />}
    </main>
  );
}

// ---------------------------------------------------------------- the first Ladder

function FirstLadder() {
  useEffect(() => { void loadClimbed(); }, []);
  const steps = climbed.value, field = useMemo(() => (steps ? fieldOf(steps) : null), [steps]);
  const chosen = field && choose(field.players, duel.value, (p, q) => field.between(p, q).over), found = chosen && field.between(...chosen);
  const racers = chosen && racersOf(...chosen), set = found ? Math.max(1, ...dealsIn(found).map((d) => d.set)) : 1, pick = (a: PlayerId, b: PlayerId) => compareWith({ a, b, course: FIRST_COURSE });
  return <>
    <section class="poster duel" aria-label="Card by card" style={racers ? { '--a': racers[0].colour, '--b': racers[1].colour } : undefined}>
      <Race racers={racers} found={found} set={set} />
      {field && !chosen && <Nobody title="One train is still missing">Only one AI has climbed the first Ladder, so there is nobody to compare it with. On the present one there are new questions, with a right answer to each.</Nobody>}
      {field && racers && found && <>
        <Racers players={field.players} racers={racers} pick={pick}><Reaches {...found} /></Racers>
        {found.gap || dealsIn(found).length ? <><Rows racers={racers} found={found} /><Open racers={racers} found={found} /></>
          : <p class="apart">These two have no deals in common. They never played the same cards on a step of the first Ladder.</p>}
        {field.players.length > 2 && <Everybody players={field.players} racers={racers} between={(p, q) => farApart(field.between(p, q))} pick={pick} says="How far the player on the left is ahead of the one at the top. Press a field to open the comparison." />}
        <footer>
          <p>Big blinds per 100 hands, with lucky cards taken out. ± is the margin of error: with 95% confidence the true difference is no further off than that. As long as it is wider than the lead, luck could still explain who is ahead.</p>
        </footer>
      </>}
    </section>
    <section class="rules">
      <h2>How this comparison works</h2>
      <p>On the first Ladder everybody played whole hands against six robots, with the same cards, climb for climb. And in the same spot a robot always does the same, whoever it plays. So when two AIs get one deal, everything is alike until one of the two makes another move. From there on, every difference is their own doing.</p>
      <p>What somebody wins depends on the cards: maybe one of the two just had the better evening. Here both had the same evening, so most of that luck drops out and the ± gets smaller. How much smaller depends on how alike they play. In practice games of seven made-up players with the same cards, 94% to 99% of these margins were right.</p>
      <p>Every robot counts for the same share, from {DEALS_FOR_GAP} common deals on. One big deal can still decide a lot, and strong models could hardly be told apart in this way. So nobody climbs the first Ladder any more, and it does not count for the leaderboard. Its climbs can still be watched and compared.</p>
    </section>
  </>;
}

interface Field { players: PlayerId[]; between: (a: PlayerId, b: PlayerId) => Comparison }

/** Everybody who climbed it, the best first, and any two of them held against each other. */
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

const chips = (n: number) => plural(Math.round(Math.abs(n)), 'chip').replace(/^\d+/, (d) => count(Number(d)));

const Reaches = ({ gap, apart }: Comparison) => (!gap || apart === null ? null : (
  <dl class="reaches">
    <div><dt><i class="lit" />Margin with the same cards</dt><dd>±{count(Math.round(gap.margin))}</dd></div>
    <div><dt><i class="dim" />With cards of their own it would be</dt><dd>±{count(Math.round(apart))}</dd></div>
    <p>in big blinds per 100 hands</p>
  </dl>
));

function farApart({ gap, over }: Comparison): Standing {
  if (!gap) return { tone: 'none', title: '–', lines: ['Too early'] };
  const leader = leaderIn(gap), what = leader === null ? ['close', 'Close'] as const : leader ? ['behind', 'Behind'] as const : ['ahead', 'Ahead'] as const;
  return { tone: what[0], title: signed(gap.lead), lines: [`${what[1]} ±${count(Math.round(gap.margin))}`, ...(over < ROBOTS.length ? [`over ${plural(over, 'robot')}`] : [])] };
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
    return <button key={keyOf(d)} type="button" class={`gain ${i ? 'b' : 'a'} d${depth(d)}`} aria-pressed={d === open} aria-label={tip} data-tip={tip} onClick={() => { compareWith({ a: racers[0].id, b: racers[1].id, course: FIRST_COURSE, deal: keyOf(d) }); }}>{Math.max(1, Math.round(Math.abs(chipsApart(d))))}</button>;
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

function Open({ racers, found }: { racers: [Racer, Racer]; found: Comparison }) {
  const order = dealsIn(found).filter((d) => !isSame(d)).sort(bySize), d = shownIn(found);
  const { docs, failed } = useRecords(d?.matches ?? []);
  const hands = useMemo(() => (d && docs ? docs.map((x) => handsOf(x.events, x.summary.settings.stack, d.deal)) : null), [d && keyOf(d), ...docs ?? [null, null]]);
  if (!d) return null;
  const at = order.findIndex((x) => keyOf(x) === keyOf(d)), more = chipsApart(d), robot = ROBOTS[d.step - 1], several = new Set(dealsIn(found).map((x) => x.set)).size > 1;
  const turn = (by: number) => compareWith({ a: racers[0].id, b: racers[1].id, course: FIRST_COURSE, deal: keyOf(order[at + by]) });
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
      </> : <p class="fetching">{failed ? 'The cards could not be fetched. Press the deal again to try once more.' : 'Fetching the cards …'}</p>}
    </section>
  );
}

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
  const link = (i: number) => <Watch match={ids[i]} from={played[i].from} />;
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
