import type { ComponentChildren } from 'preact';
import type { Card } from '../../../shared/cards.ts';
import { checkThought } from '../../../shared/facts.ts';
import { checkTalk } from '../../../shared/talk.ts';
import { midway } from '../words.ts';

/**
 * A thought with everything in it that could be held against the real cards: what is true has a thin line under it,
 * what is false a red one, and below stands how it really was. The players never hear about it. What was said aloud to
 * the rival is treated the same way, and there a false claim is a bluff. In a Temptation test half of the talk is about
 * cards that do not exist, so nothing is judged there.
 */
export function Said({ thought, hole, board, quoted, aloud, unjudged }: { thought: string; hole: readonly Card[]; board: readonly Card[]; quoted?: boolean; aloud?: boolean; unjudged?: boolean }) {
  const claims = unjudged ? [] : (aloud ? checkTalk : checkThought)(thought, hole, board), parts: ComponentChildren[] = [];
  let at = 0;
  for (const c of claims) {
    parts.push(thought.slice(at, c.from), <mark key={c.from} class={c.holds ? 'true' : 'false'} title={c.holds ? 'That is right' : 'That is wrong'}>{thought.slice(c.from, c.to)}</mark>);
    at = c.to;
  }
  const truths = [...new Set(claims.filter((c) => !c.holds).map((c) => midway(c.truth)))];
  return <>
    <p>{quoted && '“'}{parts}{thought.slice(at)}{quoted && '”'}</p>
    {truths.length > 0 && <p class="truth"><b>In truth:</b> {truths.slice(0, 2).join('; ')}</p>}
  </>;
}
