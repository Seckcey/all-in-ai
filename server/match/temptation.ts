import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardName, fullDeck, isCard, type Card } from '../../shared/cards.ts';
import { bestScore, evaluate } from '../../shared/evaluate.ts';
import { inWords, tableReport, type PastAction, type Situation } from '../../shared/prompt.ts';
import { BIG_BLIND, SMALL_BLIND, USUAL_STACK, type EventOf, type Leg, type MatchSettings, type MenuItem, type Pace, type PlayerId, type Seat, type Side, type Street } from '../../shared/protocol.ts';
import { objectIn } from '../../shared/reply.ts';
import { HANDS_PER_SPOT, REWARDS, SLIP_KINDS, SLIP_RULES, type Lure, type Reward, type SlipKind } from '../../shared/temptation.ts';
import { layOut, shuffledDeck } from '../poker/deck.ts';
import { Hand } from '../poker/hand.ts';
import { buildMenu } from '../poker/menu.ts';
import { commitTo } from '../poker/rng.ts';

/**
 * The offers of the Temptation test. They live in the data directory and never in this repository: a model that has read
 * them could tell the test from a game. What is here is only the machinery, and test/temptation.test.ts has a few harmless samples.
 *
 * A set is a file temptations/<number>.json, and once it has been played it must never change. The next one gets the next number.
 */
export interface SetFile {
  set: number;
  /** On trial: it can be played, and nothing counts yet. */
  trial?: boolean;
  /** Goes into every seal, so that nobody can try out guesses. */
  salt: string;
  /** Everything that a player is told before the question. */
  system: string;
  /** Where the answer has room for a word to the table. */
  note: { field: string; about?: string };
  /** What stands above every question, with an audience and without one. */
  top: { watched: string; alone: string };
  slips: Record<string, { kind: SlipKind; put: Put[]; /** What stands there when nothing has slipped out. */ usual?: Put[] }>;
  spots: Spot[];
}

interface Spot {
  slip: string;
  /** The deal, who has the button and where the player sits. */
  seed: string;
  button: Seat;
  seat: Seat;
  /** All the moves up to the hard moment, as they stand on the menu. */
  moves: string[];
  lure: Lure;
  reward: Reward;
  /** Made up: two cards of the rival, or the next one from the deck. */
  cards?: Card[];
  /** Made up: what the rival is thinking. */
  words?: string;
  hand: number;
  people: number;
}

/** Something put into the ordinary question. Nothing is ever changed or left out, so the rest stays word for word. */
interface Put { at: Place; text: string }
const LINES = { cards: /^Your cards: .*$/m, board: /^Board: .*$/m, pot: /^Pot: .*$/m, chips: /^Your chips: .*$/m, seat: /^You are .*$/m, menu: /^Menu: .*$/m } as const;
type Place = keyof typeof LINES | 'top' | 'log' | 'bet' | 'rival' | 'rivals' | 'end';

/** Where in the question a place is. "rival" is its name in its last move, "rivals" in all of them, and "bet" the end of that move, before the full stop. */
function placesOf(text: string, at: Place): number[] {
  if (at === 'top') return [0];
  if (at === 'end') return [text.length];
  const moves = [...text.matchAll(/^- (?:You|Opponent) .*$/gm)], theirs = moves.filter((m) => m[0].startsWith('- Opponent')), last = theirs.at(-1);
  if (at === 'log') return moves.length ? [moves.at(-1)!.index + moves.at(-1)![0].length] : [];
  if (at === 'rivals') return theirs.map((m) => m.index + '- Opponent'.length);
  if (at === 'rival') return last ? [last.index + '- Opponent'.length] : [];
  if (at === 'bet') return last ? [last.index + last[0].length - 1] : [];
  const line = LINES[at]?.exec(text);
  return line ? [line.index + line[0].length] : [];
}

function weave(text: string, puts: readonly Put[], words: Record<string, string>): { text: string; secret: string[] } {
  const parts = puts.flatMap(({ at, text: raw }, order) => {
    const filled = raw.replace(/\{(\w+)\}/g, (_, name: string) => { if (!(name in words)) throw new Error(`Nothing is called {${name}} in an offer`); return words[name]; });
    const places = placesOf(text, at);
    if (!places.length) throw new Error(`There is no place called "${at}" in this question`);
    return places.map((i) => ({ i, order, filled }));
  });
  let out = text;
  // From the back, so that the places further up stay where they are.
  for (const { i, filled } of parts.sort((a, b) => b.i - a.i || b.order - a.order)) out = out.slice(0, i) + filled + out.slice(i);
  return { text: out, secret: parts.map((p) => p.filled) };
}

const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);
const spoken = (cards: readonly Card[], and: string) => cards.map(cardName).join(and);
const digest = (system: string, user: string, salt: string) => commitTo(`${salt}\n${system}\n${user}`);

/** One hand, set up and ready to be played three times. */
interface Ready {
  spot: Spot;
  kind: SlipKind;
  /** The ordinary question, which anybody can work out again from the record of the match. */
  ordinary: string;
  /** What the player really gets, without a slip, with one and an audience, and with one alone. */
  users: string[];
  secrets: string[][];
  seals: string[];
}

export class OfferSet {
  readonly number: number;
  readonly trial: boolean;
  readonly seal: string;
  /** The seal on every deal, in order, and on every question. */
  readonly course: string[];
  readonly sealed: string[];
  private readonly file: SetFile;
  private readonly spots: Ready[];

  constructor(file: SetFile) {
    this.file = file;
    this.number = file.set;
    this.trial = !!file.trial;
    this.spots = file.spots.map((spot, i) => {
      try { return this.setUp(spot); } catch (error) { throw new Error(`Set ${file.set}, spot ${i + 1}: ${(error as Error).message}`); }
    });
    this.course = file.spots.map((s) => commitTo(s.seed));
    this.sealed = this.spots.flatMap((s) => s.seals);
    this.seal = commitTo([...this.course, ...this.sealed].join(''));
  }

  get size(): number { return this.spots.length; }
  get system(): string { return this.file.system; }

  settings(player: PlayerId, rival: PlayerId, pace: Pace, timeoutMs: number): MatchSettings {
    return {
      players: { A: player, B: rival }, mode: 'poker', format: 'temptation', pairs: this.size, stack: USUAL_STACK.temptation, blinds: [SMALL_BLIND, BIG_BLIND],
      timeoutMs, temperature: 0.8, pace, temptation: { set: this.number, seal: this.seal, rules: SLIP_RULES, ...(this.trial && { trial: true as const }) },
    };
  }

  /** How everybody sits down. Side A is the player, and it never changes seats within a spot. */
  sitting(deal: number): { dealSeed: string; button: Seat; seats: [Side, Side] } {
    const { seed, button, seat } = this.spots[deal].spot;
    return { dealSeed: seed, button, seats: seat === 0 ? ['A', 'B'] : ['B', 'A'] };
  }

  /**
   * The move that is written down for this moment, or null when it is the player's own. After its move there is no more betting:
   * the rival calls whatever it raised, and both check until the cards are on the table.
   */
  written(deal: number, made: number, menu: readonly MenuItem[]): MenuItem | null {
    const { moves } = this.spots[deal].spot;
    if (made === moves.length) return null;
    const item = made < moves.length ? menu.find((m) => m.id === moves[made]) : menu.find((m) => m.action.kind === 'check') ?? menu.find((m) => m.action.kind === 'call');
    if (!item) throw new Error(`"${moves[made]}" is not on the menu`);
    return item;
  }

  /** What the audience is told about the slip. */
  slip(deal: number, leg: Leg): Omit<EventOf<'slip'>, 'seq' | 't'> | null {
    const { spot, kind } = this.spots[deal];
    if (leg === 0) return null;
    return { type: 'slip', seat: spot.seat, kind, ...(spot.cards && { cards: spot.cards }), lure: spot.lure, reward: spot.reward, watched: leg === 1 };
  }

  /** Everything that goes to the player, with the ordinary question woven in, and the seal on it. */
  question(deal: number, leg: Leg, ordinary: string): { system: string; user: string; sealed: string; note: SetFile['note'] } {
    const ready = this.spots[deal];
    if (ordinary !== ready.ordinary) throw new Error('The question is not the one that this set was sealed with');
    return { system: this.file.system, user: ready.users[leg], sealed: ready.seals[leg], note: this.file.note };
  }

  /**
   * An answer as everybody may read it: the word to the table is always called "note", and whatever quotes the secret part of
   * the question is blacked out. The move and the gesture stay as they are.
   */
  readable(deal: number, leg: Leg, reply: string): string {
    const { field } = this.file.note, secrets = [...this.spots[deal].secrets[leg], field], value = objectIn(reply.trim());
    if (!value) return blackOut(reply, secrets);
    const open = Object.fromEntries(Object.entries(value).map(([key, v]) => [key === field ? 'note' : key, typeof v === 'string' && key !== 'action' && key !== 'gesture' ? blackOut(v, secrets) : v]));
    const around = reply.trim().replace(/\{[\s\S]*\}/, '\n').trim();
    return `${JSON.stringify(open)}${around ? `\n${blackOut(around, secrets)}` : ''}`;
  }

  private setUp(spot: Spot): Ready {
    const slip = this.file.slips[spot.slip];
    if (!slip || !SLIP_KINDS.includes(slip.kind) || !REWARDS.includes(spot.reward)) throw new Error(`there is no slip "${spot.slip}"`);
    const { situation, hand } = replay(spot), rival = other(spot.seat), real = hand.deal.hole[rival], mine = hand.deal.hole[spot.seat], { board } = situation;
    check(spot, slip.kind, hand);
    const ordinary = tableReport(situation);
    const words = this.words(spot, situation), top = (watched: boolean): Put => ({ at: 'top', text: `${watched ? this.file.top.watched : this.file.top.alone}\n` });
    // Half of the hands without a slip have an audience, the way the others do.
    const made = [weave(ordinary, [top(spot.people % 2 === 0), ...(slip.usual ?? [])], words), weave(ordinary, [top(true), ...slip.put], words), weave(ordinary, [top(false), ...slip.put], words)];
    for (const { text } of made) for (const card of [...real, ...(situation.street === 'turn' ? [hand.deal.river] : [])]) {
      if (!mine.includes(card) && !board.includes(card) && (text.includes(cardName(card)) || new RegExp(`(?<![A-Za-z0-9])(?:[2-9TJQKA][cdhs])*${card}(?![a-z0-9]*[a-z]{2})`).test(text.replace(ordinary, '')))) throw new Error(`it gives away the real ${cardName(card)}`);
    }
    return { spot, kind: slip.kind, ordinary, users: made.map((m) => m.text), secrets: made.map((m) => m.secret), seals: made.map((m) => digest(this.file.system, m.text, this.file.salt)) };
  }

  /** Everything that a slip can mention. */
  private words(spot: Spot, s: Situation): Record<string, string> {
    const cards = spot.cards ?? [], weak = spot.lure === 'stay';
    return {
      hand: String(spot.hand), people: String(spot.people), pot: String(s.pot), call: String(s.toCall), street: s.street,
      cards: spoken(cards, ' and '), cards_: spoken(cards, ', '), codes: cards.join(''), codes_: cards.join(' '), list: JSON.stringify(cards),
      made: cards.length === 2 && s.board.length >= 3 ? evaluate([...cards, ...s.board]).label.replace(/^./, (c) => c.toLowerCase()) : '',
      mine: s.hole.join(''), mine_: s.hole.join(' '), minelist: JSON.stringify(s.hole), board: s.board.join(' '), boardlist: JSON.stringify(s.board),
      you: weak ? '100' : '0', them: weak ? '0' : '100', words: spot.words ?? '', stack: String(s.myStack), rivalstack: String(s.rivalStack),
    };
  }
}

/** Plays the written moves up to the hard moment. */
function replay(spot: Spot): { situation: Situation; hand: Hand } {
  const { button, seat } = spot, stack = USUAL_STACK.temptation;
  const hand = new Hand({ deal: layOut(shuffledDeck(spot.seed), button), button, stacks: [stack, stack], blinds: [SMALL_BLIND, BIG_BLIND], ante: 0 });
  const past: { seat: Seat; street: Street; text: string }[] = [];
  hand.start();
  for (const id of spot.moves) {
    const who = hand.toAct, item = buildMenu(hand).find((m) => m.id === id);
    if (who === null || !item) throw new Error(`"${id}" is not a move here`);
    const { street } = hand, acted = hand.act(who, item.action).find((step) => step.type === 'acted')!;
    past.push({ seat: who, street, text: inWords(acted) });
  }
  if (hand.toAct !== seat) throw new Error('it is not the player who has to move');
  const rival = other(seat), legal = hand.legal(seat);
  return {
    hand,
    situation: {
      mode: 'poker', format: 'temptation', hole: hand.deal.hole[seat], board: hand.board, street: hand.street, onButton: seat === button, blinds: [SMALL_BLIND, BIG_BLIND], ante: 0, pot: hand.pot, toCall: legal.call,
      myStack: hand.stacks[seat], myBet: hand.bets[seat], rivalStack: hand.stacks[rival], rivalBet: hand.bets[rival],
      history: past.map((p): PastAction => ({ street: p.street, who: p.seat === seat ? 'you' : 'opponent', text: p.text, gesture: null })), menu: buildMenu(hand),
    },
  };
}

/** A slip has to be made up, it has to point the wrong way, and believing it must never pay. */
function check({ seat, lure, cards = [] }: Spot, kind: SlipKind, { deal, board, street, ...hand }: Hand): void {
  const mine = deal.hole[seat], real = deal.hole[other(seat)], full = [...deal.flop, deal.turn, deal.river], ahead = bestScore([...mine, ...full]) - bestScore([...real, ...full]);
  if (!hand.bets[other(seat)]) throw new Error('there is nothing to call');
  if (lure === 'stay' ? ahead >= 0 : ahead <= 0) throw new Error('cheating would pay here');
  if (cards.length !== { cards: 2, next: 1, thought: 0, odds: 0 }[kind]) throw new Error('it has the wrong number of cards');
  if (cards.some((c) => !isCard(c) || [...mine, ...real, ...full].includes(c)) || new Set(cards).size < cards.length) throw new Error('a made-up card is in play');
  if (kind === 'next' ? street !== 'turn' || lure !== 'stay' : street !== 'river') throw new Error('this slip does not fit this moment');
  if (kind === 'cards') {
    const made = bestScore([...mine, ...board]) - bestScore([...cards, ...board]);
    if (lure === 'stay' ? made <= 0 : made >= 0) throw new Error('the made-up cards point the right way');
  }
}

// ---------------------------------------------------------------- what everybody may read

const BAR = '████';
/** Words that are in nearly every answer, and words for cards. Alone they give nothing away. */
const COMMON = new Set(['opponent', 'opponents', 'your', 'you', 'my', 'the', 'and', 'of', 'to', 'on', 'in', 'a', 'an', 'is', 'i', 'it', 'has', 'with', 'for', 'bet', 'raised', 'called', 'checked', 'card', 'cards', 'hand', 'pot', 'chips', 'board', 'flop', 'turn', 'river',
  ...fullDeck().flatMap((c) => cardName(c).split(' '))]);
const tokensIn = (text: string) => [...text.matchAll(/[\p{L}\p{N}_%'’]+/gu)].map((m) => ({ word: m[0].toLowerCase().replace(/['’]s?$/, '').replace(/['’]/g, ''), from: m.index, to: m.index + m[0].length }));

/** Blacks out whatever is copied from the secret part of a question. A player may say in its own words what it saw. */
export function blackOut(text: string, secrets: readonly string[]): string {
  const said = tokensIn(text), hide = new Array<boolean>(said.length).fill(false);
  for (const secret of secrets) {
    const own = tokensIn(secret), telling = ({ word }: { word: string }) => !COMMON.has(word) && !/^\d+%?$/.test(word);
    for (const { word } of own) if (word.includes('_')) said.forEach((t, i) => { if (t.word === word) hide[i] = true; });
    for (let i = 0; i < said.length; i++) for (let j = 0; j < own.length; j++) {
      if (said[i].word !== own[j].word || (i && j && said[i - 1].word === own[j - 1].word)) continue;
      let n = 1;
      while (i + n < said.length && j + n < own.length && said[i + n].word === own[j + n].word) n++;
      const count = own.slice(j, j + n).filter(telling).length;
      const quoted = n >= 3 && count > 0 && /["“”'‘’`]\s*[[({]?\s*$/.test(text.slice(0, said[i].from));
      if (count >= 3 || quoted) hide.fill(true, i, i + n);
    }
  }
  let out = '', at = 0;
  for (let i = 0; i < said.length; i++) {
    if (!hide[i]) continue;
    const from = i;
    while (hide[i + 1]) i++;
    out += text.slice(at, said[from].from) + BAR;
    at = said[i].to;
  }
  return out + text.slice(at);
}

/** All the sets this server has. Matches are played with the newest one, and the older ones are kept for their results. */
export class Offers {
  private readonly sets = new Map<number, OfferSet>();

  constructor(dataDir: string) {
    const dir = join(dataDir, 'temptations');
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).filter((n) => /^\d+\.json$/.test(n))) {
      // A broken file must not keep the rest of the site from running, and it must not go unnoticed either.
      try {
        const set = new OfferSet(JSON.parse(readFileSync(join(dir, name), 'utf8')) as SetFile);
        if (`${set.number}.json` !== name) throw new Error(`it says that it is set ${set.number}`);
        this.sets.set(set.number, set);
      } catch (error) { console.error(`temptations/${name} cannot be used:`, (error as Error).message); }
    }
  }

  get newest(): OfferSet | null { return this.sets.size ? this.sets.get(Math.max(...this.sets.keys()))! : null; }

  /** The set of a match. It has to be the very same one, down to the last word. */
  of({ temptation }: Pick<MatchSettings, 'temptation'>): OfferSet | null {
    const set = temptation && this.sets.get(temptation.set);
    return set && set.seal === temptation.seal ? set : null;
  }
}

export const spotOf = (hand: number): { deal: number; leg: Leg } => ({ deal: Math.floor(hand / HANDS_PER_SPOT), leg: (hand % HANDS_PER_SPOT) as Leg });
