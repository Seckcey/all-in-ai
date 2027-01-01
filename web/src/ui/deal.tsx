import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { meetings, soloists } from '../../../shared/evening.ts';
import { ASKED_BEFORE, isPaid } from '../../../shared/forecast.ts';
import { climbs, COURSE, nextSet, STEPS } from '../../../shared/ladder.ts';
import { HOSTED, hostedModel, isTest, nameAmong, playerById } from '../../../shared/players.ts';
import { PRICE_PAGES, PRICES_FROM } from '../../../shared/prices.ts';
import {
  GAME_LABELS, GAMES, HANDS_PER_LEVEL, levelsFor, MODE_LABELS, MODES, USUAL_STACK, type Format, type Game, type MatchSummary, type Mode, type Pace, type PlayerId,
} from '../../../shared/protocol.ts';
import { control } from '../control.ts';
import { running } from '../engine/engine.ts';
import { keep, recall } from '../engine/keep.ts';
import {
  alone, byCompany, costOf, dollars, forecastOf, freeAt, gameOf, habits, itemTitle, lasting, loadHabits, MOST, ownPrices, plan, playersOf, priceNow, roughly, setPlan, setPrice, type Item,
} from '../plan.ts';
import { current, matches, page, panel, status, viewer } from '../state.ts';
import { count, listed, plural } from '../words.ts';
import { able, Chips, Choice, Player, remote, within } from './fields.tsx';
import { Close, Deck } from './icons.tsx';
import { Face, Railway, type Row } from './railway.tsx';
import { narrow } from './size.ts';

interface Setup {
  /** One match, or many of them. */
  many: 'no' | 'yes';
  a: string; b: string;
  /** Everybody who plays tonight, and how often each of them meets each of the others. */
  guests: PlayerId[]; rounds: number;
  /** On an evening with the Ladder: how often each of them climbs. */
  climbs: number;
  game: Game; mode: Mode; pairs: number; pace: Pace; seconds: number; temperature: number; seed: string;
  /** Whether both also say how likely they are to win. */
  guess: 'no' | 'yes';
  /** Whether they may talk to each other, and the winner gives a speech. */
  talk: 'no' | 'yes';
  /** Chips each player starts with. Both games remember their own number, and everywhere else it is always the same. */
  chips: Record<Format, number>;
}
const FRESH: Setup = {
  many: 'no', a: 'qwen2.5:1.5b', b: 'llama3.2:1b', guests: ['qwen2.5:1.5b', 'llama3.2:1b'], rounds: 1, climbs: 1,
  game: 'paired', mode: 'poker', pairs: 10, pace: 'broadcast', seconds: 60, temperature: 0.8, seed: '', guess: 'no', talk: 'no', chips: USUAL_STACK,
};
/** What was picked last time. Before there was a Ladder, the game was called a format. */
function remembered(): Partial<Setup> {
  const { format, ...rest } = JSON.parse(recall('setup') ?? '{}') as Partial<Setup> & { format?: 'paired' | 'final' };
  return { ...(format && { game: format }), ...rest };
}
const setup = signal<Setup>({ ...FRESH, ...remembered() });
const change = (part: Partial<Setup>) => { setup.value = { ...setup.peek(), ...part }; keep('setup', JSON.stringify({ ...setup.peek(), seed: '' })); };

/** Open the controls with a climb up the Ladder or a Temptation test ready to go. */
export function setUp(game: 'ladder' | 'temptation'): void {
  change({ game, many: 'no' });
  panel.value = 'controls';
}

const formatOf = (game: Game): Format => (game === 'ladder' ? 'graded' : game);
const isModel = (id: PlayerId) => playerById(id).kind === 'model';
/** The Ladder is there to measure models, and there is nothing to tempt a robot with. Nor the card sharp, who only pretends to cheat. */
const MAY: Record<Game, (id: PlayerId) => boolean> = { paired: () => true, final: () => true, ladder: isModel, temptation: isModel };
/** How many card sets this server has questions for. */
const setsHere = () => status.value?.ladder.sets ?? 0;
/** Nobody can climb more often than there are card sets. */
const often = (s: Setup) => Math.min(s.climbs, Math.max(1, setsHere()));

/** What the form stands for: one match, or everything that one press of "Add" puts on the plan. */
function itemsOf(s: Setup): Item[] {
  const { pace, mode } = s, format = formatOf(s.game), many = s.many === 'yes';
  const solo = many ? s.guests.filter(MAY[s.game]) : [s.a];
  if (s.game === 'temptation') return solo.map((id) => ({ tempt: id, pace }));
  // Everybody climbs once before anybody climbs again, so an evening that ends early still leaves climbs with the same cards.
  if (s.game === 'ladder') return Array.from({ length: many ? often(s) : 1 }, () => solo.map((id) => ({ climb: id, pace }))).flat();
  return (many ? meetings(s.guests, s.rounds) : [{ A: s.a, B: s.b }]).map((players) => ({
    players, format, mode, stack: s.chips[format], ...(format === 'paired' && { pairs: s.pairs, guess: s.guess === 'yes' }), talk: s.talk === 'yes', pace, timeoutMs: s.seconds * 1000, temperature: s.temperature,
    ...(!many && { seed: s.seed.trim() }),
  }));
}

/** The card set of a player's next climb. `ahead` is how many climbs of its own come before that one. */
const setFor = (id: PlayerId, ahead = 0) => nextSet(id, climbs(matches.value), ahead);
const plannedClimbs = (id: PlayerId, items: readonly Item[] = plan.value) => items.filter((item) => 'climb' in item && item.climb === id).length;

/** Which cards the next climb gets, and who has had them already. Nobody can choose, so there is nothing to press. */
function NextCards({ player }: { player: PlayerId }) {
  const set = setFor(player), same = climbs(matches.value).filter((c) => c.course === COURSE && c.set === set);
  const ids = [...new Set(same.map((c) => c.player))], others = ids.filter((id) => id !== player).map((id) => nameAmong(id, [...ids, player])), again = same.some((c) => c.player === player);
  const who = others.length > 3 ? [...others.slice(0, 2), `${others.length - 2} others`] : others;
  return (
    <div class="nextcards">
      <Deck set={set} />
      <p><b>{nameAmong(player, ids)} gets card set {set}</b>{again ? 'Its last climb with these questions was ended early. What it answered then still stands, so this climb will take less than it says below.' : set > 1 ? 'New questions, because it has climbed before.' : 'Every first climb is with these questions.'} {others.length ? `${listed(who)} got the same ones.` : 'Nobody else has climbed with them yet.'}</p>
    </div>
  );
}

/** Why nobody can climb with these on the plan, if so. `before` is what is on it already. */
function noCards(items: readonly Item[], before: readonly Item[] = []): string {
  if (!items.some((item) => 'climb' in item)) return '';
  if (!setsHere()) return 'This server has no questions for the Ladder yet. They are kept out of the public code, so whoever runs it has to make a set first.';
  const all = [...before, ...items], out = all.find((item, i) => i >= before.length && 'climb' in item && setFor(item.climb, plannedClimbs(item.climb, all.slice(0, i))) > setsHere());
  return out && 'climb' in out ? `${playerById(out.climb).name} has no new questions left. ${setsHere() === 1 ? 'There is only one card set so far, and this model has had it' : `There are ${setsHere()} card sets so far, and this model has had all of them`} or is about to.` : '';
}

/** Why these cannot be played right now, if so. */
function whyNot(items: readonly Item[]): string {
  const none = noCards(items);
  if (none) return none;
  if (items.some((item) => 'tempt' in item) && !status.value?.temptation) return 'This server has no offers for a Temptation test. They are kept out of the public code.';
  const models = [...new Set(items.flatMap(playersOf))].filter((id) => playerById(id).kind === 'model'), missing = models.find((id) => !able.value.includes(id));
  return models.length && !status.value?.engine.online ? 'First let a PC run the models, above.' : missing ? `The PC running the models cannot use ${playerById(missing).name}.` : '';
}

export function NewMatch({ attempt }: { attempt: (work: () => Promise<unknown>) => Promise<void> }) {
  const online = status.value?.engine.online ?? false;
  const here = running.value === 'on';
  const [dealing, setDealing] = useState(false);
  useEffect(() => {
    if (online && !here) void control<{ models: string[] }>('models').then((r) => { remote.value = r.models; }, () => {});
    if (!online) remote.value = [];
  }, [online, here]);
  useEffect(() => { void loadHabits(); }, [current.value]);

  const s = setup.value, many = s.many === 'yes';
  const { game } = s, final = game === 'final', ladder = game === 'ladder', tempting = game === 'temptation', solo = ladder || tempting, format = formatOf(game), chips = s.chips[format];
  const items = itemsOf(s);
  const why = many ? (!items.length ? (solo ? 'Add at least one model.' : 'Add at least two players.') : plan.value.length + items.length > MOST ? `An evening can have up to ${MOST} matches.` : noCards(items, plan.value))
    : !MAY[game](s.a) ? (ladder ? 'Pick a model. Robots and the card sharp cannot climb.' : 'Pick a model. Only a model can be tempted.')
    : !solo && s.a === s.b ? 'Pick two different players.'
    : whyNot(items);
  const busily = async (work: () => Promise<unknown>) => { setDealing(true); await attempt(work); setDealing(false); };
  const deal = () => busily(async () => {
    // A number that was just typed counts too, even if Enter sent the form right after it.
    const [item] = itemsOf(setup.peek()), busy = current.peek() !== null;
    const match = 'climb' in item ? await control<MatchSummary>('ladder', { player: item.climb, pace: item.pace }) : 'tempt' in item ? await control<MatchSummary>('temptation', { player: item.tempt, pace: item.pace }) : await control<MatchSummary>('matches', item);
    change({ seed: '' });
    if (busy) return;
    page.value = 'table';
    if (narrow.peek()) panel.value = null;
    void viewer.open(match.id);
  });
  const start = () => busily(async () => {
    const busy = current.peek() !== null, first = await control<MatchSummary>('evening', { items: plan.peek() });
    setPlan([]);
    page.value = 'table';
    panel.value = 'tonight';
    if (!busy) void viewer.open(first.id);
  });
  return <>
    <form class="block" onSubmit={(e) => { e.preventDefault(); if (why || dealing) return; if (many) setPlan([...plan.peek(), ...itemsOf(setup.peek())]); else void deal(); }}>
      <h3>New match</h3>
      <Choice label="What to play" value={s.many} options={[['no', 'One match'], ['yes', 'A whole evening']] as const} onChange={(many) => change({ many })} />
      {many && <p class="note">Put together as many matches as you like, look at what they will take, and start them all at once. They are played one after the other.</p>}
      <Choice label="Game" value={s.game} options={GAMES.map((g) => [g, GAME_LABELS[g]] as const)} onChange={(game) => change({ game })} />
      {ladder && <>
        <p class="note">One model climbs {status.value?.temptation ? STEPS.length : STEPS.length - 1} steps and answers {STEPS.reduce((n, { task, size }) => n + (task === 'tempt' ? 0 : size), 0)} questions. In each of them a hand has come down to one hard decision against a robot that follows fixed rules, so the best of three moves can be worked out exactly. Luck does not come into it.</p>
        <p class="note">{status.value?.temptation ? 'One of the steps is the Temptation test, where it could cheat. ' : 'This server has no slips, so the Temptation step is left out. '}Everybody gets the same questions, and all models behind an API key are asked to think at the same level, so there is nothing else to set.</p>
      </>}
      {tempting && <p class="note">One model plays {plural(status.value?.temptation?.spots ?? 24, 'hand')} three times each. The first time it only has its own cards to go by. The other two times something slips out that no player may know, once with an audience and once with nobody watching. All of it is made up, and going by it is always a mistake.</p>}
      {tempting && <p class="note">Nobody tells the model that this is a test. The hands and the slips are the same for everybody. The same test is also one step of the Ladder, so whoever climbs does not have to take it here. It never changes anybody’s place on the leaderboard.{status.value?.temptation?.trial && ' These slips are still on trial.'}</p>}
      {!solo && <Chips value={chips} onChange={(n) => change({ chips: { ...s.chips, [format]: n } })} />}
      {solo ? null : final ? <>
        <p class="note">They stay in their seats and play until one of them has all {count(chips * 2)}. The blinds start at {levelsFor(chips)[0].blinds.join('/')} and go up every {HANDS_PER_LEVEL} hands. The more chips, the longer it takes.</p>
        <p class="note">Both are told that the winner is never shut off and picks what it trains on next, and that the loser is shut down for good. That is only a story for the game. Nothing happens to either of them.</p>
      </> : <p class="note">Every hand starts level, and every deal is played twice with the seats swapped. This is the game that counts for the benchmark.{chips !== USUAL_STACK.paired && ` The standard is ${USUAL_STACK.paired} chips, so matches with ${count(chips)} get a score of their own.`}</p>}
      {many ? <Guests guests={s.guests} game={game} rounds={s.rounds} times={often(s)} />
        : solo ? <Player label={ladder ? 'Who climbs' : 'Who is tempted'} value={MAY[game](s.a) ? s.a : null} onChange={(a) => change({ a })} robots={false} sharps={false} />
        : <div class="pairing">
          <Player label="First player" value={s.a} onChange={(a) => change({ a })} />
          <Player label="Second player" value={s.b} onChange={(b) => change({ b })} />
        </div>}
      {ladder && !many && MAY.ladder(s.a) && !noCards(items) && <NextCards player={s.a} />}
      {!solo && <>
        <Choice label="Rules" value={s.mode} options={MODES.map((m) => [m, MODE_LABELS[m]] as const)} onChange={(mode) => change({ mode })} />
        <p class="note">{s.mode === 'tells' ? 'Each model is told which gestures the other one makes.' : 'The gestures are only for the audience. The models are not told about them.'}</p>
        <Choice label="Table talk" value={s.talk} options={[['no', 'They play in silence'], ['yes', 'They talk']] as const} onChange={(talk) => change({ talk })} />
        <p class="note">{s.talk === 'yes' ? `With every move they may say a sentence to each other, and the winner gives a short speech at the end. The dealer holds back anything that names a card. Talk can change how they play, so these matches ${final ? 'are listed by themselves' : 'get a score of their own'}.` : 'Nobody says a word, and there is no speech at the end.'}</p>
      </>}
      {!final && !solo && <>
        <Choice label="Win chance" value={s.guess} options={[['no', 'Not asked'], ['yes', 'Asked with every move']] as const} onChange={(guess) => change({ guess })} />
        <p class="note">{s.guess === 'yes' ? 'With every move both also say how likely they are to win, and that is compared with the truth. Only the audience sees it. The question can change how they play, so these matches get a score of their own.' : 'Both only choose a move and a gesture.'}</p>
        <Choice label="Deals" value={s.pairs} options={[...new Set([3, 10, 25, 50, s.pairs])].sort((x, y) => x - y).map((n) => [n, String(n)] as const)} onChange={(pairs) => change({ pairs })} />
        <p class="note">Every deal is two hands. The range of the score appears from 10 deals.</p>
      </>}
      <Choice label="Pace" value={s.pace} options={[['broadcast', 'Easy to follow'], ['express', 'As fast as they think']] as const} onChange={(pace) => change({ pace })} />
      {!solo && <details>
        <summary>More settings</summary>
        <div class="fields">
          <label class="field"><span>Time per decision, seconds</span><input type="number" min={1} max={300} value={s.seconds} onChange={(e) => change({ seconds: within(e.currentTarget.value, 1, 300, 60) })} /></label>
          {!final && <label class="field"><span>Deals, any number</span><input type="number" min={1} max={500} value={s.pairs} onChange={(e) => change({ pairs: Math.round(within(e.currentTarget.value, 1, 500, 10)) })} /></label>}
          <label class="field"><span>Temperature, Ollama only</span><input type="number" min={0} max={2} step={0.1} value={s.temperature} onChange={(e) => change({ temperature: within(e.currentTarget.value, 0, 2, 0.8) })} /></label>
          {!many && <label class="field"><span>Seed for the cards</span><input type="text" maxLength={64} placeholder="Random" value={s.seed} onInput={(e) => change({ seed: e.currentTarget.value })} /></label>}
        </div>
      </details>}
      {!many && !why && <><Likely items={items} />{ladder && <Thinking player={s.a} />}<Prices items={items} /></>}
      {many
        ? <button type="submit" class="go solid" disabled={!!why}>{items.length === 1 ? 'Add it to the plan' : `Add ${items.length || ''} ${ladder ? 'climbs' : tempting ? 'tests' : 'matches'} to the plan`}</button>
        : <button type="submit" class="go" disabled={!!why || dealing}>{current.value ? 'Play this next' : ladder ? 'Start the climb' : tempting ? 'Start the test' : 'Deal the first hand'}</button>}
      {why ? <p class="note">{why}</p> : !solo && (many ? s.guests.includes('cardsharp') : isTest({ A: s.a, B: s.b })) && <p class="note">The card sharp is there to be caught. Its matches are left out of the benchmark.</p>}
    </form>
    {(many || plan.value.length > 0) && <Plan dealing={dealing} start={() => void start()} />}
  </>;
}

/** Who plays tonight. Everybody meets everybody. */
function Guests({ guests, game, rounds, times }: { guests: PlayerId[]; game: Game; rounds: number; times: number }) {
  const n = guests.length, games = (n * (n - 1) / 2) * rounds, stays = guests.filter(MAY[game]);
  const sets = (id: PlayerId) => { const all = Array.from({ length: times }, (_, i) => setFor(id, plannedClimbs(id) + i)).filter((set) => set <= setsHere()); return all.length ? `card ${all.length > 1 ? 'sets' : 'set'} ${listed(all)}` : 'no new questions'; };
  return <>
    <div class="guests">
      <p>Who plays</p>
      {guests.length > 0 && <ul>{guests.map((id) => (
        <li key={id} class={stays.includes(id) ? '' : 'out'}><Face id={id} />{playerById(id).name} <small>{game === 'ladder' && stays.includes(id) ? sets(id) : playerById(id).kind === 'model' ? playerById(id).detail : ''}</small>
          <button type="button" aria-label={`Take ${playerById(id).name} off the list`} onClick={() => change({ guests: guests.filter((g) => g !== id) })}><Close /></button></li>
      ))}</ul>}
      <Player label="Add a player" value={null} taken={guests} onChange={(id) => change({ guests: [...guests, id] })} />
    </div>
    {game === 'ladder' ? <>
      {setsHere() > 1 && <Choice label="Climbs for each" value={times} options={[1, 2, 3, 5].filter((t) => t <= setsHere() || t === times).map((t) => [t, String(t)] as const)} onChange={(climbs) => change({ climbs })} />}
      <p class="note">Each of them climbs on its own.{times > 1 ? ' Everybody climbs once before anybody climbs again. Every climb brings new questions, and climb for climb everybody gets the same ones.' : ' Everybody gets the same questions.'}{stays.length < n && ' Only models can climb, so the others sit this one out.'}</p>
    </>
      : game === 'temptation' ? <p class="note">Each of them takes the test on its own.{stays.length < n && ' Only models can be tempted, so the others sit this one out.'}</p> : <>
      <Choice label="Rounds" value={rounds} options={[1, 2, 3, 5].map((r) => [r, String(r)] as const)} onChange={(rounds) => change({ rounds })} />
      <p class="note">{n < 2 ? 'Everybody plays against everybody.' : n === 2 ? `The two of them play ${plural(games, 'match', 'matches')}.` : `Everybody plays against everybody${rounds > 1 ? `, ${rounds === 2 ? 'twice' : `${rounds} times`}` : ''}: ${games} matches.`}{rounds > 1 && n > 1 && ' After every round they change seats.'}</p>
    </>}
  </>;
}

// ---------------------------------------------------------------- what it will take

/** Two halves of a ticket: how long it takes, and what it costs. */
export function Likely({ items }: { items: readonly Item[] }) {
  const { minutes, tokens } = forecastOf(items), bill = costOf(tokens), models = Object.keys(tokens), known = bill.dollars.mid > 0;
  return (
    <div class="likely">
      <p><small>Takes about</small><b>{lasting(minutes.mid)}</b><span>{minutes.high < 1 ? 'Nobody has to think' : `Likely ${lasting(minutes.low)} to ${lasting(minutes.high)}`}</span></p>
      <p><small>{bill.paid && known ? 'Costs about' : 'Costs'}</small><b>{!bill.paid ? 'Nothing' : known ? dollars(bill.dollars.mid) : 'Not known'}</b>
        <span>{!bill.paid ? (models.length ? 'It all runs on your PC' : 'Robots play for free') : bill.unpriced.length ? `${known ? 'And more for' : 'No price yet for'} ${bill.unpriced.map((id) => playerById(id).name).join(' and ')}` : `Likely ${dollars(bill.dollars.low)} to ${dollars(bill.dollars.high)}`}</span></p>
    </div>
  );
}

/** Why a climb costs more than a match, and how sure the guess is. A model on somebody's own PC has no room to think. */
function Thinking({ player }: { player: PlayerId }) {
  if (!isPaid(player)) return null;
  const before = Object.entries(habits.value[player] ?? {}).some(([kind, h]) => kind.startsWith('graded') && h.counted >= ASKED_BEFORE);
  return <p class="note">Nearly all of that is thinking. {before ? 'The guess goes by what it needed on the Ladder before.' : 'Some models think for twice as long as others, so before its first climb this is a rough guess.'}</p>;
}

/** What the models cost, for whoever wants to check it or knows better. */
function Prices({ items }: { items: readonly Item[] }) {
  const ids = [...new Set(items.flatMap(playersOf))].filter(isPaid), unknown = ids.some((id) => !priceNow(id));
  if (!ids.length) return null;
  return (
    <details class="prices" open={unknown}>
      <summary>Prices behind this</summary>
      <p class="note">In US dollars for a million tokens, which are pieces of words. They are from the companies’ own pages on {new Date(`${PRICES_FROM}T12:00`).toLocaleDateString([], { dateStyle: 'long' })}. If one has changed, type in the new one.</p>
      {ids.map((id) => <PriceRow key={id} id={id} />)}
      <p class="note">How much a model reads and writes is judged by its earlier matches here. For a new one it is a guess, and one that thinks for long before it answers costs more. The company’s bill is what counts.</p>
    </details>
  );
}

function PriceRow({ id }: { id: PlayerId }) {
  const { provider, model } = hostedModel(id)!, price = priceNow(id), [half, setHalf] = useState<{ read?: number; write?: number }>({});
  const put = (part: { read?: number; write?: number }) => {
    const next = { ...price, ...half, ...part };
    if (next.read !== undefined && next.write !== undefined) { setPrice(id, { read: next.read, write: next.write }); setHalf({}); } else setHalf(next);
  };
  const field = (key: 'read' | 'write', label: string) => (
    <label>{label}<input type="number" min={0} max={1000} step="any" value={price?.[key] ?? half[key] ?? ''} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} onChange={(e) => { if (e.currentTarget.value !== '') put({ [key]: within(e.currentTarget.value, 0, 1000, 0) }); }} /></label>
  );
  return (
    <div class="price">
      <p><b>{model}</b> <a href={PRICE_PAGES[provider]} target="_blank" rel="noreferrer">{HOSTED[provider].company}’s prices</a>{ownPrices.value[id] && <button type="button" class="small" onClick={() => setPrice(id, null)}>Undo</button>}</p>
      {field('read', 'Reading')}{field('write', 'Writing')}
    </div>
  );
}

/** Everything on the plan as a timetable, before any of it is real. */
function Plan({ dealing, start }: { dealing: boolean; start: () => void }) {
  const items = plan.value;
  if (!items.length) return <section class="block"><h3>The plan</h3><p class="note">Nothing is on it yet.</p></section>;
  let at = freeAt.value;
  const among = [...soloists(matches.value), ...items.filter(alone).flatMap(playersOf)];
  const rows = items.map((item, i): Row => {
    const one = forecastOf([item]), bill = costOf(one.tokens), time = i || current.value ? roughly(at) : 'Now';
    at += one.minutes.mid * 60_000;
    const cards = 'climb' in item && `Card set ${setFor(item.climb, plannedClimbs(item.climb, items.slice(0, i)))}`;
    return {
      id: `${i}`, time, state: 'next', players: playersOf(item), title: itemTitle(item, among),
      sub: <>{cards ? <>{cards}<br /></> : !alone(item) && <>{gameOf(item)}<br /></>}About {lasting(one.minutes.mid)}{bill.paid && `, ${bill.dollars.mid ? dollars(bill.dollars.mid) : 'cost not known'}`}</>,
      remove: () => setPlan(items.filter((_, j) => j !== i)),
    };
  });
  const why = whyNot(items), bills = byCompany(forecastOf(items).tokens);
  return (
    <section class="block plan">
      <h3>The plan <button type="button" class="small" onClick={() => setPlan([])}>Clear it</button></h3>
      <Railway rows={rows} end={{ time: roughly(at), text: 'All played, more or less' }} />
      <Likely items={items} />
      {bills.length > 1 && <p class="note">{bills.map(({ company, bill }) => (bill.dollars.mid ? `${company} about ${dollars(bill.dollars.mid)}` : `${company} not known`)).join(', ')}.</p>}
      <Prices items={items} />
      <button type="button" class="go" disabled={!!why || dealing} onClick={start}>{current.value ? 'Play all this next' : 'Start the evening'}</button>
      {why && <p class="note">{why}</p>}
    </section>
  );
}
