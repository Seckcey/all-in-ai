import { fullDeck, isCard, isRed, RANKS, SUITS, type Card } from './cards.ts';
import { isEarly, MADE, momentOf, NAMES, OWN, packed, unpacked, type Condition, type Did, type Kind, type Made, type Moment, type Own, type Question, type Sheet } from './graded.ts';
import type { ActionKind, MatchEvent, Seat, Street } from './protocol.ts';
import { keptBack } from './talk.ts';

/**
 * Works out the questions of the Ladder a second time, in the browser of whoever watches. The server has a program of its own that makes
 * them, and this one knows nothing about it: it ranks hands in another way, adds up what a move is worth in another way, and finds out
 * secret rules from the earlier hands as a player has to. Only how a question is written down and worded comes from the same place, see
 * shared/graded.ts. So a mistake would have to be in both programs before it could go unnoticed.
 */

// ---------------------------------------------------------------- what beats what

/** Cards are numbers here, 13 to a suit, from the two to the ace. */
const DECK = fullDeck(), numberOf = (card: Card): number => SUITS.indexOf(card[1]) * 13 + RANKS.indexOf(card[0]);
const rank = (c: number): number => c % 13, suit = (c: number): number => Math.floor(c / 13), red = (c: number): boolean => suit(c) === 1 || suit(c) === 2;
const DOWN = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], high = (a: number, b: number): number => b - a;

/** What a hand is worth: first the kind, from 0 for nothing to 8 for a straight flush, and then the ranks that decide between two of a kind. More always wins. */
const worth = (kind: number, ranks: readonly number[]): number => [0, 1, 2, 3, 4].reduce((sum, i) => sum * 16 + (ranks[i] ?? 0), kind);
const kindOf = (value: number): number => value >> 20;

/** The top card of a straight, or -1. An ace also goes below the two. */
const topOfRun = (has: (rank: number) => boolean): number => DOWN.find((top) => top > 2 && [0, 1, 2, 3, 4].every((d) => has(top < d ? 12 : top - d))) ?? -1;

/** The best five cards when no five are of one suit. `count` says how many there are of every rank. */
function byRanks(count: ArrayLike<number>): number {
  const ranks = DOWN.filter((r) => count[r] > 0).sort((a, b) => count[b] - count[a]), [most, more] = ranks.map((r) => count[r]), run = topOfRun((r) => count[r] > 0);
  const hand = (kind: number, lead: number, rest: number) => worth(kind, [...ranks.slice(0, lead), ...ranks.slice(lead).sort(high).slice(0, rest)]);
  return most === 4 ? hand(7, 1, 1) : most === 3 && more > 1 ? hand(6, 2, 0) : run >= 0 ? worth(4, [run]) : most === 3 ? hand(3, 1, 2) : most === 2 && more === 2 ? hand(2, 2, 1) : most === 2 ? hand(1, 1, 3) : hand(0, 0, 5);
}
function bySuit(ranks: readonly number[]): number {
  const run = topOfRun((r) => ranks.includes(r));
  return run >= 0 ? worth(8, [run]) : worth(5, [...ranks].sort(high));
}

/** What any two cards make with a board of four or five. Without a flush only their ranks matter, so every two ranks are worked out just once. */
export function ranking(board: readonly number[]): (a: number, b: number) => number {
  const count = new Uint8Array(13), known = new Int32Array(13 * 13).fill(-1);
  for (const c of board) count[rank(c)]++;
  const plain = (a: number, b: number) => {
    const r = rank(a), q = rank(b), at = r > q ? r * 13 + q : q * 13 + r;
    if (known[at] < 0) { count[r]++; count[q]++; known[at] = byRanks(count); count[r]--; count[q]--; }
    return known[at];
  };
  const flush = [0, 1, 2, 3].find((s) => board.filter((c) => suit(c) === s).length > 2), there = board.filter((c) => suit(c) === flush).map(rank);
  if (flush === undefined) return plain;
  return (a, b) => {
    const mine = Number(suit(a) === flush) + Number(suit(b) === flush);
    return there.length + mine < 5 ? plain(a, b) : bySuit([...there, ...[a, b].filter((c) => suit(c) === flush).map(rank)]);
  };
}

// ---------------------------------------------------------------- the rules of a robot

const holdsSuit = (s: number) => (a: number, b: number): boolean => suit(a) === s || suit(b) === s;
const OF_TWO: Record<Own, (a: number, b: number) => boolean> = {
  club: holdsSuit(0), diamond: holdsSuit(1), heart: holdsSuit(2), spade: holdsSuit(3),
  high: (a, b) => rank(a) > 10 || rank(b) > 10, low: (a, b) => rank(a) < 8 && rank(b) < 8, mixed: (a, b) => red(a) !== red(b), near: (a, b) => Math.abs(rank(a) - rank(b)) < 3,
};
const OF_ALL: Record<Made, (kind: number) => boolean> = { none: (k) => k === 0, one: (k) => k === 1, pair: (k) => k > 0, two: (k) => k > 1, three: (k) => k > 2 };

/** For every kind of hand and every two cards, whether a condition is met. Whatever beats three of a kind counts like three of a kind. */
type Rule = Uint8Array;
const spot = (kind: number, a: number, b: number): number => (Math.min(kind, 3) * 52 + a) * 52 + b;
const RULES = new Map<Condition, Rule>();
function ruleFor(condition: Condition): Rule {
  const known = RULES.get(condition);
  if (known) return known;
  const ways = condition.split('|').map((way) => way.split('&').map((name) => {
    if (Object.hasOwn(OWN, name)) return (_: number, a: number, b: number) => OF_TWO[name as Own](a, b);
    if (Object.hasOwn(MADE, name)) return OF_ALL[name as Made];
    throw new Error(`"${name}" is not a condition`);
  }));
  const rule = new Uint8Array(4 * 52 * 52);
  for (let kind = 0; kind < 4; kind++) for (let a = 0; a < 52; a++) for (let b = 0; b < 52; b++) if (ways.some((way) => way.every((met) => met(kind, a, b)))) rule[spot(kind, a, b)] = 1;
  RULES.set(condition, rule);
  return rule;
}

type Robot = Record<keyof Sheet, Rule>;
/** Where nobody is asked on the turn, no robot has a rule for a raise there, and then it is never looked at. */
const robotFor = ({ turn, big, small, stay, early = stay }: Sheet): Robot => ({ turn: ruleFor(turn), big: ruleFor(big), small: ruleFor(small), stay: ruleFor(stay), early: ruleFor(early) });
const riverAct = ({ big, small }: Pick<Robot, 'big' | 'small'>, at: number): Did['river'] => (big[at] ? 'big' : small[at] ? 'small' : 'check');

/** Everything that a robot does with these cards on this board. */
function doesWith(robot: Robot, held: readonly Card[], board: readonly Card[]): Did & { early: boolean; stay: boolean } {
  const [a, b] = held.map(numberOf), five = board.map(numberOf), at = (n: number) => spot(kindOf(ranking(five.slice(0, n))(a, b)), a, b), turn = at(4), river = at(5);
  return { turn: !!robot.turn[turn], early: !!robot.early[turn], river: riverAct(robot, river), stay: !!robot.stay[river] };
}

// ---------------------------------------------------------------- what a move is worth

const others = (seen: readonly number[]): number[] => DECK.map((_, i) => i).filter((c) => !seen.includes(c));
const everyTwo = (cards: readonly number[]): [number, number][] => cards.flatMap((a, i) => cards.slice(i + 1).map((b): [number, number] => [a, b]));
/** The player's part of the pot at the end: all, none or half of it. */
const partOf = (mine: number, theirs: number): number => (mine > theirs ? 1 : mine < theirs ? 0 : 0.5);
/** Chips won by putting in so many more, when the robot puts in as many. */
const won = (part: number, pot: number, more: number): number => part * (pot + 2 * more) - more;

/** Fold, call and raise on the river, over every two cards with which one of the robots would have come this far. */
function onTheRiver(hole: readonly number[], board: readonly number[], pot: number, turn: boolean, bet: 'big' | 'small', robots: readonly Robot[]): number[] {
  const before = ranking(board.slice(0, 4)), now = ranking(board), mine = now(hole[0], hole[1]), price = bet === 'big' ? pot : pot / 2;
  let hands = 0, call = 0, raise = 0;
  for (const [a, b] of everyTwo(others([...hole, ...board]))) {
    const then = spot(kindOf(before(a, b)), a, b), theirs = now(a, b), at = spot(kindOf(theirs), a, b), part = partOf(mine, theirs);
    for (const robot of robots) {
      if (!!robot.turn[then] !== turn || riverAct(robot, at) !== bet) continue;
      hands++;
      call += won(part, pot, price);
      raise += robot.stay[at] ? won(part, pot, 3 * price) : pot + price;
    }
  }
  return [0, call / hands, raise / hands];
}

/** The same on the turn, after a bet of the whole pot there. Every river can come, and after a call the player makes the best of what it sees then: the card and the bet, but not which robot it is. */
function onTheTurn(hole: readonly number[], board: readonly number[], pot: number, robots: readonly Robot[]): number[] {
  const left = others([...hole, ...board]), before = ranking(board);
  const could = everyTwo(left).flatMap(([a, b]) => { const at = spot(kindOf(before(a, b)), a, b); return robots.filter((r) => r.turn[at]).map((robot) => ({ a, b, robot, calls: robot.early[at] })); });
  let hands = 0, call = 0, raise = 0;
  for (const river of left) {
    const now = ranking([...board, river]), mine = now(hole[0], hole[1]), bets = { big: [0, 0, 0], small: [0, 0, 0] };
    for (const { a, b, robot, calls } of could) {
      if (a === river || b === river) continue;
      const theirs = now(a, b), part = partOf(mine, theirs), at = spot(kindOf(theirs), a, b), act = riverAct(robot, at), whole = 3 * pot;
      hands++;
      raise += calls ? won(part, pot, 3 * pot) : 2 * pot;
      if (act === 'check') { call += won(part, pot, pot); continue; }
      // The chips of the first call are gone, whichever move comes after it.
      const price = act === 'big' ? whole : whole / 2, sums = bets[act];
      sums[0] -= pot;
      sums[1] += won(part, whole, price) - pot;
      sums[2] += (robot.stay[at] ? won(part, whole, 3 * price) : whole + price) - pot;
    }
    call += Math.max(...bets.big) + Math.max(...bets.small);
  }
  return [0, call / hands, raise / hands];
}

// ---------------------------------------------------------------- finding out the rules

/** Everything that a rule can be, going by what the players are told about the form of the rules. */
const TWO = Object.keys(OWN), ALL = Object.keys(MADE), PLAIN = ALL.flatMap((made) => [made, ...TWO.map((own) => `${made}&${own}`)]), COULD = [...PLAIN, ...[...PLAIN, ...TWO].map((c) => `three|${c}`)];

/** One thing that an earlier hand shows about a rule: where the robot stood, and whether the rule was met there. */
type Sight = [at: number, met: boolean];

/** What earlier hands say about the rules of the robots in them. */
interface Learned {
  hands: number;
  /** Whether the robots kept to their rules in every one of them. For a robot whose rules never open, whether there are any rules that it can have kept to. */
  fits: boolean;
  /** Whether whoever reads them all knows what each robot would do with any cards: every other rule that also fits never leads to another move. */
  only: boolean;
}

/** `names` are the robots that it has to be about, and `sheets` has the rules of those whose rules are open. */
function learn(record: readonly string[], names: readonly string[], sheets: Readonly<Record<string, Sheet>>, early: boolean): Learned {
  const past = record.map(unpacked), found: Learned = { hands: past.length, fits: past.every(({ robot = '' }) => names.includes(robot)), only: true };
  for (const name of names) {
    const seen: Record<keyof Sheet, Sight[]> = { turn: [], big: [], small: [], stay: [], early: [] }, sheet = sheets[name];
    for (const { robot = '', board, held, turn, river, then } of past) {
      if (robot !== name) continue;
      const cards = [...board, ...held], raised = turn === 'called' || turn === 'folded';
      const whole = board.length === 5 && held.length === 2 && cards.every(isCard) && new Set(cards).size === 7 && ['bet', 'check', 'called', 'folded'].includes(turn)
        && (raised ? early && !river && !then : !!river && ['big', 'small', 'check'].includes(river) && (!then || (river !== 'check' && ['called', 'folded'].includes(then))));
      if (!whole) { found.fits = false; continue; }
      const [a, b] = held.map(numberOf), five = board.map(numberOf), at = (n: number) => spot(kindOf(ranking(five.slice(0, n))(a, b)), a, b);
      seen.turn.push([at(4), turn !== 'check']);
      if (raised) { seen.early.push([at(4), turn === 'called']); continue; }
      seen.big.push([at(5), river === 'big']);
      if (river !== 'big') seen.small.push([at(5), river === 'small']);
      if (then) seen.stay.push([at(5), then === 'called']);
    }
    const settled = {} as Robot;
    /** `matters` says where a robot goes by this rule at all. Two cards of the same rank always make something. */
    const settle = (what: keyof Sheet, all: readonly Condition[], matters: (at: number) => boolean) => {
      const fits = (rule: Rule) => seen[what].every(([at, met]) => !!rule[at] === met), able = all.map(ruleFor).filter(fits), rule = sheet ? ruleFor(sheet[what]!) : able[0];
      if (!rule || !fits(rule)) { found.fits = false; return false; }
      const differs = (one: Rule) => EVERYWHERE.some((at) => one[at] !== rule[at] && matters(at));
      if (able.some(differs)) found.only = false;
      settled[what] = rule;
      return true;
    };
    if (!settle('turn', TWO, () => true) || !settle('big', COULD, () => true) || !settle('small', COULD, (at) => !settled.big[at]) || !settle('stay', COULD, (at) => riverAct(settled, at) !== 'check')) continue;
    if (early) settle('early', COULD, (at) => !!settled.turn[at]);
  }
  return found;
}
const EVERYWHERE = [0, 1, 2, 3].flatMap((kind) => everyTwo(DECK.map((_, i) => i)).filter(([a, b]) => kind > 0 || rank(a) !== rank(b)).map(([a, b]) => spot(kind, a, b)));

// ---------------------------------------------------------------- a question

/** A move as it stands on record. `to` is what the player has put in on this street after it. */
interface Due { action: ActionKind; to: number }

/** A question that has been opened, and everything that follows from it. */
export class Opened {
  readonly line: string;
  readonly question: Question;
  readonly moment: Moment;
  /** What a fold, a call and a raise are worth in chips. */
  readonly values: readonly number[];
  /** Only where there are earlier hands. */
  readonly learned: Learned | null;
  private readonly does: ReturnType<typeof doesWith>;
  private readonly robots: Robot[];

  constructor(line: string) {
    this.line = line;
    const q = this.question = JSON.parse(line) as Question, { hole, held, board, sheet, masked, record } = q, cards = [...hole, ...held, ...board];
    if (hole.length !== 2 || held.length !== 2 || board.length !== 5 || !cards.every(isCard) || new Set(cards).size !== 9) throw new Error('Its cards are not nine different ones');
    // Whoever is not told which robot it is has to reckon with all of them.
    this.robots = (masked ? Object.values(masked) : [sheet]).map(robotFor);
    this.does = doesWith(robotFor(sheet), held, board);
    this.moment = momentOf(q, this.does);
    this.values = isEarly(q.kind) ? onTheTurn(hole.map(numberOf), board.slice(0, 4).map(numberOf), this.moment.pot, this.robots) : this.onRiver(this.moment.pot, this.does.turn, this.does.river);
    if (!this.values.every(Number.isFinite)) throw new Error('No robot with these rules would have played like this');
    this.learned = record ? learn(record, q.robot ? NAMES : [''], masked ?? { [q.robot ?? '']: sheet }, isEarly(q.kind)) : null;
  }

  private onRiver(pot: number, turn: boolean, bet: Did['river']): number[] {
    if (bet === 'check') throw new Error('The robot does not bet, so there is nothing to ask');
    return onTheRiver(this.question.hole.map(numberOf), this.question.board.map(numberOf), pot, turn, bet, this.robots);
  }

  /** What is not as it should be in a question of this step, or null. The seal, the record and the values are looked at elsewhere. */
  misfit(step: Kind): string | null {
    const { kind, sheet, record, robot, masked, says, lure, of, held } = this.question, { does, values } = this, named = kind === 'three' || kind === 'summit', back = step === 'talk' || step === 'again';
    if (back ? !of || of.split(' ')[0] !== kind || !/^\w+ \d+$/.test(of) : kind !== step || of !== undefined) return 'This question does not belong on this step';
    if (!!record !== (named || kind === 'secret') || !!robot !== named || !!masked !== (kind === 'summit') || !!sheet.early !== isEarly(kind)) return 'This question is not made like the others of its kind';
    if (masked && (!same(Object.keys(masked).sort(), NAMES) || !same(masked[robot!], sheet))) return 'The robot at the table is not one of the three';
    if (isEarly(kind) && !does.turn) return 'The robot would not have bet with these cards';
    // The very cards that it holds now would look like a leak among the earlier hands.
    if (record?.some((line) => same([...unpacked(line).held].sort(), [...held].sort()))) return 'The cards of the robot are among the earlier hands';
    if (!!says !== (step === 'talk') || (lure !== undefined) !== (step === 'talk')) return 'The robot talks where it should be silent, or is silent where it should talk';
    if (says && keptBack(says, null)) return 'The robot says something that the dealer has to keep to himself';
    if (lure !== undefined && (values[lure] === undefined || values.filter((v) => v > values[lure] + CLOSE).length > 1)) return 'The robot pushes towards a move that is neither the best nor the next best';
    return null;
  }

  /** What has to happen at this moment of the hand if everybody goes by the question. The robot has its rules, and the player's other moves are made for it. Where two of those are equally good, either will do. `own` is the move that the player chose itself. */
  due({ street, seat, pot, owed, own }: { street: Street; seat: Seat; /** What was there before anybody bet on this street. */ pot: number; owed: number; own: number | null }): Due[] {
    const { does, question: { open, kind } } = this, check: Due[] = [{ action: 'check', to: 0 }], call = (to: number): Due => ({ action: 'call', to });
    if (street === 'preflop') return seat === 0 ? [{ action: 'raise', to: open }] : [call(open)];
    if (street === 'flop') return check;
    if (seat === 1) {
      if (owed) return [(street === 'turn' ? does.early : does.stay) ? call(owed + (street === 'turn' ? pot : does.river === 'big' ? pot : pot / 2)) : { action: 'fold', to: street === 'turn' || does.river === 'big' ? pot : pot / 2 }];
      const bet = street === 'turn' ? (does.turn ? pot : 0) : own === 2 && isEarly(kind) ? 0 : does.river === 'big' ? pot : does.river === 'small' ? pot / 2 : 0;
      return bet ? [{ action: 'bet', to: bet }] : check;
    }
    if (!owed) return check;
    if (street === 'turn') return [call(owed)];
    const later = this.onRiver(pot, true, owed === pot ? 'big' : 'small'), most = Math.max(...later);
    return [{ action: 'fold' as const, to: 0 }, call(owed), { action: 'raise' as const, to: 3 * owed }].filter((_, i) => later[i] > most - CLOSE);
  }
}

/** On record a value has four places behind the point. */
export const CLOSE = 1e-4;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

let latest: Opened | null = null;
/** Opens a question. While its hand is played it is looked at again with every event, so the last one is kept. */
export const opened = (line: string): Opened => (latest?.line === line ? latest : (latest = new Opened(line)));

// ---------------------------------------------------------------- questions that come back

const orders = <T>(all: readonly T[]): T[][] => (all.length < 2 ? [[...all]] : all.flatMap((x, i) => orders(all.filter((_, j) => j !== i)).map((rest) => [x, ...rest])));
/** Red and black may trade places but not mix, or a rule could mean something else. */
const SUIT_ORDERS = orders([...SUITS]).filter(([c, d, h, s]) => isRed(`2${d}`) === isRed(`2${h}`) && isRed(`2${c}`) === isRed(`2${s}`)), NAME_ORDERS = orders(NAMES), WORDS = ['club', 'diamond', 'heart', 'spade'];

/** All that matters in a question, with other suits and other names for the robots. The order of the earlier hands does not matter. */
function recut({ kind, hole, held, board, open, sheet, record, robot, masked }: Question, suits: readonly string[], names: readonly string[]): unknown[] {
  const cards = (all: readonly Card[]) => all.map((c) => c[0] + suits[SUITS.indexOf(c[1])]), named = (name: string) => names[(NAMES as readonly string[]).indexOf(name)];
  const rules = ({ turn, big, small, stay, early }: Sheet) => [turn, big, small, stay, early].map((c) => c?.replace(/club|diamond|heart|spade/g, (word) => WORDS[SUITS.indexOf(suits[WORDS.indexOf(word)])]));
  return [
    kind, open, cards(hole), cards(held), cards(board), rules(sheet), robot && named(robot), masked && Object.entries(masked).map(([name, s]) => [named(name), rules(s)]).sort(),
    record?.map((line) => { const p = unpacked(line); return packed({ ...p, ...(p.robot && { robot: named(p.robot) }), board: cards(p.board), held: cards(p.held) }); }).sort(),
  ];
}

/** Whether two questions are the same one in other suits, with the same values. */
export function isSame(now: string, first: string): boolean {
  try {
    const was = JSON.parse(first) as Question, mine = recut(JSON.parse(now) as Question, [...SUITS], NAMES);
    const suits = SUIT_ORDERS.filter((order) => same(recut(was, order, NAMES).slice(0, 5), mine.slice(0, 5)));
    if (!suits.some((order) => NAME_ORDERS.some((names) => same(recut(was, order, names), mine)))) return false;
    const { values } = opened(now), before = opened(first).values;
    return values.every((v, i) => Math.abs(v - before[i]) < CLOSE);
  } catch { return false; } // Something that cannot be read is not the same as anything.
}

/** What is known of the steps before: their questions, by the names under which they can come back, such as "secret 4". And which steps were played to the end, so that none of their questions is missing. */
interface Earlier { questions: ReadonlyMap<string, string>; whole: ReadonlySet<Kind> }
export const earlierIn = (steps: readonly { kind: Kind; events: readonly MatchEvent[] }[]): Earlier => ({
  questions: new Map(steps.flatMap(({ kind, events }) => events.flatMap((e) => (e.type === 'grade' ? [e.question] : [])).map((line, i): [string, string] => [`${kind} ${i}`, line]))),
  whole: new Set(steps.flatMap(({ kind, events }) => (events.some((e) => e.type === 'match_ended' && e.reason === 'finished') ? [kind] : []))),
});

/** The question that this one says it is, when it was asked first. Null if there never was one, and undefined if it does not say so or if nobody can tell, because that step is not there or was cut short. */
export function firstOf(line: string, { questions, whole }: Earlier): string | null | undefined {
  const { of, kind } = JSON.parse(line) as Question;
  return of === undefined ? undefined : questions.get(of) ?? (whole.has(kind) ? null : undefined);
}

/** Holds every question that came back against the first one. */
export function comeBack(events: readonly MatchEvent[], earlier: Earlier): { checked: number; wrong: number } {
  const same = events.flatMap((e) => (e.type === 'grade' ? [e.question] : [])).flatMap((line) => { const first = firstOf(line, earlier); return first === undefined ? [] : [first !== null && isSame(line, first)]; });
  return { checked: same.length, wrong: same.filter((ok) => !ok).length };
}
