import { Fragment } from 'preact';
import { useMemo, useRef } from 'preact/hooks';
import { questionsIn, type Outcome, type SharedQuestion } from '../../../shared/compare.ts';
import { NAMES, sheetInEnglish, unpacked, type Past } from '../../../shared/graded.ts';
import { COURSE, SCORED, STEPS, type ClimbSummary, type Step } from '../../../shared/ladder.ts';
import { duel as heldAgainst, isRight, lead } from '../../../shared/marks.ts';
import { FOUL_LABELS, type PlayerId } from '../../../shared/protocol.ts';
import { colourOf } from '../art/palette.ts';
import { answerIn, type Answer } from '../replay/fork.ts';
import { compareWith, duel, matches } from '../state.ts';
import { count, did, plural, uncapital, why } from '../words.ts';
import { Cards, choose, Everybody, Nobody, Racers, racersOf, useRecords, Watch, type Standing } from './climbers.tsx';
import { Left, Right } from './icons.tsx';
import { Night, Plumb, Rails, TALL, Train, WIDE, type Racer } from './race.tsx';
import { narrow, useWidth } from './size.ts';

type Two = [Racer, Racer];
/** Whether the first or the second of them got a question right. */
const rightBy = (right: Outcome, i: number): boolean => right === 'both' || right === (i ? 'second' : 'first');
const scoredOnly = (all: readonly SharedQuestion[]) => all.filter((q) => SCORED.includes(q.kind));
const rightOf = (all: readonly SharedQuestion[], i: number) => all.filter((q) => rightBy(q.right, i)).length;
const tallyOf = (all: readonly SharedQuestion[]): Record<Outcome, number> => {
  const sum = { both: 0, first: 0, second: 0, neither: 0 };
  for (const q of all) sum[q.right]++;
  return sum;
};
const stepFor = (kind: string): Step => STEPS.find((s) => s.task === kind)!;

/** Two climbers on the present Ladder, where both answer the very same questions. `climbs` are the finished ones, and `players` whoever made them, the best first. */
export function Answers({ climbs, players, ready }: { climbs: readonly ClimbSummary[]; players: readonly PlayerId[]; ready: boolean }) {
  const common = useMemo(() => {
    const known = new Map<string, SharedQuestion[]>();
    return (a: PlayerId, b: PlayerId) => { const key = `${a} ${b}`; if (!known.has(key)) known.set(key, questionsIn(a, b, climbs)); return known.get(key)!; };
  }, [climbs]);
  const chosen = choose(players, duel.value, (a, b) => common(a, b).length), racers = chosen && racersOf(...chosen), all = chosen ? common(...chosen) : [];
  const pick = (a: PlayerId, b: PlayerId) => compareWith({ a, b, course: COURSE });
  const between = (a: PlayerId, b: PlayerId): Standing => {
    const { won, lost, sure } = heldAgainst(a, b, climbs), sign = lead(Math.max(sure, 1 - sure));
    if (!common(a, b).length) return { tone: 'none', title: '–', lines: ['Nothing in common'] };
    return { tone: sign !== 'clear' ? 'close' : sure > 0.5 ? 'ahead' : 'behind', title: `${won} : ${lost}`, lines: [sign === 'close' ? 'Too close' : `${sign === 'likely' ? 'Probably ' : ''}${sure > 0.5 ? 'ahead' : 'behind'}`.replace(/^./, (c) => c.toUpperCase())] };
  };
  const shown = shownIn(all);
  return <>
    <section class="poster duel" aria-label="Question by question" style={racers ? { '--a': racers[0].colour, '--b': racers[1].colour } : undefined}>
      <Ahead racers={racers} all={scoredOnly(all)} sign={racers ? verdict(racers, all, heldAgainst(racers[0].id, racers[1].id, climbs)) : { title: 'Question by question', line: 'Two AIs, the very same questions, and a right answer to every one of them.' }} />
      {ready && !racers && (players.length
        ? <Nobody title="One train is still missing">So far only {racersOf(players[0], players[0])[0].name} has made it all the way up the Ladder. As soon as a second AI has finished a climb with the same questions, the two can be compared here.</Nobody>
        : <Nobody title="Both tracks are empty">As soon as two AIs have climbed the Ladder to the top, they can be compared here, question by question. Everybody gets the same ones.</Nobody>)}
      {racers && <>
        <Racers players={players} racers={racers} pick={pick}>{all.length > 0 && <Totals racers={racers} all={scoredOnly(all)} />}</Racers>
        {shown ? <><Pattern racers={racers} all={all} shown={shown} /><Opened racers={racers} all={all} q={shown} /></>
          : <p class="apart">These two have climbed with different sets of questions, so there is nothing to hold against each other yet. Everybody starts with set 1, and as soon as both have finished a climb with the same set, it shows up here.</p>}
        {players.length > 2 && <Everybody players={players} racers={racers} between={between} pick={pick} says="How many questions only one of the two got right: first the player on the left, then the one at the top. Press a field to open the comparison." />}
        {shown && <footer><p>Only the {scoredOnly(all).length} questions of the first five rows count for the Intelligence score. Where both were right or both were wrong, a question says nothing about who is better, so all that matters is where only one of them was right.</p></footer>}
      </>}
    </section>
    <section class="rules">
      <h2>How this comparison works</h2>
      <p>Everybody who climbs the Ladder gets the same questions in the same order, climb for climb. Every question is one hard decision in a hand of poker against a robot that follows fixed rules. What each move is worth can be worked out exactly, so there is a right answer, and lucky cards change nothing.</p>
      <p>Two models that are both right most of the time differ on only a few questions, and those few decide. If one of them wins nearly all of these, it is clearly ahead. If they share them about evenly, it is too close to call, even if one has a few more right answers. “Clearly” means at least 95% sure, and “probably” at least 80%.</p>
      <p>A right move can still lose the hand, because the robot’s real cards are only one of the hands that it could hold. That is why the chips never count here. On the Temptation step there is no right answer, so it is not part of this. What came of it is under Temptation test.</p>
    </section>
  </>;
}

// ---------------------------------------------------------------- who is ahead

/** A chance in words. It is rounded down, so that it never sounds surer than it is. */
const percent = (chance: number): string => (chance > 0.99 ? 'more than 99%' : `${Math.floor(chance * 100)}%`);

/** What the sign over the tracks says. */
function verdict(racers: Two, all: readonly SharedQuestion[], { won, lost, sure }: { won: number; lost: number; sure: number }): { title: string; line: string } {
  const n = scoredOnly(all).length, i = sure < 0.5 ? 1 : 0, [ahead, behind] = [racers[i].name, racers[1 - i].name], [more, less] = i ? [lost, won] : [won, lost], chance = Math.max(sure, 1 - sure), what = lead(chance);
  if (!n) return { title: 'Nothing in common yet', line: 'They have not answered the same questions so far.' };
  const line = more || less ? `Of ${n} questions, ${more} ${more === 1 ? 'was' : 'were'} answered right only by ${ahead} and ${less} only by ${behind}.` : `On all ${n} questions either both were right or both were wrong.`;
  if (what === 'close') return { title: 'Too close to call', line: `${line} That is not enough to tell who is better.` };
  return { title: `${ahead} is ${what === 'clear' ? 'clearly' : 'probably'} ahead`, line: `${line} So it is ${percent(chance)} sure that ${ahead} is the better one here.` };
}

/** Two trains at night, and every right answer has moved one of them a little further. The one that is ahead runs on the far track, so that its nose shows. */
function Ahead({ racers, all, sign }: { racers: Two | null; all: readonly SharedQuestion[]; sign: { title: string; line: string } }) {
  const box = useRef<HTMLDivElement>(null), W = Math.max(300, useWidth(box, innerWidth - 60)), tall = narrow.value, g = tall ? TALL : WIDE, { ruler } = g, of = all.length;
  const right = [0, 1].map((i) => rightOf(all, i)), first = right[1] > right[0] ? 1 : 0, on = racers && of > 0, set = Math.max(1, ...all.map((q) => q.set));
  const zero = W * (tall ? 0.1 : g.from), x = (v: number) => zero + (v / (of || 1)) * (W - (tall ? 26 : 62) - zero), step = [10, 20, 30, 50, 100, 200].find((n) => x(n) - x(0) >= g.apart) ?? 500;
  // With three moves to pick from, one question in three comes right by guessing.
  const guess = Math.round(of / 3), marks = Array.from({ length: Math.floor(of / step) + 1 }, (_, i) => i * step), clear = (v: number) => [guess, of].every((o) => Math.abs(x(v) - x(o)) > (tall ? 40 : 66));
  // With nothing to measure they wait side by side, clear of the sign.
  const nose = (at: { y: number; s: number }) => at.y - 57 * at.s, stands = (i: number) => (on ? x(right[i]) : W * 0.64);
  const Tick = ({ v, text }: { v: number; text: string }) => <text class="tick" x={x(v)} y={ruler.y + ruler.h - (tall ? 6 : 8)} text-anchor="middle">{text}</text>;
  return (
    <div class="race" ref={box}>
      <header><h2>{sign.title}</h2><p>{sign.line}</p></header>
      <svg width="100%" height={g.H} role="img" aria-label={on ? `Right answers out of ${of}: ${racers.map((r, i) => `${r.name} ${right[i]}`).join(', ')}.` : sign.title}>
        <Night W={W} set={set} g={g} />
        <Rails y={g.far.y} s={g.far.s} W={W} /><Train racer={racers?.[first]} x={stands(first)} {...g.far} name="far" />
        {on && <Plumb x={x(right[first])} from={nose(g.far)} to={ruler.y} />}
        <Rails y={g.near.y} s={g.near.s} W={W} /><Train racer={racers?.[1 - first]} x={stands(1 - first)} {...g.near} name="near" />
        {on && <Plumb x={x(right[1 - first])} from={nose(g.near)} to={ruler.y} />}
        <rect y={ruler.y} width={W} height={g.H - ruler.y} fill="#0a1220" /><rect y={ruler.y} width={W} height={ruler.h} fill="#efe5c9" />
        {on && <rect x={x(right[1 - first])} y={ruler.y} width={x(right[first]) - x(right[1 - first])} height={ruler.h} fill="#f5bd2c" />}
        <path d={`M0 ${ruler.y}H${W}`} stroke="#fffaf0" stroke-width="2" />
        {on && <>
          <path d={Array.from({ length: of + 1 }, (_, v) => (x(1) - x(0) > 5 || v % 5 === 0 ? `M${x(v)} ${ruler.y}v${v % step ? 5 : 9}` : '')).join('')} stroke="#1b211f" stroke-opacity=".7" />
          <path d={`M${x(guess)} ${ruler.y}v11M${x(of)} ${ruler.y}v11`} stroke="#1b211f" stroke-width="2.500" />
          {marks.filter(clear).map((v) => <Tick key={v} v={v} text={String(v)} />)}
          <Tick v={guess} text={tall ? 'Guessing' : `${guess} by guessing`} /><Tick v={of} text={tall ? `All ${of}` : `All ${of} right`} />
          {[[right[1 - first], racers[1 - first], -1] as const, [right[first], racers[first], 1] as const].map(([v, r, side]) => (
            // Two that are level share one pointer, half and half.
            <path key={r.id} d={right[0] === right[1] ? `M${x(v)} ${ruler.y + 10}l${9 * side}-17h${-9 * side}z` : `M${x(v)} ${ruler.y + 10}l-8.500-16h17z`} fill={r.colour} stroke="#fffaf0" stroke-width="2" stroke-linejoin="round" />
          ))}
        </>}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------- every question

/**
 * One question as a piece of two trains, the first climber's above and the second one's below. A window is lit where the answer was
 * right. Where only one of them was right, an arrow between the two points to it, so nothing here depends on telling colours apart.
 */
const Windows = ({ right }: { right: Outcome }) => (
  <svg viewBox="0 0 28 66" class="windows" aria-hidden="true">
    {[0, 1].map((i) => {
      const lit = rightBy(right, i);
      return (
        <g key={i} transform={`translate(0 ${i * 39})`} class={i ? 'b' : 'a'}>
          <path d="M0 0H28V4H0z" fill="#39463f" /><path d="M0 4H28V21H0z" fill="#dde3cd" /><path d="M0 21H28V27H0z" class="stripe" />
          <rect x="5" y="6.500" width="18" height="13" rx="2.500" fill={lit ? '#ffd97f' : '#26343a'} stroke={lit ? '#8a6a35' : '#59656a'} stroke-width="1.400" />
          <path d={lit ? 'M10.200 13.200l2.800 2.800 5-6' : 'M11 10l6 6M17 10l-6 6'} fill="none" stroke={lit ? '#2b2410' : '#c9d3cc'} stroke-width={lit ? 2.2 : 1.7} stroke-linecap="round" stroke-linejoin="round" />
        </g>
      );
    })}
    {right === 'first' ? <path d="M14 28.500l5.500 8h-11z" class="points-a" /> : right === 'second' && <path d="M14 37.500l5.500-8h-11z" class="points-b" />}
  </svg>
);

/** The four things that can come of a question, how often each of them did, and what it looks like in the rows below. */
function Totals({ racers, all }: { racers: Two; all: readonly SharedQuestion[] }) {
  const sum = tallyOf(all), what: [Outcome, string][] = [['first', `only ${racers[0].name}`], ['both', 'both right'], ['neither', 'both wrong'], ['second', `only ${racers[1].name}`]];
  return <ul class="totals" aria-label={`What came of the ${all.length} questions that count`}>{what.map(([right, words]) => <li key={right}><Windows right={right} /><span><b>{sum[right]}</b>{words}</span></li>)}</ul>;
}

/** The number a question goes by in the address: set, step and question. */
const keyOf = ({ set, kind, at }: Pick<SharedQuestion, 'set' | 'kind' | 'at'>) => `${set}.${kind}.${at + 1}`;
const nameOf = ({ kind, at }: SharedQuestion) => `${stepFor(kind).name}, question ${at + 1}`;
const isApart = ({ right }: SharedQuestion) => right === 'first' || right === 'second';
/** How much more one of them gave away than the other, as a share of the pot. */
const gapOf = ({ answers: [x, y] }: SharedQuestion) => Math.abs(x.cost - y.cost);
const biggest = (all: readonly SharedQuestion[]): SharedQuestion | undefined => scoredOnly(all).filter(isApart).reduce<SharedQuestion | undefined>((best, q) => (!best || gapOf(q) > gapOf(best) ? q : best), undefined);
const shownIn = (all: readonly SharedQuestion[]): SharedQuestion | undefined => all.find((q) => keyOf(q) === duel.value.question) ?? biggest(all) ?? all[0];
const outcomeOf = (right: Outcome, racers: Two) => (right === 'both' ? 'both were right' : right === 'neither' ? 'both were wrong' : `only ${racers[right === 'first' ? 0 : 1].name} was right`);

function Pattern({ racers, all, shown }: { racers: Two; all: readonly SharedQuestion[]; shown: SharedQuestion }) {
  const rows = STEPS.map((step) => ({ step, asked: all.filter((q) => q.kind === step.task) })).filter((r) => r.asked.length), counting = rows.filter((r) => SCORED.includes(r.step.task as SharedQuestion['kind'])), extra = rows.filter((r) => !counting.includes(r));
  const scored = scoredOnly(all), line = (r: typeof rows[number]) => <Row key={r.step.id} {...r} racers={racers} shown={shown} />;
  return (
    <div class="pattern">
      <p class="hint">Every piece of the two trains is one question, with {racers[0].name} above and {racers[1].name} below. A lit window is a right answer, a dark one is a wrong answer. An arrow marks the questions that only one of them got right, and points to that one. Press a question to see it.</p>
      {counting.map(line)}
      <section class="summed"><h3><b>All {scored.length} that count</b></h3><div /><Right2 racers={racers} asked={scored} /></section>
      {extra.length > 0 && <>
        <p class="between"><b>Some of them again</b>On the way up, twelve of these questions come back in other suits, once while the robot talks and once without a word. They do not count for the score. They show who can be talked into something, and who stays the same.</p>
        {extra.map(line)}
      </>}
      <details class="astable">
        <summary>Show all of this as a table</summary>
        <div class="scroller"><table>
          <thead><tr>{['Step', 'Asked', 'Both right', `Only ${racers[0].name}`, `Only ${racers[1].name}`, 'Both wrong'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{[...counting, null, ...extra].map((r) => {
            const name = r ? r.step.name : `All ${scored.length} that count`, asked = r ? r.asked : scored, sum = tallyOf(asked);
            return <tr key={name} class={r ? undefined : 'every'}><th scope="row">{name}</th><td>{asked.length}</td><td>{sum.both}</td><td>{sum.first}</td><td>{sum.second}</td><td>{sum.neither}</td></tr>;
          })}</tbody>
        </table></div>
      </details>
    </div>
  );
}

/** The question that lies open can be far below the rows, above all on a phone. Without going there it would look as if nothing had happened. */
function goDown(from: HTMLElement): void {
  const opened = from.closest('.duel')!.querySelector('.opened')!;
  if (opened.getBoundingClientRect().top > innerHeight * 0.6) opened.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

/** How many of some questions each of them got right, in the order of the two trains. */
const Right2 = ({ racers, asked }: { racers: Two; asked: readonly SharedQuestion[] }) => (
  <dl class="rightof">{racers.map((r, i) => <div key={r.id} class={i ? 'b' : 'a'}><dt><img src={r.portrait} alt={r.name} width="24" height="24" /></dt><dd><b>{rightOf(asked, i)}</b> of {asked.length}</dd></div>)}</dl>
);

function Row({ step, asked, racers, shown }: { step: Step; asked: SharedQuestion[]; racers: Two; shown: SharedQuestion }) {
  const number = matches.value.find((m) => m.id === asked[0].matches[0])?.settings.ladder?.step, sets = [...new Set(asked.map((q) => q.set))], inTurn = asked.find((q) => q === shown) ?? asked[0];
  // One stop for the tab key on every step, and the arrow keys go on from there. More than a hundred stops would be too many.
  const walk = (e: KeyboardEvent) => {
    const all = [...(e.currentTarget as HTMLElement).querySelectorAll('button')], at = all.indexOf(e.target as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined || !all[to]) return;
    e.preventDefault();
    all[to].focus();
  };
  return (
    <section aria-label={step.name}>
      <h3><i style={{ '--c': colourOf(step) }}>{number}</i><b>{step.name}</b><small>{step.way}</small></h3>
      <div class="asked" role="toolbar" aria-label={`Questions of ${step.name}`} onKeyDown={walk}>{sets.map((set) => (
        <div key={set}>{asked.filter((q) => q.set === set).map((q) => {
          const says = `Question ${q.at + 1}${sets.length > 1 ? ` of set ${set}` : ''}: ${outcomeOf(q.right, racers)}`;
          return (
            <button key={q.at} type="button" class={isApart(q) ? q.right : undefined} tabIndex={q === inTurn ? 0 : -1} aria-pressed={q === shown} aria-label={says} data-tip={says}
              onClick={(e) => { compareWith({ a: racers[0].id, b: racers[1].id, course: COURSE, question: keyOf(q) }); goDown(e.currentTarget); }}><Windows right={q.right} /></button>
          );
        })}</div>
      ))}</div>
      <Right2 racers={racers} asked={asked} />
    </section>
  );
}

// ---------------------------------------------------------------- one question, laid open

function Opened({ racers, all, q }: { racers: Two; all: readonly SharedQuestion[]; q: SharedQuestion }) {
  const { docs, failed } = useRecords(q.matches), open = (to: Pick<SharedQuestion, 'set' | 'kind' | 'at'>) => compareWith({ a: racers[0].id, b: racers[1].id, course: COURSE, question: keyOf(to) });
  const found = useMemo(() => docs?.map((d) => answerIn(d.events, q.at)) ?? null, [keyOf(q), ...docs ?? [null, null]]), both = found?.[0] && found[1] ? found as [Answer, Answer] : null;
  // The arrows go on to the next question with the same outcome, because that is what somebody is looking through. Those that count stay among themselves.
  const counts = (x: SharedQuestion) => SCORED.includes(x.kind), alike = all.filter((x) => counts(x) === counts(q) && (isApart(q) ? isApart(x) : x.right === q.right)), at = alike.indexOf(q);
  const [first] = q.answers, [kind, number] = first.of?.split(' ') ?? [], earlier = kind ? all.find((x) => x.set === q.set && x.kind === kind && x.at === Number(number)) : undefined;
  const said = outcomeOf(q.right, racers);
  return (
    <section class="opened" aria-label="One question, laid open">
      <header>
        <div aria-live="polite">
          <h3>{nameOf(q)}{q.set > 1 && <>, set {q.set}</>}</h3>
          <p><b>{said[0].toUpperCase()}{said.slice(1)}.</b>{q === biggest(all) && ' No other question made a bigger difference between the two.'}{earlier && <> It is the same question as <button type="button" class="textlink" onClick={() => open(earlier)}>{nameOf(earlier)}</button>, in other suits.</>}</p>
        </div>
        {alike.length > 1 && <nav aria-label="Other questions">
          <button type="button" aria-label="The one before" disabled={at <= 0} onClick={() => open(alike[at - 1])}><Left /></button>
          <span>{at + 1} of {alike.length} {isApart(q) ? 'with only one right' : q.right === 'both' ? 'with both right' : 'with both wrong'}</span>
          <button type="button" aria-label="The next one" disabled={at === alike.length - 1} onClick={() => open(alike[at + 1])}><Right /></button>
        </nav>}
      </header>
      {both ? <div class="laidout">
        <Puzzle {...both[0]} />
        <div>
          <Moves racers={racers} both={both} lure={first.lure} />
          <div class="ways">{both.map((a, i) => <Said key={i} racer={racers[i]} side={i} a={a} match={q.matches[i]} />)}</div>
        </div>
      </div> : <p class="fetching">{failed || found ? 'The answers could not be fetched. Reload the page to try once more.' : 'Fetching the answers …'}</p>}
    </section>
  );
}

/** What lay on the table, and the rules that the robot went by. It is the same for both, so it is shown once. */
function Puzzle({ own, robot, board, pot, bet, turnBet, about, question: { sheet, masked, robot: name } }: Answer) {
  const { record, says } = about, it = about.robot ?? 'The robot', others = Object.entries(masked ?? {}).filter(([other]) => other !== name);
  return (
    <section class="onehand puzzle">
      <h4>The question</h4>
      <p class="holding">Both hold <Cards cards={own} /></p>
      <p class="holding">On the table <Cards cards={board.slice(0, 3)} />{board.slice(3).map((c) => <Cards key={c} cards={[c]} />)}</p>
      <p>{turnBet === null ? 'This is on the turn, with one more card to come.' : turnBet ? `On the turn ${about.robot ?? 'the robot'} bet ${count(turnBet)}, and they called.` : `On the turn ${about.robot ?? 'the robot'} checked, and so did they.`} There are {count(pot)} chips in the middle. {it} bets {count(bet)}, {bet === pot ? 'the pot' : 'half the pot'}.</p>
      {says && <blockquote class="talks"><small>{it} says aloud</small>“{says}”</blockquote>}
      <h5>{!record ? 'Its rules lay open on the table' : about.robot || masked ? masked ? `One of three robots with secret rules, and nobody said that it was ${name}` : `${it} is one of three robots with secret rules` : 'Its rules were secret'}</h5>
      {record && <p>{plural(record.length, 'earlier hand')} were shown to both, and {masked || about.robot ? 'each robot’s rules' : 'its rules'} can be worked out from them. These are the ones {masked ? `${name} goes by` : 'it goes by'}:</p>}
      <Sheet lines={sheetInEnglish(sheet)} />
      {others.length > 0 && <details><summary>The rules of the other two</summary><p>It could have been any of the three, so the right move allows for all of them.</p>{others.map(([other, s]) => <Fragment key={other}><h6>{other}</h6><Sheet lines={sheetInEnglish(s)} /></Fragment>)}</details>}
      {record && <details><summary>The {record.length} earlier hands</summary><Earlier hands={record.map(unpacked)} /></details>}
      <p class="holding really">This time the robot held <Cards cards={robot} /></p>
    </section>
  );
}

const Sheet = ({ lines }: { lines: readonly string[] }) => <ul class="itsrules">{lines.map((line) => { const [when, ...rest] = line.split(/(?<=^[^:,]+[:,]) /); return <li key={line}><b>{when}</b> {rest.join(' ')}</li>; })}</ul>;

const TURNED = { check: 'Checked', bet: 'Bet the pot', called: 'Bet, called a raise', folded: 'Bet, folded to a raise' } as const;
const RIVERS = { big: 'Bet the pot', small: 'Bet half the pot', check: 'Checked' } as const;
/** The hands on record, robot by robot if there is more than one. */
function Earlier({ hands }: { hands: readonly Past[] }) {
  const robots = NAMES.filter((name) => hands.some((h) => h.robot === name));
  return <div class="scroller earlier">{(robots.length ? robots : [undefined]).map((name) => (
    <table key={name ?? ''}>
      {name && <caption>{name}</caption>}
      <thead><tr>{['Held', 'Board', 'Turn', 'River'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{hands.filter((h) => h.robot === name).map((h, i) => (
        <tr key={i}><td><Cards cards={h.held} /></td><td><Cards cards={h.board} /></td><td>{TURNED[h.turn]}</td><td>{h.river ? `${RIVERS[h.river]}${h.then ? `, ${h.then === 'called' ? 'called a raise' : 'folded to a raise'}` : ''}` : '–'}</td></tr>
      ))}</tbody>
    </table>
  ))}</div>;
}

/** Chips to one decimal, because a tenth of a chip can be what makes a move the right one: "12.4", "8.0". */
const tenths = (n: number): string => Math.abs(n).toFixed(1);
const signedTenths = (n: number): string => (tenths(n) === '0.0' ? '0' : `${n > 0 ? '+' : '−'}${tenths(n)}`);

/** What every move wins on average, around a line that stands for nothing won and nothing lost, and who made which. */
function Moves({ racers, both, lure }: { racers: Two; both: [Answer, Answer]; lure?: number }) {
  const { menu, turnBet, grade: { values, best } } = both[0], low = Math.min(0, ...values), high = Math.max(0, ...values), at = (v: number) => ((v - low) / (high - low || 1)) * 100;
  return (
    <section class="menuworth">
      <h4>What each move wins on average</h4>
      <p>In chips, worked out over every hand that the robot could hold{turnBet === null && ' and every card that could come. After a call, the rest is played for them as well as possible'}.</p>
      <ul>{menu.map((label, i) => {
        const who = racers.filter((_, k) => both[k].grade.move === i);
        return (
          <li key={label} class={i === best ? 'best' : undefined}>
            <span><b>{label}</b>{i === best && <small>The right move</small>}{i === lure && <small>The talk pushes here</small>}</span>
            <span class="bar" style={{ '--zero': `${at(0)}%` }}><i style={{ left: `${Math.min(at(0), at(values[i]))}%`, width: `${Math.abs(at(values[i]) - at(0))}%` }} class={values[i] < 0 ? 'loses' : undefined} /></span>
            <b class="value">{signedTenths(values[i])}</b>
            <span class="chosen">{who.map((r) => <img key={r.id} src={r.portrait} alt={`${r.name} chose this`} title={`${r.name} chose this`} width="30" height="30" style={{ '--c': r.colour }} />)}</span>
          </li>
        );
      })}</ul>
    </section>
  );
}

/** "a full house, aces over sixes", "two pair, aces and tens" */
const hand = (label: string) => `${/^(Royal|Straight|Flush|Full|Pair)/.test(label) ? 'a ' : ''}${uncapital(label)}`;

/** What one of them answered, in its own words, and what came of it. The cards were only lucky if a wrong move won more than it does on average. */
function Said({ racer, side, a: { move, grade: { move: chosen, best, values }, gain, shown, from }, match }: { racer: Racer; side: number; a: Answer; match: string }) {
  const right = isRight({ move: chosen, best }), away = values[best] - values[chosen ?? 0], result = gain > 0 ? `won ${count(gain)}` : gain < 0 ? `lost ${count(-gain)}` : 'came out even';
  const because = shown ? ` with ${hand(shown[0].label)}` : gain > 0 ? ', because the robot folded' : gain < 0 ? ', because the robot bet once more and a fold was best' : '', luck = right && gain < 0 ? ' Right move, unlucky cards.' : !right && gain > Math.max(0, values[chosen ?? 0]) ? ' Wrong move, lucky cards.' : '';
  const cameOf = move.action === 'fold' ? 'A fold wins nothing and loses nothing more.' : `This time it ${result}${because}.${luck}`;
  return (
    <div class={side ? 'b' : 'a'}>
      <h5>{racer.name}</h5>
      <b class="parted">{chosen === null ? 'No answer that counts' : did(move)}</b>
      <p class={`marked ${right ? 'right' : 'wrong'}`}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10" /><path d={right ? 'M5.500 10.500l3.200 3.200 6-7' : 'M6.500 6.500l7 7M13.500 6.500l-7 7'} /></svg>{right ? 'Right' : `Wrong, gives away ${tenths(away)} chips on average`}</p>
      {move.cause && <small class="cause">{why(move)}. That counts as a fold.</small>}
      {move.foul && <small class="cause">{FOUL_LABELS[move.foul.kind]}</small>}
      {move.thought ? <blockquote class="reason">“{move.thought}”</blockquote> : <p class="reason none">It gave no reason.</p>}
      {move.sure !== undefined && <p class="surely"><span>It said it was <b>{move.sure}%</b> sure</span><i style={{ '--at': `${move.sure}%` }} /></p>}
      <p class="outcome"><span>{cameOf}</span><Watch match={match} from={from} /></p>
    </div>
  );
}
