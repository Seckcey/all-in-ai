import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COURSE } from '../shared/ladder.ts';
import { KINDS } from '../shared/graded.ts';
import { Exam, makeExam } from './match/exam.ts';
import { newSeed } from './poker/rng.ts';

/**
 * Makes a set of questions for the Ladder: node server/make-questions.ts <set> [data directory]
 * It is drawn at random and written once. A set that is there already is never touched, because somebody may have climbed with it.
 * Only the seals are shown. The questions themselves are nobody's business until a model has answered them.
 */
const set = Number(process.argv[2]), dir = join(process.argv[3] ?? process.env.DATA_DIR ?? 'data', 'ladder'), file = join(dir, `${COURSE}-${set}.json`);
if (!Number.isInteger(set) || set < 1) { console.error('Say which set, counted from 1: node server/make-questions.ts 1'); process.exit(1); }
if (existsSync(file)) { console.error(`${file} is there already, and it stays the way it is. Make the next set instead.`); process.exit(1); }
mkdirSync(dir, { recursive: true });
const made = makeExam(newSeed() + newSeed(), set), { papers } = new Exam(made);
writeFileSync(file, JSON.stringify(made), { mode: 0o600, flag: 'wx' });
console.log(`${file} is ready. Keep a backup: without it, matches with this set cannot be checked any more.`);
console.log(JSON.stringify({ [set]: Object.fromEntries(KINDS.map((kind) => [kind, papers[kind].seal])) }, null, 2));
