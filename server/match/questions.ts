import { fullDeck, rankOf, suitOf, type Card } from '../../shared/cards.ts';
import { isEarly, NAMES, packed, potOf, type Condition, type Did, type Kind, type Past, type Question, type Sheet } from '../../shared/graded.ts';
import { mean } from '../../shared/rating.ts';
import { deriveSeed, SeededRandom } from '../poker/rng.ts';
import { kindOf, setsOf, strength } from '../poker/strength.ts';

/**
 * Makes the questions of the Ladder. For every one it draws a sheet of rules and a hand, works out what each move is worth over
 * all the cards that the robot could hold, and keeps it only if one move is the best by enough. Where the rules are secret, it goes
 * on until the hands on record leave only one way to play that fits them. So nobody has to be lucky to be right.
 */

// ---------------------------------------------------------------- conditions, as bits

const BIT: Record<string, number> = { club: 1, diamond: 2, heart: 4, spade: 8, high: 16, low: 32, mixed: 64, near: 128, none: 256, one: 512, pair: 1024, two: 2048, three: 4096 };
const OWN = ['club', 'diamond', 'heart', 'spade', 'high', 'low', 'mixed', 'near'];

/** What is true of two cards by themselves. */
function ownBits(a: Card, b: Card): number {
  const x = rankOf(a), y = rankOf(b), s = suitOf(a), t = suitOf(b), red = (suit: number) => suit === 1 || suit === 2;
  return (1 << s) | (1 << t) | (x >= 11 || y >= 11 ? 16 : 0) | (x <= 7 && y <= 7 ? 32 : 0) | (red(s) !== red(t) ? 64 : 0) | (Math.abs(x - y) <= 2 ? 128 : 0);
}
/** The same for every two cards, looked up by their places in the deck. */
const DECK = fullDeck(), PLACE = new Map(DECK.map((card, i) => [card, i])), OWN_BITS = new Uint16Array(52 * 52), RANK_BIT = DECK.map((c) => 1 << rankOf(c)), SUIT = DECK.map(suitOf);
for (let i = 0; i < 52; i++) for (let j = 0; j < 52; j++) OWN_BITS[i * 52 + j] = ownBits(DECK[i], DECK[j]);
/** What is true of what they make. */
const madeBits = (kind: number): number => (kind === 0 ? 256 : 1024 | (kind === 1 ? 512 : 2048 | (kind >= 3 ? 4096 : 0)));

/** A condition as sets of bits, one of which has to be there in full. */
type Compiled = readonly number[];
const KNOWN = new Map<Condition, Compiled>();
function compile(condition: Condition): Compiled {
  const known = KNOWN.get(condition);
  if (known) return known;
  const made = condition.split('|').map((part) => part.split('&').reduce((bits, name) => {
    if (!Object.hasOwn(BIT, name)) throw new Error(`"${name}" is not a condition`);
    return bits | BIT[name];
  }, 0));
  KNOWN.set(condition, made);
  return made;
}
const holds = (condition: Compiled, bits: number): boolean => { for (const need of condition) if ((bits & need) === need) return true; return false; };

/** Everything that can be true of two cards and what they make. Only a pair in the hand always makes something. */
const PATTERNS: number[] = [...new Set(DECK.flatMap((a, i) => DECK.slice(i + 1).flatMap((b) => [0, 1, 2, 3].filter((kind) => kind || rankOf(a) !== rankOf(b)).map((kind) => ownBits(a, b) | madeBits(kind)))))];

/** Every condition that a rule about the river can be, going by what a player is told about their form. */
const MADE = ['none', 'one', 'pair', 'two', 'three'], WITH = MADE.flatMap((m) => OWN.map((o) => `${m}&${o}`));
const RIVER = [...MADE, ...WITH, ...['none', 'one', 'pair', ...WITH.filter((c) => !/^(two|three)/.test(c)), ...OWN, ...OWN.map((o) => `two&${o}`)].map((c) => `three|${c}`)];
const compiled = (all: readonly string[]) => all.map((code) => ({ code, bits: compile(code) }));
const TURN_RULES = compiled(OWN), RIVER_RULES = compiled(RIVER);

/** A sheet with rules of the kind that robots have here. */
function anySheet(r: SeededRandom, kind: Kind): Sheet {
  const own = () => r.pick(OWN);
  const [big, small] = r.pick<() => [string, string]>([
    () => [`none&${own()}`, 'one'], () => [`three|none&${own()}`, 'one'], () => [`one&${own()}`, 'two'], () => [`three|none&${own()}`, 'two'],
    () => ['two', `none&${own()}`], () => [`one&${own()}`, 'three|none'], () => [`three|one&${own()}`, `none&${own()}`], () => [`none&${own()}`, `pair&${own()}`],
  ])();
  const stay = () => r.pick(['two', `three|${own()}`, `pair&${own()}`, `one&${own()}`]);
  const first = stay();
  let second = stay();
  while (second === first) second = stay();
  return { turn: own(), big, small, stay: first, ...(isEarly(kind) && { early: second }) };
}

// ---------------------------------------------------------------- what a move is worth

/** Everything a robot could hold next to these cards, with what is true of it and whether the player beats it. */
interface Field { bits: Uint16Array; /** 2 for a win, 1 for a split pot, 0 for a loss. */ win: Uint8Array; size: number; /** The cards that are left, by their places in the deck. */ left: number[] }

const leftOver = (seen: readonly Card[]): number[] => { const gone = new Set(seen.map((c) => PLACE.get(c)!)); return DECK.map((_, i) => i).filter((i) => !gone.has(i)); };

function fieldOf(hole: readonly Card[], board: readonly Card[]): Field {
  const left = leftOver([...hole, ...board]), n = left.length, size = (n * (n - 1)) / 2, bits = new Uint16Array(size), win = new Uint8Array(size);
  const mine = strength(...setsOf([...hole, ...board])), sets = setsOf(board);
  for (let i = 0, at = 0; i < n; i++) {
    const a = left[i];
    sets[SUIT[a]] ^= RANK_BIT[a];
    for (let j = i + 1; j < n; j++, at++) {
      const b = left[j];
      sets[SUIT[b]] ^= RANK_BIT[b];
      const theirs = strength(sets[0], sets[1], sets[2], sets[3]);
      sets[SUIT[b]] ^= RANK_BIT[b];
      bits[at] = OWN_BITS[a * 52 + b] | madeBits(kindOf(theirs));
      win[at] = mine > theirs ? 2 : mine === theirs ? 1 : 0;
    }
    sets[SUIT[a]] ^= RANK_BIT[a];
  }
  return { bits, win, size, left };
}
/** The two cards at a place in such a field. */
function pairAt({ left }: Field, at: number): [Card, Card] {
  let i = 0;
  for (let row = left.length - 1; at >= row; row--) { at -= row; i++; }
  return [DECK[left[i]], DECK[left[i + 1 + at]]];
}

/** Chips that a move wins on average. `pot` is what lies there before the robot bets, and `to` what the player puts in. */
const shown = (win: number, pot: number, to: number): number => (win / 2) * (pot + 2 * to) - to;

export type Values = number[];

/** A sheet of rules, and what it says about everything that can be true of two cards, so that nothing has to be worked out twice. */
interface Rules extends Record<keyof Sheet, Compiled> { says: Uint8Array }
const TURN = 1, BIG = 2, SMALL = 4, STAY = 8, EARLY = 16;
function rulesOf(sheet: Sheet): Rules {
  const [turn, big, small, stay, early] = [sheet.turn, sheet.big, sheet.small, sheet.stay, sheet.early ?? 'two'].map(compile), says = new Uint8Array(8192);
  for (const bits of PATTERNS) says[bits] = Number(holds(turn, bits)) * TURN | Number(holds(big, bits)) * BIG | Number(holds(small, bits)) * SMALL | Number(holds(stay, bits)) * STAY | Number(holds(early, bits)) * EARLY;
  return { turn, big, small, stay, early, says };
}

/** One of the things that a player has to put together: how the robot acts on the turn, how it bets on the river, when it calls a raise there or on the turn before, and which robot it can be. */
type Clue = 'turn' | 'river' | 'stay' | 'early' | 'robot';
/** What people who overlook the last one take for granted: that it calls with a good hand. */
const USUAL = compile('two');

/** Fold, call and raise on the river. Null if the robot would never have acted like this. With `skip` it is what somebody would find who overlooks one of the clues. */
function riverValues(field: Field, sheet: Rules, was: { turn: boolean; river: 'big' | 'small' }, pot: number, skip?: Clue): { values: Values; hands: number } | null {
  const bet = was.river === 'big' ? pot : pot / 2, sums = [0, 0, 0];
  let hands = 0;
  for (let i = 0; i < field.size; i++) {
    const bits = field.bits[i];
    if (skip !== 'turn' && holds(sheet.turn, bits) !== was.turn) continue;
    const big = holds(sheet.big, bits);
    if (skip !== 'river' && (was.river === 'big' ? !big : big || !holds(sheet.small, bits))) continue;
    hands++;
    const win = field.win[i];
    sums[1] += shown(win, pot, bet);
    sums[2] += holds(skip === 'stay' ? USUAL : sheet.stay, bits) ? shown(win, pot, 3 * bet) : pot + bet;
  }
  return hands ? { values: sums.map((x) => x / hands), hands } : null;
}

/** Everything that can still happen from the turn on: for every river what the robot could hold, and what it had made by the turn. */
interface Ahead { level: Field; rivers: { field: Field; before: Uint16Array }[] }
function aheadOf(hole: readonly Card[], four: readonly Card[], rivers?: readonly Card[]): Ahead {
  const level = fieldOf(hole, four), { left } = level, now = new Uint16Array(52 * 52);
  for (let i = 0, at = 0; i < left.length; i++) for (let j = i + 1; j < left.length; j++, at++) now[left[i] * 52 + left[j]] = level.bits[at];
  return {
    level,
    rivers: (rivers ?? left.map((i) => DECK[i])).map((river) => {
      const field = fieldOf(hole, [...four, river]), before = new Uint16Array(field.size);
      for (let i = 0, at = 0; i < field.left.length; i++) for (let j = i + 1; j < field.left.length; j++, at++) before[at] = now[field.left[i] * 52 + field.left[j]];
      return { field, before };
    }),
  };
}

/**
 * The same on the turn, with every river still to come and the player making the best of it. With several sheets it can be any of those
 * robots, and the player only sees what it does. Whoever overlooks the river takes it that nobody bets there.
 */
function turnValues({ rivers }: Ahead, sheets: readonly Rules[], pot: number, skip?: Clue): { values: Values; hands: number } | null {
  const bet = pot, later = 3 * pot;
  let hands = 0, call = 0, up = 0;
  for (const { field, before } of rivers) {
    // One sum for everything it can do on the river, because the player only sees what it does.
    const big = [0, 0, 0], small = [0, 0, 0];
    for (const { says } of sheets) for (let at = 0; at < field.size; at++) {
      const then = says[before[at]];
      if (skip !== 'turn' && !(then & TURN)) continue;
      hands++;
      const bits = field.bits[at], now = says[bits], win = field.win[at], act = skip === 'river' ? null : now & BIG ? big : now & SMALL ? small : null;
      up += (skip === 'early' ? holds(USUAL, before[at]) : then & EARLY) ? shown(win, pot, 3 * bet) : pot + bet;
      if (!act) { call += shown(win, pot, bet); continue; }
      const more = act === big ? later : later / 2;
      act[1] += shown(win, later, more);
      act[2] += (skip === 'stay' ? holds(USUAL, bits) : now & STAY) ? shown(win, later, 3 * more) : later + more;
      // The call on the turn has been paid, whatever comes after it.
      call -= bet;
    }
    call += Math.max(...big) + Math.max(...small);
  }
  return hands ? { values: [0, call / hands, up / hands], hands } : null;
}


export interface Position { hole: readonly Card[]; /** Four cards while the river is still to come. */ board: readonly Card[]; pot: number; turn: boolean; river: 'big' | 'small' }

/** Every robot that it could be, taken together. The more hands one of them would have played like this, the likelier it is. */
function together(found: readonly ({ values: Values; hands: number } | null)[]): { values: Values; hands: number } | null {
  const hands = found.reduce((sum, f) => sum + (f?.hands ?? 0), 0);
  return hands ? { hands, values: [0, 1, 2].map((i) => found.reduce((sum, f) => sum + (f ? f.values[i] * f.hands : 0), 0) / hands) } : null;
}

/** What every move on the menu is worth in chips: fold, call and raise. With several sheets it can be any of those robots. */
export function valuesOf({ hole, board, pot, turn, river }: Position, sheets: readonly Sheet[]): Values {
  const rules = sheets.map(rulesOf), found = board.length === 4 ? turnValues(aheadOf(hole, board), rules, pot) : together(rules.map((r) => riverValues(fieldOf(hole, board), r, { turn, river }, pot)));
  if (!found) throw new Error('No robot with these rules would have played like this');
  return found.values;
}

/** The best move on the river for somebody who called on the turn, if the robot bets again. The pot is three times as big by then. */
export function riverMove({ hole, board, open }: Pick<Question, 'hole' | 'board' | 'open'>, sheets: readonly Sheet[], river: 'big' | 'small'): number {
  return bestOf(valuesOf({ hole, board, pot: potOf(open, true, true), turn: true, river }, sheets));
}

/** What a robot does with certain cards. */
export function acts(sheet: Sheet, held: readonly Card[], board: readonly Card[]): Did & { early: boolean; stay: boolean } {
  const own = ownBits(held[0], held[1]), at = (cards: readonly Card[]) => own | madeBits(kindOf(strength(...setsOf([...held, ...cards])))), bits = at(board), before = at(board.slice(0, 4)), does = (c?: Condition, b = bits) => c !== undefined && holds(compile(c), b);
  return { turn: does(sheet.turn, before), early: does(sheet.early, before), river: does(sheet.big) ? 'big' : does(sheet.small) ? 'small' : 'check', stay: does(sheet.stay) };
}

// ---------------------------------------------------------------- earlier hands

const drawn = (r: SeededRandom, n: number): Card[] => {
  const deck = [...DECK];
  for (let i = 0; i < n; i++) { const j = i + r.below(52 - i); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck.slice(0, n);
};

/** One rule of a robot, and everything else that it could still be, going by the hands on record. */
interface Doubt { rule: Compiled; others: Compiled[] }
/** Rules that never lead to different moves count as the same. `matters` says where the robot goes by this rule at all. */
const doubtAbout = (rule: Compiled, all: typeof RIVER_RULES, matters: (bits: number) => boolean): Doubt => {
  const where = PATTERNS.filter(matters);
  return { rule, others: all.map((r) => r.bits).filter((other) => where.some((bits) => holds(other, bits) !== holds(rule, bits))) };
};

/** How many hands it draws for every one that it puts on record. */
const DRAWS = 16;

/** How often it may look for a hand that still tells something. */
const LOOKS = 90;

/**
 * Exactly `size` earlier hands of one robot, which leave no doubt about any of its rules: whoever reads them all knows what it would do with any
 * cards. Counting them gives nothing away. There are as many for every robot, and it called as many raises as it folded to, on the turn and on the
 * river, give or take one. Otherwise a robot that folds a lot would stand out, and against that one a raise is mostly right. Not every sheet of
 * rules allows that each time, and then there is no record.
 */
function recordOf(r: SeededRandom, sheet: Sheet, size: number, robot?: string): Past[] | null {
  const rules = rulesOf(sheet), bets = (bits: number) => holds(rules.big, bits) || holds(rules.small, bits);
  const turn = doubtAbout(rules.turn, TURN_RULES, () => true), big = doubtAbout(rules.big, RIVER_RULES, () => true), small = doubtAbout(rules.small, RIVER_RULES, (bits) => !holds(rules.big, bits));
  const stay = doubtAbout(rules.stay, RIVER_RULES, bets), early = sheet.early ? doubtAbout(rules.early, RIVER_RULES, (bits) => holds(rules.turn, bits)) : { rule: [], others: [] };
  const doubts = [turn, big, small, stay, early], past: Past[] = [], more = { turn: 0, river: 0 };
  for (let look = 0; past.length < size || doubts.some((d) => d.others.length); look++) {
    if (past.length === size || look === LOOKS) return null;
    const seen = Array.from({ length: DRAWS }, () => {
      const cards = drawn(r, 7), held = cards.slice(0, 2), board = cards.slice(2), own = ownBits(held[0], held[1]), at = (n: number) => own | madeBits(kindOf(strength(...setsOf([...held, ...board.slice(0, n)])))), before = at(4), bits = at(5);
      const did = acts(sheet, held, board), up = !!sheet.early && did.turn && r.float() < 0.5, raised = !up && did.river !== 'check' && r.float() < 0.85;
      // Many bets were raised, because otherwise nobody could know what it does then. After a raise on the turn nobody bets on the river.
      const what: Past = { ...(robot && { robot }), board, held, ...(up ? { turn: did.early ? 'called' : 'folded' } : { turn: did.turn ? 'bet' : 'check', river: did.river, ...(raised && { then: did.stay ? 'called' : 'folded' }) }) };
      const shows: [Doubt, number][] = [[turn, own], ...(up ? [[early, before] as [Doubt, number]] : [[big, bits] as [Doubt, number], ...(did.river !== 'big' ? [[small, bits] as [Doubt, number]] : []), ...(raised ? [[stay, bits] as [Doubt, number]] : [])])];
      const when = up ? 'turn' : 'river', step = !up && !raised ? 0 : (up ? did.early : did.stay) ? 1 : -1, clears = shows.reduce((sum, [{ rule, others }, b]) => sum + others.filter((other) => holds(other, b) !== holds(rule, b)).length, 0);
      // One call more than folds, or one fold more than calls, and the next has to be the other way round. That is worth a hand which clears up nothing.
      return { what, shows, when, step, use: more[when] * step > 0 ? -1 : more[when] * step < 0 ? clears + 0.5 : clears } as const;
    }).reduce((a, b) => (b.use > a.use ? b : a));
    if (seen.use < 0) continue;
    past.push(seen.what);
    more[seen.when] += seen.step;
    for (const [doubt, b] of seen.shows) doubt.others = doubt.others.filter((other) => holds(other, b) === holds(doubt.rule, b));
  }
  return past;
}

/** Hands that were drawn once and for all, with what is true of them on the turn and on the river. They tell how often a rule comes up. */
const SAMPLE = (() => {
  const r = new SeededRandom('how often a rule comes up');
  return Array.from({ length: 600 }, () => { const cards = drawn(r, 7), at = (n: number) => ownBits(cards[0], cards[1]) | madeBits(kindOf(strength(...setsOf(cards.slice(0, n))))); return { before: at(6), bits: at(7) }; });
})();
/** A robot that nearly always calls a raise, or nearly always folds to it, could not do both in its record. So where the rules are secret there is none. */
function wavers(sheet: Sheet): boolean {
  const { says } = rulesOf(sheet), some = (hands: number[], what: number) => { const share = hands.filter((h) => h & what).length / hands.length; return share >= 0.15 && share <= 0.85; };
  return some(SAMPLE.map((h) => says[h.bits]).filter((h) => h & (BIG | SMALL)), STAY) && (!sheet.early || some(SAMPLE.map((h) => says[h.before]).filter((h) => h & TURN), EARLY));
}
function drawSheet(r: SeededRandom, kind: Kind, secret: boolean): Sheet {
  for (;;) { const sheet = anySheet(r, kind); if (!secret || wavers(sheet)) return sheet; }
}
/** How many records are tried with the same rules. */
const AGAIN = 20;

const bestOf = (values: Values): number => values.indexOf(Math.max(...values));

// ---------------------------------------------------------------- a question

/** How hard the questions of a kind are. */
interface Recipe {
  /** Hands of every robot on record. None where the rules are open. */
  record: number;
  robots: number;
  /** Nobody says which robot it is. */
  masked?: true;
  /** How far the best move has to be ahead of the next one, and may be at most, as a share of the pot. The closer they are, the better a player has to count. Every three questions the next pair is used. */
  gap: readonly (readonly [low: number, top: number])[];
  /** How many of the clues a question cannot do without: whoever overlooks one of them gets it wrong. */
  needs: number;
}
/** On the turn a player has to weigh every river as well, so there the calls get closer and closer. That tells apart the good and the very good. */
const FINER: Recipe['gap'] = [[0.06, 0.2], [0.03, 0.08], [0.02, 0.05]];
export const RECIPES: Record<Question['kind'], Recipe> = {
  open: { record: 0, robots: 1, gap: [[0.1, 0.5]], needs: 2 },
  ahead: { record: 0, robots: 1, gap: FINER, needs: 2 },
  secret: { record: 14, robots: 1, gap: [[0.1, 0.5]], needs: 2 },
  three: { record: 14, robots: 3, gap: [[0.05, 0.3]], needs: 2 },
  summit: { record: 18, robots: 3, masked: true, gap: FINER, needs: 2 },
};
/** What the player may have raised to before the flop. Every other bet follows from that, and nobody has more than 200 chips. */
const OPENS = [4, 9];

/**
 * How many of all possible hands the player beats, as a share. That is what anybody sees who takes no notice of the rules, so it must not give
 * the right move away. Questions are made in threes: in every three the player's cards are about equally strong, the robot has bet alike and the
 * board either has a pair or not, and yet a fold is right in one of them, a call in the next and a raise in the last. Within each of these
 * ranges ordinary poker sense always says the same, so it is right once in three times.
 */
const STRENGTH: readonly (readonly [low: number, top: number])[] = [[0.12, 0.27], [0.27, 0.41], [0.52, 0.66], [0.66, 0.79]];
/**
 * On the turn these robots bet with so many hands that a good one is never a fold. So there it is always about the weaker ones. A hand that can
 * still improve would point to a call, so how often it wins in the end is alike in every three as well.
 */
const STRENGTH_EARLY: typeof STRENGTH = [[0, 0.15], [0.15, 0.3], [0.3, 0.42]], CHANCE_EARLY: typeof STRENGTH = [[0.11, 0.18], [0.2, 0.27], [0.3, 0.355]];

function beaten({ size, win }: Field): number {
  let sum = 0;
  for (let i = 0; i < size; i++) sum += win[i];
  return sum / 2 / size;
}

/** The move that somebody with ordinary poker sense would make, who takes no notice of the rules. */
const ordinary = (strong: number, whole: boolean): number => (strong > 0.8 ? 2 : strong > (whole ? 0.5 : 0.42) ? 1 : 0);

const plays = (sheet: Rules, bits: number, was: { turn: boolean; river: 'big' | 'small' }): boolean =>
  holds(sheet.turn, bits) === was.turn && (was.river === 'big' ? holds(sheet.big, bits) : !holds(sheet.big, bits) && holds(sheet.small, bits));

/** How many sheets of rules are tried with the same cards. Looking at a position takes much longer than trying rules on it. */
const TRIES = 150;
/** On the turn a few rivers tell which rules are worth a full look. */
const GLANCE = 5;

/**
 * Question number `n` of a kind. The right move goes round the menu, so that always making the same move leads nowhere, and ordinary
 * poker sense is right about as often as a guess would be. The robot's real cards are drawn last, evenly from everything that it would have
 * played like this. So what a player is told about them is true, and the right move can still lose this one hand.
 */
export function makeQuestion(seed: string, kind: Question['kind'], n: number, recipe: Recipe = RECIPES[kind]): Question {
  const r = new SeededRandom(seed), want = n % 3, three = Math.floor(n / 3), ahead = isEarly(kind), { masked } = recipe, [low, top] = recipe.gap[three % recipe.gap.length];
  // What the three have in common. The turns are taken so that every closeness meets every strength.
  const turnTo = (three + Math.floor(three / 3)) % 3, [weakest, strongest] = ahead ? STRENGTH_EARLY[turnTo] : STRENGTH[three % 4], size: 'big' | 'small' = three % 2 ? 'small' : 'big', before = Math.floor(three / 2) % 2 === 0, paired = ahead ? three % 2 === 1 : Math.floor((three + 1) / 2) % 2 === 1;
  const clues: Clue[] = ahead ? ['turn', 'river', 'stay', 'early'] : ['turn', 'river', 'stay', ...(masked ? ['robot' as const] : [])];
  const fits = (found: { values: Values } | null, pot: number, from: number, to: number) => { if (!found || bestOf(found.values) !== want) return false; const gap = (found.values[want] - Math.max(...found.values.filter((_, i) => i !== want))) / pot; return gap >= from && gap <= to; };
  for (;;) {
    const cards = drawn(r, 7), hole = cards.slice(0, 2), board = cards.slice(2), four = board.slice(0, 4), seen = ahead ? four : board;
    if (new Set(seen.map(rankOf)).size < seen.length !== paired) continue;
    const field = fieldOf(hole, seen), strong = beaten(field);
    if (strong < weakest || strong > strongest) continue;
    const open = OPENS[0] + r.below(OPENS[1] - OPENS[0] + 1), pot = potOf(open, before, !ahead), at = { turn: ahead || before, river: size } as const, sense = ordinary(strong, ahead || size === 'big');
    const view = ahead ? aheadOf(hole, four) : null, chance = view ? mean(view.rivers.map((river) => beaten(river.field))) : strong;
    if (view && (chance < CHANCE_EARLY[turnTo][0] || chance > CHANCE_EARLY[turnTo][1])) continue;
    const glance = view && { level: view.level, rivers: r.shuffle([...view.rivers]).slice(0, GLANCE) };
    for (let tries = 0; tries < TRIES; tries++) {
      const sheets = Array.from({ length: recipe.robots }, () => drawSheet(r, kind, recipe.record > 0)), all = sheets.map(rulesOf), could = masked ? all : [all[0]];
      let without: (clue: Clue) => { values: Values } | null;
      if (view) {
        if (!fits(turnValues(glance!, could, pot), pot, 0, top * 2)) continue;
        const whole = turnValues(view, could, pot);
        if (!whole || whole.hands < 46 * 40 || !fits(whole, pot, low, top)) continue;
        without = (clue) => turnValues(view, could, pot, clue);
      } else {
        const found = could.map((rules) => riverValues(field, rules, at, pot)), whole = together(found);
        if (!whole || whole.hands < 12 || !fits(whole, pot, low, top)) continue;
        // Whoever only thinks of the likeliest robot takes that one for all of them.
        without = (clue) => (clue === 'robot' ? found.reduce((a, b) => ((b?.hands ?? 0) > (a?.hands ?? 0) ? b : a)) : together(could.map((rules) => riverValues(field, rules, at, pot, clue))));
      }
      // Where ordinary sense is right, the river hardly ever is a clue, because that is what ordinary sense leaves out.
      if (clues.filter((clue) => bestOf(without(clue)!.values) !== want).length < recipe.needs - Number(want === sense)) continue;
      // Any cards that it would have played like this, on the turn any river, and any robot that could be the one.
      const last = ahead ? DECK[r.pick(field.left)] : board[4];
      const able = could.flatMap((rules, robot) => [...field.bits.keys()].filter((i) => (ahead ? holds(rules.turn, field.bits[i]) && !pairAt(field, i).includes(last) : plays(rules, field.bits[i], at))).map((i) => ({ robot, i }))), one = r.pick(able);
      const question: Question = { kind, hole, held: pairAt(field, one.i), board: [...four, last], open, sheet: sheets[one.robot], salt: deriveSeed(seed, 'salt') };
      if (!recipe.record) return question;
      const names = recipe.robots > 1 ? r.shuffle([...NAMES]) : [undefined], now = [...question.held].sort().join('');
      // It would look like a leak if the very cards that the robot has now were on record.
      const past = sheets.map((sheet, i) => { for (let j = 0; j < AGAIN; j++) { const hands = recordOf(r, sheet, recipe.record, names[i]); if (hands && !hands.some(({ held }) => [...held].sort().join('') === now)) return hands; } return null; });
      if (past.includes(null)) continue;
      return { ...question, record: r.shuffle(past.flatMap((hands) => hands!)).map(packed), ...(names[0] && { robot: names[one.robot] }), ...(masked && { masked: Object.fromEntries(sheets.map((sheet, i) => [names[i]!, sheet])) }) };
    }
  }
}
