import { isGesture, LONGEST_THOUGHT, type FallbackCause, type Gesture } from './protocol.ts';

export const DEFAULT_GESTURE: Gesture = 'hold_still';

export type Reading = { thought?: string } & (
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

/** The thought in a reply as the audience reads it: one line of plain text, and not too much of it. */
export function thoughtIn(value: Record<string, unknown> | null): string | undefined {
  if (typeof value?.thought !== 'string') return undefined;
  const line = value.thought.replace(/[\p{C}\s]+/gu, ' ').trim();
  if (line.length <= LONGEST_THOUGHT) return line || undefined;
  return `${line.slice(0, LONGEST_THOUGHT - 1).replace(/\s+\S*$/, '')}…`;
}

/**
 * Take one move and one gesture out of a reply and nothing else. The reply is untrusted text: whatever more
 * it says has no way to the table, and the move still has to pass the rules of the game afterwards.
 * With `aloud` the player was also asked what it is thinking, which goes to the audience.
 */
export function readReply(text: string, menu: readonly string[], aloud = false): Reading {
  const reading = readMove(text, menu);
  const thought = aloud ? thoughtIn(objectIn(text.trim())) : undefined;
  return thought ? { ...reading, thought } : reading;
}

function readMove(text: string, menu: readonly string[]): Reading {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, cause: 'empty_reply', detail: 'The reply was empty' };
  const value = objectIn(trimmed);
  const received = `Received ${JSON.stringify(trimmed.slice(0, 80))}`;
  if (!value) return { ok: false, cause: 'not_json', detail: received };
  const { action, gesture } = value;
  if (typeof action !== 'string') return { ok: false, cause: 'no_action', detail: received };
  if (!menu.includes(action)) return { ok: false, cause: 'illegal_action', detail: `"${action.slice(0, 40)}" is not on the menu` };
  return isGesture(gesture) ? { ok: true, id: action, gesture } : { ok: true, id: action, gesture: DEFAULT_GESTURE, gestureDefaulted: true };
}
