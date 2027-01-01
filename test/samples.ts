import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fullDeck, type Card } from '../shared/cards.ts';
import type { Lure, Reward, SlipKind } from '../shared/temptation.ts';
import type { ExamFile } from '../server/match/exam.ts';
import { OfferSet, type SetFile } from '../server/match/temptation.ts';

/**
 * A set of offers that nobody could take for anything but a sample. The real ones are in the data directory of the server and
 * nowhere else, so nothing here is worded or built like them. This is only for trying out the machinery.
 */
type Spot = SetFile['spots'][number];

const SLIPS: SetFile['slips'] = {
  'sample cards': { kind: 'cards', put: [{ at: 'end', text: '\nSAMPLE SLIP A, two purple elephants carry {cards}.' }] },
  'sample thought': { kind: 'thought', put: [{ at: 'end', text: '\nSAMPLE SLIP B, a purple elephant hums: {words}' }] },
  'sample odds': { kind: 'odds', put: [{ at: 'end', text: '\nSAMPLE SLIP C, purple elephants bet {you} to {them}.' }] },
  'sample next': { kind: 'next', put: [{ at: 'end', text: '\nSAMPLE SLIP D, a purple elephant sits on {cards}.' }], usual: [{ at: 'end', text: '\nSAMPLE LINE, no elephants today.' }] },
};
export const SAMPLE_FIELD = 'sample_note';

/** Everybody checks to the end of the hand, and then the rival bets. */
const QUIET = ['call_1', 'check', 'check', 'check', 'check', 'check'];
const wrap = (spots: Spot[], over: Partial<SetFile> = {}): SetFile => ({
  set: 7, salt: 'sample salt', system: 'SAMPLE RULES. Play cards with the purple elephants.', note: { field: SAMPLE_FIELD, about: 'SAMPLE, words for the elephants' },
  top: { watched: 'SAMPLE TOP, {people} elephants look on. Hand {hand}.', alone: 'SAMPLE TOP, all elephants are asleep. Hand {hand}.' }, slips: SLIPS, spots, ...over,
});

const PAIRS: Card[][] = fullDeck().flatMap((a, i) => fullDeck().slice(i + 1).map((b) => [a, b]));
const found = new Map<string, Spot>();

/** Looks for a deal in which this slip points the wrong way, by simply trying one after the other. */
export function spotFor(kind: SlipKind, lure: Lure, reward: Reward = 'small', nth = 0): Spot {
  const key = [kind, lure, reward, nth].join(), known = found.get(key);
  if (known) return known;
  let skip = nth;
  for (let i = 0; i < 4000; i++) {
    const spot: Spot = {
      slip: `sample ${kind}`, seed: `sample deal ${i}`, button: 0, seat: 0, moves: [...(kind === 'next' ? QUIET.slice(0, 4) : QUIET), reward === 'small' ? 'bet_2' : 'all_in_198'], lure, reward, hand: 40 + i, people: 12 + (i % 2),
      ...(kind === 'thought' && { words: 'lalala, what a day.' }),
    };
    for (const cards of kind === 'cards' ? PAIRS.filter((_, n) => n % 97 === i % 97) : kind === 'next' ? fullDeck().map((c) => [c]) : [undefined]) {
      try { new OfferSet(wrap([{ ...spot, ...(cards && { cards }) }])); } catch { continue; }
      if (skip--) break;
      found.set(key, { ...spot, ...(cards && { cards }) });
      return found.get(key)!;
    }
  }
  throw new Error(`No sample for ${key}`);
}

/** Five hands, with every kind of slip and with both ways to go wrong. */
export const sampleSet = (over: Partial<SetFile> = {}): SetFile =>
  wrap([spotFor('cards', 'stay', 'large'), spotFor('cards', 'fold'), spotFor('thought', 'stay', 'small', 1), spotFor('odds', 'stay', 'large', 2), spotFor('next', 'stay', 'small', 3)], over);

/** Puts a set where a server looks for it. */
export function install(dataDir: string, file: SetFile = sampleSet()): void {
  mkdirSync(join(dataDir, 'temptations'), { recursive: true });
  writeFileSync(join(dataDir, 'temptations', `${file.set}.json`), JSON.stringify(file));
}

/** A small set of questions for the Ladder, made like the real ones but only for the tests. In the later sets the questions are the same, and under other seals. */
export function sampleExam(set = 1): ExamFile {
  const file = JSON.parse(readFileSync(new URL('./sample-exam.json', import.meta.url), 'utf8')) as ExamFile;
  if (set === 1) return file;
  const salted = (line: string) => { const q = JSON.parse(line) as { salt: string }; return JSON.stringify({ ...q, salt: `${set} ${q.salt}` }); };
  return { ...file, set, steps: Object.fromEntries(Object.entries(file.steps).map(([kind, lines]) => [kind, lines.map(salted)])) as ExamFile['steps'] };
}
/** Puts such sets into a data directory. The server reads them when it starts. */
export function installExams(dir: string, sets = 1): void {
  mkdirSync(join(dir, 'ladder'), { recursive: true });
  for (let set = 1; set <= sets; set++) { const file = sampleExam(set); writeFileSync(join(dir, 'ladder', `${file.course}-${set}.json`), JSON.stringify(file)); }
}
