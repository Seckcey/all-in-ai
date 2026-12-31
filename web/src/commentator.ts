import { signal } from '@preact/signals';
import { pairOf } from '../../shared/players.ts';
import { keep, recall } from './engine/keep.ts';
import { Commentator, nicknames, type Remark } from './replay/commentary.ts';
import { viewer } from './state.ts';

/** Whether this visitor wants the hands explained. */
export const explains = signal(recall('commentator') !== 'off');
/** What the commentator is saying right now. */
export const remark = signal<Remark | null>(null);
/** When it will say the next thing, on the match's line of time. */
export let nextRemark: number | null = null;

const booth = new Commentator();

export function toggleCommentator(): void {
  explains.value = !explains.peek();
  keep('commentator', explains.peek() ? null : 'off');
}

/** Called once for every picture, right after the match has moved on. */
export function comment(aloud: boolean): void {
  const players = viewer.summary.peek()?.settings.players;
  if (!explains.peek() || !players) { remark.value = nextRemark = null; return; }
  const { now, next } = booth.at(viewer.time, {
    timeline: viewer.timeline, names: nicknames(pairOf(players)), open: viewer.peek.peek(), speed: viewer.live.peek() ? 1 : viewer.speed.peek(), aloud,
  }, viewer.leftOut);
  remark.value = now;
  nextRemark = next;
}
