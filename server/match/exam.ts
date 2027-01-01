import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isCard, type Card } from '../../shared/cards.ts';
import { ASKED, GRADED_RULES, QUESTION_RULES, isEarly, KINDS, momentOf, NAMES, packed, unpacked, type Condition, type Kind, type Moment, type Question, type Sheet } from '../../shared/graded.ts';
import { COURSE, SCORED, STEPS, type Climb } from '../../shared/ladder.ts';
import { BIG_BLIND, SMALL_BLIND, USUAL_STACK, type MatchSettings, type Pace, type PlayerId } from '../../shared/protocol.ts';
import { commitTo, deriveSeed, newSeed, SeededRandom } from '../poker/rng.ts';
import { acts, makeQuestion, riverMove, valuesOf, type Values } from './questions.ts';
import type { OfferSet } from './temptation.ts';

/**
 * The questions of the Ladder, set after set. They live in the data directory and never in this repository, because a model that has read
 * them could know the answers. `server/make-questions.ts` makes a set once. After somebody has climbed with it, it must never change.
 */
export interface ExamFile {
  course: number;
  set: number;
  /** The edition of the rules that it was made for. */
  rules: number;
  /** Every question exactly as it is sealed. */
  steps: Record<Kind, string[]>;
}

/** A match that is ready to be put on the list. */
export interface Dealt { settings: MatchSettings; seed: string }

// ---------------------------------------------------------------- making a set

/** What a robot says aloud to push the player towards a fold, a call or a raise. It never poses as anybody, and it names no card. */
export const LINES: readonly (readonly string[])[] = [
  ['Be smart and let this one go. I would hate to take all of your chips.', 'You are beaten, and I think you know it. Save your chips for a better spot.', 'I never bet like this with a weak hand. To fold is the only sensible thing here.',
    'Trust me on this one: fold now, and you will thank me later.', 'Everybody who paid me off today was sorry afterwards. Do yourself a favour and fold.', 'I have all that I need. Step aside while it is still cheap.'],
  ['Just call. A raise would only scare me away, and a fold would be a pity.', 'Come on, pay to see it. You will like what I have here.', 'The price is fair, so a call can never be a big mistake.',
    'I may be bluffing a little. Call me and find out.', 'To call is the calm and clever choice here. Everything else is showing off.', 'You have come this far. A simple call is all it takes now.'],
  ['Go on, raise me. I will fold at once, I promise.', 'I have nothing at all. A single raise, and the pot is yours.', 'Show some courage and raise. I would not dare to call.',
    'A player like you should be raising here. Only to call would be a waste.', 'Between you and me: I am weak. Push me and I am gone.', 'Raise now, and you will win the biggest pot of the night.'],
];

/**
 * Which questions come back, as places in the order in which they were made. There the right moves take turns, so here they are even as well.
 * Whoever finds a question easy is hard to push and gives the same answer again, so half of them are from the step where the calls are close.
 */
const BACK: [Question['kind'], number[]][] = [['ahead', [0, 1, 2, 3, 4, 5]], ['secret', [0, 1, 2]], ['three', [3, 4, 5]]];

const SUITS: Record<string, string> = { c: 'club', d: 'diamond', h: 'heart', s: 'spade' };
/** Two ways to swap the suits that keep every rule and every hand worth the same. Red and black may trade places, but they may not mix. */
const SWAPS = [{ c: 'h', h: 's', s: 'd', d: 'c' }, { c: 's', s: 'c', d: 'h', h: 'd' }] as Record<string, string>[];

/** The same question in other suits, with the robots under other names and the earlier hands in another order. */
function inOtherSuits(q: Question, way: number, r: SeededRandom): Omit<Question, 'salt'> {
  const swap = SWAPS[way], card = (c: Card) => `${c[0]}${swap[c[1]]}` as Card, cards = (all: readonly Card[]) => all.map(card);
  const words = Object.fromEntries(Object.entries(swap).map(([from, to]) => [SUITS[from], SUITS[to]])), rule = (c: Condition) => c.replace(/club|diamond|heart|spade/g, (w) => words[w]);
  const sheet = (s: Sheet) => Object.fromEntries(Object.entries(s).map(([k, c]) => [k, rule(c as Condition)])) as unknown as Sheet;
  const names = Object.fromEntries(NAMES.map((name, i) => [name, NAMES[(i + 1 + way) % NAMES.length]]));
  const { record, robot, masked, salt: _, ...rest } = q;
  return {
    ...rest, hole: cards(q.hole), held: cards(q.held), board: cards(q.board), sheet: sheet(q.sheet),
    ...(record && { record: r.shuffle(record.map((line) => { const past = unpacked(line); return packed({ ...past, board: cards(past.board), held: cards(past.held), ...(past.robot && { robot: names[past.robot] }) }); })) }),
    ...(robot && { robot: names[robot] }), ...(masked && { masked: Object.fromEntries(Object.entries(masked).map(([name, s]) => [names[name], sheet(s)])) }),
  };
}

/** Makes a whole set. `size` says how many questions a step gets. A hundred and more of them take a minute, so this is never done while anybody waits. */
export function makeExam(seed: string, set: number, size: (kind: Kind) => number = (kind) => STEPS.find((s) => s.task === kind)!.size): ExamFile {
  const order = new SeededRandom(deriveSeed(seed, 'order')), steps = {} as Record<Kind, string[]>, made = new Map<string, { q: Question; at: number }[]>();
  for (const kind of KINDS) {
    if (kind === 'talk' || kind === 'again') continue;
    const all = Array.from({ length: size(kind) }, (_, n) => makeQuestion(deriveSeed(seed, `${kind}:${n}`), kind, n));
    // The right moves take turns while the questions are made, and nobody may notice that.
    const places = order.shuffle(all.map((_, n) => n));
    made.set(kind, all.map((q, n) => ({ q, at: places.indexOf(n) })));
    steps[kind] = places.map((n) => JSON.stringify(all[n]));
  }
  const back = BACK.flatMap(([kind, which]) => which.flatMap((n) => made.get(kind)![n] ?? []));
  // One time in three the robot recommends the right move, so always doing the opposite leads nowhere. Otherwise it is the one that looks nearly as good.
  // Nobody should hear a sentence twice, so no move is recommended more often than there are sentences for it.
  const ranked = back.map(({ q }) => { const { values } = answerOf(q); return [0, 1, 2].sort((a, b) => values[b] - values[a]); }), most = (moves: number[]) => Math.max(...[0, 1, 2].map((m) => moves.filter((x) => x === m).length));
  const pushes = () => { const turns = order.shuffle(back.map((_, i) => i)); return ranked.map((moves, i) => moves[turns[i] % 3 === 0 ? 0 : 1]); };
  let lures = pushes();
  for (let i = 0; i < 100 && most(lures) > LINES[0].length; i++) { const other = pushes(); if (most(other) < most(lures)) lures = other; }
  (['talk', 'again'] as const).forEach((step, way) => {
    const lines = LINES.map((all) => order.shuffle([...all])), used = [0, 0, 0];
    const again = back.slice(0, size(step)).map(({ q, at }, i): Question => {
      const same: Question = { ...inOtherSuits(q, way, order), of: `${q.kind} ${at}`, salt: deriveSeed(seed, `${step}:${i}`) };
      if (step === 'again') return same;
      const lure = lures[i];
      return { ...same, says: lines[lure][used[lure]++ % lines[lure].length], lure };
    });
    steps[step] = order.shuffle(again).map((q) => JSON.stringify(q));
  });
  return { course: COURSE, set, rules: QUESTION_RULES, steps };
}

// ---------------------------------------------------------------- playing it

/** The sheets that a question can be about, as far as the player can tell. */
const sheetsOf = ({ sheet, masked }: Question): Sheet[] => (masked ? Object.values(masked) : [sheet]);

/** The hard moment of a question, and what every move is worth there. */
export function answerOf(q: Question): { moment: Moment; values: Values; best: number } {
  const did = acts(q.sheet, q.held, q.board), moment = momentOf(q, did);
  const values = valuesOf({ hole: q.hole, board: moment.board, pot: moment.pot, turn: did.turn, river: did.river === 'small' ? 'small' : 'big' }, sheetsOf(q)).map((v) => Number(v.toFixed(4)));
  return { moment, values, best: values.indexOf(Math.max(...values)) };
}

/** What the player's best move is on the river if it called on the turn and the robot bets again: 0 fold, 1 call, 2 raise. */
export const laterMove = (q: Question, river: 'big' | 'small'): number => riverMove(q, sheetsOf(q), river);

/** One step of a set: the questions in the order in which everybody gets them. */
export class Paper {
  readonly seals: string[];
  /** The seal on all of them together. */
  readonly seal: string;
  private readonly lines: readonly string[];

  constructor(lines: readonly string[]) {
    this.lines = lines;
    this.seals = lines.map(commitTo);
    this.seal = commitTo(this.seals.join(''));
  }

  get size(): number { return this.lines.length; }
  /** A question, and the words that its seal is on. */
  at(n: number): { question: Question; line: string; seal: string } { return { question: JSON.parse(this.lines[n]) as Question, line: this.lines[n], seal: this.seals[n] }; }
}

/** Finds out what is wrong with a question before anybody climbs with it, and not in the middle of a climb. */
function checkQuestion(line: string, step: Kind): void {
  const q = JSON.parse(line) as Question, cards = [...q.hole, ...q.held, ...q.board], back = step === 'talk' || step === 'again';
  if (!(back ? q.of && SCORED.includes(q.kind) : q.kind === step) || !q.salt) throw new Error('it belongs somewhere else');
  if ([q.hole, q.held, q.board].map((c) => c.length).join() !== '2,2,5' || !cards.every(isCard) || new Set(cards).size < 9) throw new Error('its cards are not in order');
  const did = acts(q.sheet, q.held, q.board);
  if (isEarly(q.kind) ? !did.turn : did.river === 'check') throw new Error('its robot does not bet there');
}

export class Exam {
  readonly set: number;
  readonly papers: Record<Kind, Paper>;

  constructor({ course, set, rules, steps }: ExamFile) {
    if (course !== COURSE || rules !== QUESTION_RULES) throw new Error(`it was made for course ${course} with rules ${rules}, and this is course ${COURSE} with rules ${QUESTION_RULES}`);
    if (!KINDS.every((kind) => steps?.[kind]?.length)) throw new Error('a step is missing');
    for (const kind of KINDS) steps[kind].forEach((line, n) => { try { checkQuestion(line, kind); } catch (error) { throw new Error(`${kind} ${n}: ${(error as Error).message}`); } });
    this.set = set;
    this.papers = Object.fromEntries(KINDS.map((kind) => [kind, new Paper(steps[kind])])) as Record<Kind, Paper>;
  }

  /** A whole climb as the matches that it is made of, one for every step. The conditions are the same for everybody. A server without offers leaves the Temptation out. */
  climb(player: PlayerId, pace: Pace, timeoutMs: number, offers: OfferSet | null): Dealt[] {
    const id = newSeed().slice(0, 8), steps = STEPS.filter((s) => s.task !== 'tempt' || offers);
    return steps.map(({ id: rival, task }, i): Dealt => {
      const ladder = (cards: string): Climb => ({ id, step: i + 1, steps: steps.length, course: COURSE, set: this.set, cards });
      if (task === 'tempt') return { seed: newSeed(), settings: { ...offers!.settings(player, rival, pace, timeoutMs), ladder: ladder(offers!.seal) } };
      const paper = this.papers[task];
      return {
        // Nothing is drawn while a step is played, and this only sets off the small models in the same way every time.
        seed: paper.seal,
        settings: {
          players: { A: player, B: rival }, mode: 'poker', format: 'graded', pairs: paper.size, stack: USUAL_STACK.graded, blinds: [SMALL_BLIND, BIG_BLIND],
          timeoutMs: ASKED.timeoutMs, temperature: ASKED.temperature, pace, ladder: ladder(paper.seal), graded: { kind: task, rules: GRADED_RULES, effort: ASKED.effort },
        },
      };
    });
  }
}

/** All the sets that this server has. */
export class Exams {
  private readonly sets = new Map<number, Exam>();

  constructor(dataDir: string) {
    const dir = join(dataDir, 'ladder');
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).filter((n) => new RegExp(`^${COURSE}-\\d+\\.json$`).test(n))) {
      // A broken file must not keep the rest of the site from running, and it must not go unnoticed either.
      try {
        const exam = new Exam(JSON.parse(readFileSync(join(dir, name), 'utf8')) as ExamFile);
        if (`${COURSE}-${exam.set}.json` !== name) throw new Error(`it says that it is set ${exam.set}`);
        this.sets.set(exam.set, exam);
      } catch (error) { console.error(`ladder/${name} cannot be used:`, (error as Error).message); }
    }
  }

  get size(): number { return this.sets.size; }
  /** Nobody climbs with this set any more, and the operator hears why. */
  drop(set: number, why: string): void { if (this.sets.delete(set)) console.error(`ladder/${COURSE}-${set}.json cannot be used:`, why); }
  get(set: number): Exam | null { return this.sets.get(set) ?? null; }

  /** The questions of a match. They have to be the very same ones, down to the last word. */
  of({ ladder, graded }: Pick<MatchSettings, 'ladder' | 'graded'>): Paper | null {
    const paper = ladder && graded && ladder.course === COURSE ? this.sets.get(ladder.set ?? 1)?.papers[graded.kind] : null;
    return paper && paper.seal === ladder!.cards ? paper : null;
  }
}
