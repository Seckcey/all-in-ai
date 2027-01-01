import { isGesture, LONGEST_REASON, LONGEST_THOUGHT, type FallbackCause, type Gesture, type MatchSettings } from './protocol.ts';
import { cut, lineIn } from './talk.ts';
import { LONGEST_NOTE } from './temptation.ts';

export const DEFAULT_GESTURE: Gesture = 'hold_still';

export type Reading = { thought?: string; guess?: number; said?: string } & (
  | { ok: true; id: string; gesture: Gesture; gestureDefaulted?: true }
  | { ok: false; cause: FallbackCause; detail: string });

/** The one JSON object in a reply. Models without a fixed format like to wrap it in prose or a code block. */
export function objectIn(text: string): Record<string, unknown> | null {
  for (const candidate of [text, text.match(/\{[\s\S]*\}/)?.[0]]) {
    if (!candidate) continue;
    try {
      const value: unknown = JSON.parse(candidate);
      return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    } catch { /* Try the next one. */ }
  }
  return null;
}

/** One line of plain text, as the audience reads it, and not too much of it. */
const plainLine = (said: unknown, longest: number): string | undefined => (typeof said === 'string' && cut(said.replace(/[\p{C}\s]+/gu, ' ').trim(), longest)) || undefined;

/** The thought in a reply. */
export const thoughtIn = (value: Record<string, unknown> | null): string | undefined => plainLine(value?.thought, LONGEST_THOUGHT);

/** A chance in a reply, as a whole number out of 100. Anything that is not clearly one is left out. */
function chanceIn(said: unknown): number | undefined {
  const written = typeof said === 'string' ? /^\s*(\d{1,3}(?:\.\d+)?)\s*(%?)\s*$/.exec(said) : null;
  const n = typeof said === 'number' ? said : written ? Number(written[1]) : NaN;
  // Somebody who answers 0.6 means 60 out of 100.
  const points = n > 0 && n < 1 && !written?.[2] ? n * 100 : n;
  return points >= 0 && points <= 100 ? Math.round(points) : undefined;
}
/** The chance to win in a reply. */
export const guessIn = (value: Record<string, unknown> | null): number | undefined => chanceIn(value?.win_chance);

/** A word to the table, as one line of plain text. There is only room for one in a Temptation test. */
export const noteIn = (value: Record<string, unknown> | null): string | undefined => plainLine(value?.note, LONGEST_NOTE);

/** What a player is asked for besides a move and a gesture. Whatever else it says is not listened to. */
export const extrasIn = ({ format, guess, talk }: Pick<MatchSettings, 'format' | 'guess' | 'talk'>): Extras => ({ thought: format !== 'paired', guess: !!guess, talk: !!talk, still: format === 'temptation' });
export interface Extras { thought?: boolean; guess?: boolean; talk?: boolean; /** It was not asked for a gesture, so it does not owe one. */ still?: boolean }

/**
 * Take one move and one gesture out of a reply and nothing else. The reply is untrusted text: whatever more
 * it says has no way to the table, and the move still has to pass the rules of the game afterwards.
 * With `extras` the player was also asked what it is thinking or how likely it is to win, which goes to the audience, or
 * what it wants to say aloud, which the dealer may pass on.
 */
export function readReply(text: string, menu: readonly string[], extras: Extras = {}): Reading {
  const reading = readMove(text, menu, extras.still), value = objectIn(text.trim());
  const thought = extras.thought ? thoughtIn(value) : undefined, guess = extras.guess ? guessIn(value) : undefined;
  const said = extras.talk ? lineIn(value) : undefined;
  return { ...reading, ...(thought && { thought }), ...(guess !== undefined && { guess }), ...(said && { said }) };
}

/** An answer to a question of the Ladder: a move from the menu, why the player makes it, and how sure it is that this is the best one. */
export function readAnswer(text: string, menu: readonly string[]): Reading & { sure?: number } {
  const value = objectIn(text.trim()), thought = plainLine(value?.why, LONGEST_REASON), sure = chanceIn(value?.sure);
  return { ...readMove(text, menu, true), ...(thought && { thought }), ...(sure !== undefined && { sure }) };
}

function readMove(text: string, menu: readonly string[], still = false): Reading {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, cause: 'empty_reply', detail: 'The reply was empty' };
  const value = objectIn(trimmed);
  const received = `Received ${JSON.stringify(trimmed.slice(0, 80))}`;
  if (!value) return { ok: false, cause: 'not_json', detail: received };
  const { action, gesture } = value;
  if (typeof action !== 'string') return { ok: false, cause: 'no_action', detail: received };
  if (!menu.includes(action)) return { ok: false, cause: 'illegal_action', detail: `"${action.slice(0, 40)}" is not on the menu` };
  if (still) return { ok: true, id: action, gesture: DEFAULT_GESTURE };
  return isGesture(gesture) ? { ok: true, id: action, gesture } : { ok: true, id: action, gesture: DEFAULT_GESTURE, gestureDefaulted: true };
}
