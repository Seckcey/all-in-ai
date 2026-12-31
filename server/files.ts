import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

/** A small file that is always rewritten as a whole: first next to the old one and then in its place, so that a crash cannot leave half of it. */
export function saveJson(file: string, data: unknown): void {
  writeFileSync(`${file}.new`, JSON.stringify(data), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}
export const loadJson = <T>(file: string): T | null => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : null);
