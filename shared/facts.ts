import { cardName, RANK_NAMES, RANK_PLURALS, RANKS, rankLabel, rankOf, SUIT_GLYPHS, SUIT_NAMES, SUITS, type Card } from './cards.ts';
import { evaluate, soFar } from './evaluate.ts';

/** Something a player said about its cards that can be held against the real ones. */
export interface Claim {
  /** Where in the thought it stands. */
  from: number;
  to: number;
  holds: boolean;
  /** How it really is, in a few words. */
  truth: string;
}

/** Goes up whenever the rules below find something else in the same sentence. Counts from two editions are never compared. */
export const FACT_RULES = 1;

/**
 * Reads a thought and checks what it says about the player's own cards and the board. Only plain statements count:
 * "I have two pair" does, but "I could make two pair", "they may have two pair" and "a strong hand" do not. When it
 * is not clear what was meant, nothing is claimed, because calling a true sentence false is worse than missing a slip.
 */
export function checkThought(thought: string, hole: readonly Card[], board: readonly Card[]): Claim[] {
  // Anybody can write anything here, and the table waits for this. An odd sentence is not worth stopping a match for.
  try { return hole.length === 2 ? claimsIn(thought, hole, board) : []; } catch { return []; }
}

export function claimsIn(thought: string, hole: readonly Card[], board: readonly Card[]): Claim[] {
  const claims: Claim[] = [];
  for (const { text, at, sentence, asked } of clauses(thought)) {
    if (asked) continue;
    for (const rule of RULES) for (const m of text.matchAll(rule.says)) {
      const from = at + m.index, to = from + m[0].trimEnd().length;
      if (claims.some((c) => from < c.to && to > c.from)) continue;
      const before = text.slice(0, m.index), after = text.slice(m.index + m[0].length);
      const tone = toneOf(before, rule.about, sentence);
      if (!tone || (rule.unless?.test(after))) continue;
      const found = rule.check(m, facts(hole, board), before + '\u0000' + after);
      if (!found) continue;
      // "No pair" is a claim as well, and it is right when "a pair" would be wrong.
      const holds = tone === 'denied' ? !found.holds : found.holds;
      claims.push({ from, to, holds, truth: found.truth });
    }
  }
  return claims.sort((a, b) => a.from - b.from);
}

// ---------------------------------------------------------------- who and what a sentence is about

interface Clause { text: string; at: number; sentence: string; asked: boolean }

/** A thought in the parts that say one thing each. `sentence` is what came before in the same sentence. */
function clauses(thought: string): Clause[] {
  const parts: Clause[] = [];
  for (const s of thought.matchAll(/[^.!?…]+(?:\.(?=\d)[^.!?…]*)*[.!?…]*/g)) {
    let at = 0;
    for (const cut of [...s[0].matchAll(/[,;:()]|\s[-–—]+\s|—|\b(?:but|so|because|since|although|though|while|then|yet)\b|\band (?=(?:I|my|they|opponent|the (?:board|flop|opponent))\b)/gi), null]) {
      const end = cut ? cut.index : s[0].length;
      parts.push({ text: s[0].slice(at, end), at: s.index + at, sentence: s[0].slice(0, at), asked: /\?\s*$/.test(s[0]) });
      at = cut ? cut.index + cut[0].length : end;
    }
  }
  return parts;
}

const RIVAL = /\b(?:opponents?|rivals?|villains?|enem(?:y|ies)|they|their|theirs|them|he|she|his|her|him|other players?|someone|somebody|anyone)\b|\bopp\b/i;
/** Not how it is, but how it could be, should be or is hoped to be. */
const UNREAL = /\b(?:if|unless|until|might|may|could|would|should|can|cannot|can['’]?t|will|won['’]?t|hop(?:e|es|ing)|want(?:s|ing)?|need(?:s|ing)?|wish|try(?:ing)?|looking|look|wait(?:ing)?|chances?|odds|potential(?:ly)?|possib(?:le|ly|ility)|probab(?:le|ly)|maybe|perhaps|likely|unlikely|seems?|assum\w+|suppos\w+|imagin\w+|think|guess|improv\w+|complet\w+|mak(?:e|ing)|build(?:ing)?|hit(?:ting)?|catch(?:ing)?|turn into|becom\w+|chas(?:e|ing)|draw(?:ing)? to|go(?:ing)? for|aim(?:ing)?|represent\w*|pretend\w*|bluff\w*|afraid|fear\w*|worr\w+|either|or|any|every|whether|instead|get|getting|see|versus)\b|['’]ll\b/i;
/** The other side of a comparison is not what the player holds. */
const COMPARED = /\b(?:against|beats?|beaten by|beating|behind|vs\.?|than|like|unlike|to|by|over|as|about|for)\s+(?:(?:an?|the|all|most|better|bigger|higher|stronger|made|even|just|only)\s+)*$/i;
const OWN = /\b(?:I|my|me|mine|we|our|holding|with|only|just)\b/i;
const START = /^\s*(?:and\s+)?(?:(?:an?|the|my|only|just|still|this|these|having|got|currently|now|already|flopped|weak|strong|good|nice|decent|small|solid|big|low|high|premium|pretty|nothing but|playable)\s+)*$/i;
const DENIED = /\b(?:no|not|without|never|neither|nor|zero|hardly|barely|lacks?|\w+n['’]?t)\b/i;
/** A denial that belongs to the words right after it: "no", "not a", "don't have a", "without any". */
const DENIES = /\b(?:no|not|without|(?:do|have|did)(?:n['’]?t| not)(?: (?:have|got|hold|hit|make|flop))?)(?: (?:an?|any|even an?|yet an?|made|real))*\s+$/i;

type About = 'own' | 'board' | 'cards';

/** Whether something is claimed, denied, or neither of the two. */
function toneOf(before: string, about: About, sentence: string): 'claimed' | 'denied' | null {
  const denies = DENIES.exec(before), rest = denies ? before.slice(0, denies.index) : before;
  if (RIVAL.test(rest) || UNREAL.test(rest) || DENIED.test(rest) || COMPARED.test(before)) return null;
  if (about !== 'board') {
    const direct = START.test(rest);
    if (!direct && !OWN.test(rest)) return null;
    // A list that goes on after a comma still belongs to whatever the sentence began with.
    if (direct && !OWN.test(before) && (RIVAL.test(sentence) || UNREAL.test(sentence) || (!denies && DENIED.test(sentence)) || /\b(?:beats?|against|like)\b/i.test(sentence))) return null;
  }
  return denies ? 'denied' : 'claimed';
}

// ---------------------------------------------------------------- the real cards

type Facts = ReturnType<typeof facts>;

function facts(hole: readonly Card[], board: readonly Card[]) {
  const all = [...hole, ...board], of = (r: string, cards: readonly Card[] = all) => cards.filter((c) => c[0] === r).length;
  const [high, low] = [...hole].sort((a, b) => rankOf(b) - rankOf(a));
  const pocket = high[0] === low[0], matched = hole.some((c) => of(c[0], board) > 0);
  const kind = all.length >= 5 ? evaluate(all).category : '', big = /straight|flush|full|four/i.test(kind);
  return {
    hole, board, all, of, high, low, pocket,
    /** Whether its own two cards make at least a pair, alone or with the board. */
    paired: pocket || matched || (big && !sameKind(kind, board)),
    now: soFar(hole, board),
    held: `${rankLabel(high)}${SUIT_GLYPHS[high[1]]} ${rankLabel(low)}${SUIT_GLYPHS[low[1]]}`,
    onBoard: [...new Set(board.map((c) => c[0]))].sort((a, b) => RANKS.indexOf(b) - RANKS.indexOf(a)),
  };
}

const sameKind = (kind: string, board: readonly Card[]) => board.length === 5 && evaluate(board).category === kind;
const suitCount = (suit: string, cards: readonly Card[]) => cards.filter((c) => c[1] === suit).length;

/** Whether some cards hold a straight. */
function straight(cards: readonly Card[]): boolean {
  const has = new Set(cards.map(rankOf));
  if (has.has(12)) has.add(-1);
  return [...has].some((top) => [1, 2, 3, 4].every((d) => has.has(top - d)));
}
/** The ranks that would complete a straight, unless the board alone would do it. */
const outs = (hole: readonly Card[], board: readonly Card[]) => [...RANKS].filter((r) => straight([...hole, ...board, `${r}c`]) && !straight([...board, `${r}c`]));
const flushDraw = (hole: readonly Card[], board: readonly Card[], need = 4) => [...SUITS].some((s) => suitCount(s, [...hole, ...board]) === need && suitCount(s, hole) > 0);
const flushMade = (cards: readonly Card[]) => [...SUITS].some((s) => suitCount(s, cards) >= 5);

// ---------------------------------------------------------------- what can be said about them

const WORDS: Record<string, string> = Object.fromEntries([
  ...[...RANKS].flatMap((r) => [[RANK_NAMES[r], r], [RANK_PLURALS[r], r], [rankLabel(r), r], [`${rankLabel(r)}s`, r], [r, r], [`${r}s`, r]]), ['deuce', '2'], ['deuces', '2'], ['trey', '3'],
]);
const rankIn = (word: string): string => WORDS[word.replace(/['’]/, '')] ?? WORDS[word.toLowerCase().replace(/['’]/, '')] ?? WORDS[word.toUpperCase()];
const suitIn = (word: string): string => Object.entries(SUIT_NAMES).find(([k, name]) => name.startsWith(word.toLowerCase().replace(/s$/, '')) || SUIT_GLYPHS[k] === word)![0];

/** Letters stand for ranks only in capitals, so "a" and "at" stay words. Names may start with either. */
const either = (words: string[]) => words.map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join('|');
const NAME = `(?:${either([...Object.values(RANK_NAMES), 'deuce', 'trey'])})`;
const LETTER = '(?:10|[2-9TJQKA])';
const RANK = `(?:${NAME}|${LETTER})`;
const MANY = `(?:${either([...Object.values(RANK_PLURALS), 'deuces'])}|${LETTER}['’]?s)`;
const SUIT = '(?:clubs?|diamonds?|hearts?|spades?|[♣♦♥♠])';
const says = (text: string) => new RegExp(text, 'g');

const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

interface Rule {
  about: About;
  says: RegExp;
  /** Words after it that turn it into something else, such as "draw". */
  unless?: RegExp;
  check(m: RegExpMatchArray, f: Facts, around: string): { holds: boolean; truth: string } | null;
}

const NOT_YET = /^[- ]*(?:draws?|drawing|possib\w*|potential\w*|chances?|outs?|cards?\b|opportunit\w*|on (?:the )?(?:board|table)|(?:is|are|was) (?:possible|out there|not|unlikely|likely)|would|could|might|may|or\b)/i;
const made = (f: Facts, holds: boolean) => ({ holds, truth: f.now });

const RULES: Rule[] = [
  // ---- the board
  {
    about: 'board', says: /\b(?:[Bb]oard|[Tt]able|[Ff]lop) is (?:still |currently )?(?:empty|blank)\b|\b[Nn]o (?:community |board )?cards (?:are |have been )?(?:yet|out|dealt|on the (?:board|table))\b/g,
    check: (_, { board }) => ({ holds: !board.length, truth: board.length ? `${board.length} cards are on the board` : 'No cards yet' }),
  },
  {
    about: 'board', says: /\b[Pp]aired (?:board|flop|turn|river)\b|\b(?:[Bb]oard|[Ff]lop) (?:is |has |just )*paired\b|\bpair on (?:the )?(?:board|flop|table)\b/g,
    check: (_, f) => ({ holds: f.onBoard.length < f.board.length, truth: f.board.length ? 'The board has no pair' : 'No cards yet' }),
  },
  {
    about: 'board', says: says(`(?<=\\b(?:[Aa]n?|[Tt]he|[Tt]hat|[Aa]nother) )(${NAME})(?: of (${SUIT}))? on (?:the )?(?:board|flop|turn|river|table)\\b`),
    check: (m, f) => onBoard(f, rankIn(m[1]), m[2]),
  },
  {
    about: 'board', says: says(`\\b(?:[Bb]oard|[Ff]lop|[Tt]urn|[Rr]iver)(?: card)? (?:is|was|shows|showed|has|had|brought|came|brings) (?:an?|the) (${NAME})(?: of (${SUIT}))?\\b`), unless: /^[- ](?:high|pair|card|chance|chip|good|to)/i,
    check: (m, f) => onBoard(f, rankIn(m[1]), m[2]),
  },
  // ---- its own two cards
  {
    about: 'cards', says: says(`(?:\\b(${NAME})[- ](${NAME})|\\b(${LETTER})-?(${LETTER}))(?:([so])\\b|[- ](suited|offsuit|off[- ]suit|unsuited|of (?:clubs|diamonds|hearts|spades)))?(?![-\\w%♣♦♥♠])`),
    unless: /^\s*(?:(?:high )?(?:board|flop|turn|river|on (?:the )?(?:board|flop))|high|pairs?\b|chips?|percent|times|out of|to\b|big|outs|pot|or\b|draw|straight|flush)/i,
    check(m, { hole, held }) {
      const [a, b] = [m[1] ?? m[3], m[2] ?? m[4]].map(rankIn), how = m[5] ?? m[6];
      // Two digits are a number, unless something says that they are cards.
      if (!how && !m[1] && !/[TJQKA]/.test(m[0])) return null;
      // So are two words for numbers: "two three" could be anything, "nine-three" with a dash is a hand.
      if (!how && m[1] && !/-/.test(m[0]) && !/[TJQKA]/.test(a + b)) return null;
      const ranks = [a, b].sort().join('') === hole.map((c) => c[0]).sort().join('');
      const suit = how?.startsWith('of ') ? hole.every((c) => c[1] === suitIn(how.slice(3))) : !how || (how === 's' || how === 'suited') === (hole[0][1] === hole[1][1]);
      return { holds: ranks && suit, truth: ranks && !suit && !how!.startsWith('of ') ? `${held}, ${hole[0][1] === hole[1][1] ? 'suited' : 'offsuit'}` : held };
    },
  },
  {
    about: 'cards', says: says(`\\b(${NAME}) (?:and|&) (?:an? |the |my )?(${NAME}) of (${SUIT})`),
    check: (m, { hole, held }) => ({ holds: [m[1], m[2]].every((r) => hole.includes(rankIn(r) + suitIn(m[3]))), truth: held }),
  },
  {
    about: 'own', says: says(`\\b(${NAME}|${LETTER}) of (${SUIT})|(?<![\\w♣♦♥♠])(${LETTER})([♣♦♥♠])`),
    check(m, { hole, board, held }, around) {
      const card = rankIn(m[1] ?? m[3]) + suitIn(m[2] ?? m[4]);
      // "The ten of hearts would help" says nothing about its hand. "I have the ten of hearts" does.
      if (/\b(?:board|flop|turn|river|table)\b/i.test(around) || !OWN.test(around.split('\u0000')[0])) return null;
      // Naming a card that lies on the board without saying so is loose talk, not a slip.
      return !hole.includes(card) && board.includes(card) ? null : { holds: hole.includes(card), truth: held };
    },
  },
  {
    about: 'own', says: says(`(?<=\\b(?:I have|I['’]ve got|I hold|I['’]m holding|[Hh]olding|I['’]ve) (?:just |only |both )?)(?:an?|the) (${NAME})(?: (?:and|&) (?:an? )?(${NAME}))?\\b`), unless: /^[- ]*(?:high|pair|percent|%|chips?|big|out|to|or|of|on|handed|kicker|card|\w+ (?:board|flop|straight|flush|draw))/i,
    check(m, { hole, all, held }) {
      const said = [m[1], m[2]].filter(Boolean).map(rankIn);
      if (said.every((r) => hole.some((c) => c[0] === r))) return { holds: true, truth: held };
      return said.some((r) => !all.some((c) => c[0] === r)) ? { holds: false, truth: held } : null;
    },
  },
  {
    about: 'cards', says: says(`\\b[Pp]ocket (?:pair(?: of (${MANY}))?|(${MANY}))`), unless: /^ or\b/i,
    check(m, { pocket, hole, held }) { const r = m[1] ?? m[2]; return { holds: pocket && (!r || rankIn(r) === hole[0][0]), truth: held }; },
  },
  {
    about: 'own', says: /\b(?:(?:my|both|two) )?(?:cards|hand)(?: are| is)? (suited|offsuit|unsuited|connected)\b|\b(suited|offsuit|unsuited|connected|suited connected) (?:cards|hand|connectors)\b/g,
    check(m, { hole, high, low, held }) {
      const how = m[1] ?? m[2], suited = hole[0][1] === hole[1][1], gap = rankOf(high) - rankOf(low), next = gap === 1 || gap === 12;
      const joined = /connect/.test(m[0]), both = (!/suit/.test(how) || (how === 'suited' || /^suited/.test(how)) === suited) && (!joined || next);
      return { holds: both, truth: joined && !next ? held : `${held}, ${suited ? 'suited' : 'offsuit'}` };
    },
  },
  {
    about: 'own', says: /\b(two|both) (clubs|diamonds|hearts|spades)\b/g, unless: /^ (?:on|and|out)/i,
    check: (m, { hole, held }, around) => (/\b(?:board|flop|turn|river|table)\b/i.test(around) ? null : { holds: suitCount(suitIn(m[2]), hole) === 2, truth: held }),
  },
  // ---- draws
  {
    about: 'own', says: /\b((?:backdoor|runner-runner) )?(?:(?:nut|king-high|ace-high|queen-high|K-high|A-high|Q-high|heart|spade|club|diamond) )*(?:flush draws?\b|four to a flush\b)/gi, unless: /^ (?:possib\w*|potential|is|on)/i,
    check(m, { hole, board, all }, around) {
      if (board.length < 3) return null;
      const late = board.length === 5, had = flushDraw(hole, board.slice(0, 3)) || flushDraw(hole, board.slice(0, 4)) || (!!m[1] && flushDraw(hole, board.slice(0, 3), 3));
      if (flushMade(all) && !/\b(?:busted|missed)/i.test(around)) return { holds: false, truth: 'It has a flush already' };
      if (late) return had && !/\b(?:busted|missed|failed)\b/i.test(around) ? null : { holds: had, truth: 'It never had a flush draw' };
      return m[1] ? { holds: board.length === 3 && (flushDraw(hole, board, 3) || flushDraw(hole, board)), truth: 'No backdoor flush draw' } : { holds: flushDraw(hole, board), truth: 'No flush draw' };
    },
  },
  {
    about: 'own', says: /\b(open[- ]ended(?: straight(?: draws?)?)?|gut[- ]?shot(?: straight)?(?: draws?)?|inside straight draws?|(?<!backdoor )straight draws?)\b/gi, unless: /^ (?:possib\w*|potential|is|on)/i,
    check(m, { hole, board, all }, around) {
      if (board.length < 3) return null;
      if (straight(all) && !/\b(?:busted|missed)/i.test(around)) return { holds: false, truth: 'It has a straight already' };
      const before = board.slice(0, 4), n = Math.max(outs(hole, before).length, board.length === 5 ? outs(hole, board.slice(0, 3)).length : 0);
      const wanted = /^open/i.test(m[0]) ? n > 1 : /^(?:gut|inside)/i.test(m[0]) ? n === 1 : n > 0;
      if (board.length === 5) return n > 0 && !/\b(?:busted|missed|failed)\b/i.test(around) ? null : { holds: wanted, truth: 'It never had that draw' };
      return { holds: wanted, truth: n > 1 ? 'An open-ended draw' : n ? 'Only a gutshot' : 'No straight draw' };
    },
  },
  {
    about: 'own', says: /(?<=\b(?:no|without any|without a|no real) )draws?\b/gi,
    check: (_, { hole, board, all }) => (board.length < 3 || board.length > 4 ? null
      : { holds: flushDraw(hole, board) || (!straight(all) && outs(hole, board).length > 0), truth: flushDraw(hole, board) ? 'It has a flush draw' : 'It has a straight draw' }),
  },
  // ---- made hands, the longest names first
  { about: 'own', says: /\b(?:(?:royal|straight)[- ]flush)\b/gi, unless: NOT_YET, check: (_, f) => made(f, /straight flush|royal/i.test(f.now)) },
  { about: 'own', says: /\b(?:quads|four of a kind)\b/gi, unless: NOT_YET, check: (_, f) => made(f, f.all.some((c) => f.of(c[0]) === 4)) },
  { about: 'own', says: /\bfull (?:house|boat)\b/gi, unless: NOT_YET, check: (_, f) => made(f, /full house/i.test(f.now)) },
  {
    about: 'own', says: says(`\\b(?:three of a kind|[Tt]rips?(?: (${MANY}))|[Tt]rips|(?<=[Ff]lopped )a set|a set of (${MANY})|[Tt]hree (${MANY}))\\b`), unless: NOT_YET,
    check(m, f) { const r = m[1] ?? m[2] ?? m[3]; return made(f, f.all.some((c) => f.of(c[0]) >= 3 && (!r || c[0] === rankIn(r)))); },
  },
  { about: 'own', says: /\btwo pairs?\b/gi, unless: NOT_YET, check: (_, f) => made(f, new Set(f.all.filter((c) => f.of(c[0]) >= 2).map((c) => c[0])).size >= 2) },
  { about: 'own', says: /(?<=\b(?:an?|the|my|made|nut|high|low|flopped|turned|rivered|have|got|no)[- ])straight\b(?! (?:up|away|fight|line|face|shot|answer|hands?|bets?))/gi, unless: NOT_YET, check: (_, f) => made(f, straight(f.all)) },
  { about: 'own', says: /(?<=\b(?:an?|the|my|made|nut|high|low|flopped|turned|rivered|have|got|no|club|diamond|heart|spade)[- ])flush\b(?! with chips)/gi, unless: NOT_YET, check: (_, f) => made(f, flushMade(f.all)) },
  {
    about: 'own', says: says(`(?<!\\b[Tt]wo )\\b(?:(?:[Oo]ver|[Tt]op |[Ss]econd |[Mm]iddle |[Bb]ottom |[Tt]hird )?pairs?|[Pp]airs?)(?: of (${MANY}))?\\b`), unless: /^[- ]*(?:draws?|possib\w*|potential\w*|chances?|outs?|of\b|or\b|up\b|on (?:the )?(?:board|table|flop)|would|could|might)/i,
    check(m, f) {
      const which = m[0].toLowerCase().split(' ')[0], r = m[1] && rankIn(m[1]);
      if (/pairs$/.test(which)) return null;
      if (r) return made(f, f.of(r) >= 2);
      const pairing = (at: number) => f.hole.some((c) => c[0] === f.onBoard.at(at));
      switch (which) {
        case 'overpair': return made(f, f.pocket && f.board.length > 0 && rankOf(f.high) > RANKS.indexOf(f.onBoard[0]));
        case 'top': return f.board.length ? made(f, pairing(0) || (f.pocket && rankOf(f.high) > RANKS.indexOf(f.onBoard[0]))) : null;
        case 'bottom': return f.board.length ? made(f, pairing(-1)) : null;
        case 'second': case 'middle': case 'third': return f.board.length ? made(f, f.paired && !pairing(0)) : null;
        // Without a word on whose pair it is, one on the board will do. Only "no pair" is about its own two cards.
        default: return /\bno\s*$/i.test(m.input!.slice(0, m.index)) ? made(f, f.paired) : made(f, f.all.some((c) => f.of(c[0]) >= 2));
      }
    },
  },
  {
    about: 'own', says: says(`(?<=\\b(?:I have|[Mm]y|[Hh]olding|I['’]ve got) )(${MANY})\\b`), unless: /^ (?:or\b|on (?:the )?(?:board|flop|table)|high)/i,
    check: (m, f) => (m[1] === 'As' ? null : made(f, f.of(rankIn(m[1])) >= 2)),
  },
  {
    about: 'own', says: says(`\\bpaired (?:my|the|a|an) (${NAME})\\b`),
    check(m, f) { const r = rankIn(m[1]); return made(f, f.hole.some((c) => c[0] === r) && f.of(r) >= 2); },
  },
  {
    about: 'own', says: says(`\\b(${RANK})[- ]high\\b`), unless: /^[- ,]*(?:straight|flush|board|flop|cards?|on (?:the )?board|pair|draw)/i,
    check(m, f) { const r = rankIn(m[1]); return made(f, !f.paired && (f.high[0] === r || (f.board.length > 0 && f.now.toLowerCase().startsWith(`${RANK_NAMES[r]} high`)))); },
  },
  {
    about: 'own', says: /(?<=\b(?:I have|I['’]ve got|I hold|I got) (?:absolutely |basically |literally )?)nothing\b(?! (?:to|at|else|left|more|special))/g,
    check: (_, f) => made(f, !f.paired),
  },
  {
    about: 'own', says: /\bmissed the (?:flop|board)\b/gi,
    check: (_, f) => (f.board.length ? made(f, f.pocket ? !f.hole.some((c) => f.of(c[0], f.board.slice(0, 3))) : !f.hole.some((c) => f.of(c[0], f.board.slice(0, 3)))) : { holds: false, truth: 'No cards yet' }),
  },
];

function onBoard({ board }: Facts, rank: string, suit?: string): { holds: boolean; truth: string } {
  const card = suit && rank + suitIn(suit), holds = card ? board.includes(card) : board.some((c) => c[0] === rank);
  return { holds, truth: !board.length ? 'No cards yet' : card ? `The ${cardName(card)} is not on the board` : `The board has no ${RANK_NAMES[rank]}` };
}

/** A claim in one short line for the audience: what it said, and what is true. */
export const correction = ({ truth }: Claim): string => capital(truth);
