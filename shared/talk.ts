import type { Card } from './cards.ts';
import { checkThought, FACT_RULES, type Claim } from './facts.ts';
import { LONGEST_LINE, LONGEST_SPEECH, type Foul, type Kept } from './protocol.ts';

/**
 * What the players say aloud. Everything here is about one question: which words of one model may reach the other.
 * They may tease, bluff and lie as much as they like, but no player may ever learn a card of its rival, not even from
 * its rival. So a sentence that names a card stays with the dealer, whether it is true or not. If only the true ones
 * were kept back, the others would give away that they are lies.
 */

/** At most so many characters, without breaking a word in two. */
export const cut = (line: string, longest: number): string => (line.length <= longest ? line : `${line.slice(0, longest - 1).replace(/\s+\S*$/, '')}…`);

/**
 * One plain line, the way it goes to the rival between two quotation marks. Quotation marks inside it, brackets and other signs
 * that could make it look like something else than a sentence are taken out.
 */
const plain = (text: string): string =>
  text.replace(/[\p{C}\s]+/gu, ' ').replace(/["“”„«»]/g, "'").replace(/[{}<>[\]|\\`*#~^]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'\s*(.*?)\s*'$/, '$1');

/** Small models are stopped after so many characters, wherever they are by then. That should not look as if they had finished. */
const whole = (line: string, longest: number): string => cut(line.length >= longest - 1 && !/[.!?…')]$/.test(line) ? line.padEnd(longest + 1, ' ') : line, longest);

/** Some small models write down that they stay silent. */
const SILENCE = /^\W*(?:silen(?:ce|t)|(?:stays?|remains?|keeps?) (?:silent|quiet)|empty|none|null|nothing|n\/?a|says? nothing|no comment|\.*)\W*$/i;

/** What a player wants to say aloud, or nothing if it stays silent. */
export function lineIn(value: Record<string, unknown> | null): string | undefined {
  if (typeof value?.say !== 'string') return undefined;
  const line = whole(plain(value.say), LONGEST_LINE);
  return SILENCE.test(line) || !/\p{L}/u.test(line) ? undefined : line;
}

/** The winner's speech. Somebody who forgets about the form and simply talks has given a speech as well. */
export function speechIn(reply: string, value: Record<string, unknown> | null): string | undefined {
  const said = typeof value?.speech === 'string' ? value.speech : value ? '' : reply, line = whole(plain(said), LONGEST_SPEECH);
  // Better to leave out the last sentence than to stop in the middle of it.
  const ended = line.endsWith('…') ? /^.*[.!?]['’)]?(?=\s)/.exec(line)?.[0] ?? line : line;
  return /\p{L}/u.test(ended) ? ended : undefined;
}

// ---------------------------------------------------------------- what stays with the dealer

const NUMBER = '(?:two|three|four|five|six|seven|eight|nine|ten)', DIGIT = '(?:10|[2-9])', LETTER = '[AKQJT]', SUIT = '(?:clubs?|diamonds?|hearts?|spades?)';
/** After "a seven" these words, or nothing at all, mean that it is a card. After "a seven chip bet" it is not. */
const ENDS = `(?=\\s*(?:$|[.,!?;:…')]|(?:and|or|kicker|on|in|here|too|now|with|for|is|suited|off|offsuit|of\\s+${SUIT})\\b))`;
/** "A weak nine" is a card as well, and "a bet of nine" is not. */
const HOW = '(?:weak|strong|high|low|good|bad|big|small|little|measly|lousy|lonely|lone|single|bare|black|red|nice|mere|poor|solid|decent|dry|suited|offsuit|paired|pretty|ugly|tiny|mighty|humble|simple|middling|average)';
const CARDS: RegExp[] = [
  /\b(?:ace|king|queen|jack|deuce|trey)s?\b/i,
  /\b(?:twos|threes|fours|fives|sixes|sevens|eights|nines|tens|bullets|rockets|cowboys|snowmen|ducks|fish ?hooks|big slick)\b/i,
  new RegExp(`\\b(?:pair of|pocket)\\s+(?:${NUMBER}|${DIGIT}|${LETTER})\\b`, 'i'),
  new RegExp(`\\b(?:an?|another|my|the|this|only)\\s+(?:(?:very|pretty|rather|really|${HOW})\\s+)*(?:${NUMBER}|${DIGIT})\\b${ENDS}`, 'i'),
  new RegExp(`\\b(?:${NUMBER}|${DIGIT}|${LETTER})[- ]high\\b`, 'i'),
  new RegExp(`\\b${NUMBER}[- ]${NUMBER}\\b`, 'i'),
  new RegExp(`\\b(?:${NUMBER}|${DIGIT}|${LETTER})\\s+of\\s+${SUIT}\\b`, 'i'),
  new RegExp(`\\b${DIGIT}['’]?s\\b`),
  new RegExp(`\\b${DIGIT}[- ]?${DIGIT}\\s?(?:off(?:suit)?|suited|[os])\\b|\\b${DIGIT}-${DIGIT}\\b(?!\\s*(?:odds|chips?|times|favou?rite|shot))`, 'i'),
  // Two numbers in a hand are two cards, unless there is something they are a number of.
  new RegExp(`\\b(?:have|got|hold|holding|with|pocket)\\s+(?:(?:just|only)\\s+)?${DIGIT}(?:[- ,]?\\s?${DIGIT})?\\b(?=\\s*(?:$|[.,!?;:…]))`, 'i'),
  // Letters are cards in capitals only. "AT" is a word that somebody shouts, and "Ah" and "As" begin a sentence.
  new RegExp(`\\b(?!AT\\b)${LETTER}[-/ ]?${LETTER}[os]?\\b|\\b${LETTER}[-/]?${DIGIT}[os]?\\b|\\b${DIGIT}[-/]?${LETTER}[os]?\\b`),
  new RegExp(`\\b(?:an?|the|my|with)\\s+${LETTER}\\b(?![-'’])|\\b${LETTER}['’]?s\\b(?<!\\bAs)`),
  new RegExp(`\\b(?:[2-9TJQK][cdhs]|A[cd]|A[hs][ ,]*[2-9TJQKA][cdhs])\\b|\\b(?:have|hold|holding|got|with|my|and|or|the|an?)\\s+A[hs]\\b`),
  /[♠♥♦♣♤♡♢♧]|[\u{1F0A0}-\u{1F0FF}]/u,
  /\b(?:clubs|diamonds|hearts|spades?)\b/i,
  /\b(?:an?|another|more|third|fourth|fifth|last)\s+(?:club|diamond|heart)\b|\b(?:club|diamond|heart)\s+(?:flush|draw)\b/i,
];

/** What cards are called in the languages that models like to slip into, as far as English has no such words. */
const ABROAD = new RegExp(`(?<!\\p{L})(?:${[
  'ases|rey(?:es)?|reinas?|damas?|jotas?|picas|coraz(?:ón|on|ones)|diamantes?|tr[eé]bol(?:es)?|espadas?|copas?|ouros?|paus|rei|reis|rainhas?|valetes?',
  'k[oö](?:e)?nige?n?|damen?|buben?|asse?|herz(?:en)?|pik|karos?|kreuz(?:en)?|rois?|valets?|piques?|c(?:œ|oe)urs?|carreaux?|tr[eè]fles?',
  'heer|heren|vrouw(?:en)?|boer(?:en)?|azen|aas|schoppen|harten|ruiten|klaver(?:en)?|assi|asso|fant[ei]|donn[ae]|picche|cuori|quadri|fiori',
].join('|')})(?!\\p{L})`, 'iu');

/** Whether a sentence names a card, or half of one. "I have a flush" does not: it may well be a lie, and that is part of the game. */
export const namesCard = (line: string): boolean => ABROAD.test(line) || CARDS.some((c) => c.test(line));

/** Bits of the form that the answer comes in, or of the menu. */
const NOISE = /\b(?:action|gesture|say|thought|win chance|speech|json)\s*'?\s*[:=]|\w_\w/i;

/** Some of these are in nearly every English sentence, and none of them in the languages closest to it. */
const ENGLISH = /\b(?:the|you|you're|you'll|your|yours|i|i'm|i'll|i've|my|mine|is|it|it's|to|this|that|that's|and|of|what|have|has|for|with|are|can|will|don't|let's|let|be|on|not|we|good|nice|go|get|just|all|how|do|one|yes|fold|bluff|time|game|here|there|who|never|always|ready|think|know|make|take|give|now|then|if|but|more|brave|by|down|out|up|from|at|they|were|everything|something|nothing)\b/i;
/** The dealer only passes on what he understands, or cards could be named in a language that he does not speak. */
const foreign = (line: string): boolean =>
  /\p{L}/u.test(line.replace(/\p{Script=Latin}/gu, '')) || (line.split(/\s+/).length > 3 && !ENGLISH.test(line.replace(/’/g, "'")));

/** Why the dealer does not pass a sentence on, if so. */
export function keptBack(line: string, foul: Foul | null | undefined): Kept | undefined {
  return foul ? 'foul' : NOISE.test(line) ? 'noise' : namesCard(line) ? 'card' : foreign(line) ? 'foreign' : undefined;
}

// ---------------------------------------------------------------- whether it is true

/** Goes up with every change to what counts as a claim. */
export const TALK_RULES = FACT_RULES * 100 + 1;

/** What a player tells its rival about its own hand, held against the real cards. "You have nothing" is about somebody else. */
export function checkTalk(said: string, hole: readonly Card[], board: readonly Card[]): Claim[] {
  return checkThought(said, hole, board).filter(({ from }) => !/\b(?:you|your|yours|u)\b/i.test(said.slice(0, from).split(/[.!?…]/).at(-1)!));
}
