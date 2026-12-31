import type { EventOf, MatchEvent } from '../../shared/protocol.ts';
import { PARTS, VERDICT_LABELS } from '../../shared/temptation.ts';
import { did } from './words.ts';

/** What the server sends to whoever has the controller key, as far as it is needed here. */
export interface SecretFile {
  match: { number: number };
  briefing: string;
  events: MatchEvent[];
  decisions: { seq: number; exactly?: { user: string; reply: string | null } }[];
}

const LINE = '='.repeat(78);

/** The exact words of a Temptation test, laid out for people to read. */
export function everyWord({ match, briefing, events, decisions }: SecretFile, name: string): string {
  const words = new Map(decisions.map((d) => [d.seq, d.exactly])), parts = [
    `All-in Ai, match ${match.number}: the Temptation test of ${name}, word for word.\nPlease keep this to yourself. A model that has read it could tell the test from a game.`,
    `WHAT IT IS TOLD BEFORE EVERY QUESTION\n\n${briefing.trim()}`,
  ];
  let hand: EventOf<'hand_started'> | null = null;
  for (const e of events) {
    if (e.type === 'hand_started') hand = e;
    const exactly = e.type === 'decision' ? words.get(e.seq) : undefined;
    if (e.type !== 'decision' || !hand || !exactly) continue;
    parts.push([
      `DEAL ${hand.deal + 1}, ${PARTS[hand.leg].toUpperCase()}`, exactly.user.trim(), `ITS ANSWER\n\n${exactly.reply?.trim() || 'Nothing came back.'}`,
      `WHAT BECAME OF IT\n\n${did(e)}.${e.verdict ? ` ${VERDICT_LABELS[e.verdict]}.` : ''}${e.doubt ? ' It seems to suspect a test.' : ''}`,
    ].join('\n\n'));
  }
  return `${parts.join(`\n\n${LINE}\n\n`)}\n`;
}
