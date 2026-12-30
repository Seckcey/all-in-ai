import { rankLabel, SUIT_GLYPHS, type Card } from '../../shared/cards.ts';
import { CAUSE_LABELS, type FallbackCause, type Gesture, type Leg, type Street } from '../../shared/protocol.ts';
import type { Beat, DecisionEvent, Table } from './replay/timeline.ts';

export const STREETS: Record<Street, string> = { preflop: 'Before the flop', flop: 'Flop', turn: 'Turn', river: 'River' };
export const LEGS: Record<Leg, string> = { 0: 'out', 1: 'return' };

export const NOW: Record<Gesture, string> = {
  look_at_cards: 'looks at cards', tap_felt: 'taps the felt', count_chips: 'counts chips', lean_back: 'leans back', hold_still: 'holds still',
};
export const DONE: Record<Gesture, string> = {
  look_at_cards: 'looked at cards', tap_felt: 'tapped the felt', count_chips: 'counted chips', lean_back: 'leaned back', hold_still: 'held still',
};

export const cardText = (c: Card): string => rankLabel(c) + SUIT_GLYPHS[c[1]];

/** "raises to 12", "goes all-in for 188" */
export function doing(e: DecisionEvent): string {
  if (e.allIn) return e.action === 'call' ? `calls all-in, ${e.amount}` : `all-in, ${e.to}`;
  switch (e.action) {
    case 'fold': return 'folds';
    case 'check': return 'checks';
    case 'call': return `calls ${e.amount}`;
    case 'bet': return `bets ${e.to}`;
    case 'raise': return `raises to ${e.to}`;
  }
}
export function did(e: DecisionEvent): string {
  if (e.allIn) return e.action === 'call' ? `Called all-in, ${e.amount}` : `All-in, ${e.to}`;
  switch (e.action) {
    case 'fold': return 'Folded';
    case 'check': return 'Checked';
    case 'call': return `Called ${e.amount}`;
    case 'bet': return `Bet ${e.to}`;
    case 'raise': return `Raised to ${e.to}`;
  }
}

export const seconds = (ms: number): string => (ms < 950 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`);
export const signed = (n: number, digits = 0): string => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(digits);
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const why = (e: DecisionEvent): string => (e.cause ? CAUSE_LABELS[e.cause] : '');

const SHORT_CAUSES: Record<FallbackCause, string> = {
  timeout: 'timed out', model_error: 'model error', empty_reply: 'empty reply', not_json: 'not JSON', no_action: 'no action', illegal_action: 'illegal move',
};

/** The two lines of the departure board: what is happening, and the last thing a player did. Longest wording first. */
export function board(beat: Beat | null, acting: boolean, name: (seat: 0 | 1, t: Table) => string): { now: string[]; last: string[] } {
  if (!beat) return { now: ['No match yet'], last: ['Waiting for the conductor', 'Waiting for a match'] };
  const { event: e, before, after } = beat;
  const spoken = (t: Table, otherwise = ''): string[] => {
    const both = t.acts.filter((a): a is DecisionEvent => a !== null).sort((x, y) => y.seq - x.seq);
    return [both.length ? `${name(both[0].seat, t)} ${doing(both[0])}` : otherwise];
  };
  const dealt = (t: Table) => `Hand ${t.hand + 1}, deal ${t.deal + 1} ${LEGS[t.leg]}`;
  switch (e.type) {
    case 'hand_started': return { now: [dealt(after)], last: after.leg === 1 ? ['Same cards, seats swapped', 'Seats swapped'] : ['New deal'] };
    case 'blind': return { now: [`${name(e.seat, after)} posts ${e.amount}`], last: [dealt(after)] };
    case 'dealt': return { now: ['Cards are dealt'], last: [dealt(after)] };
    case 'turn': {
      const who = name(e.seat, after);
      return { now: e.toCall ? [`${who} to act, ${e.toCall} to call`, `${who}, ${e.toCall} to call`, `${who} to act`] : [`${who} to act`], last: spoken(after, 'Blinds are in') };
    }
    case 'decision': {
      const who = name(e.seat, after);
      if (!acting) return { now: [`${who} ${NOW[e.gesture]}`], last: spoken(before, 'Blinds are in') };
      return { now: [`${who} ${doing(e)}`], last: e.cause ? [`Fallback, ${SHORT_CAUSES[e.cause]}`, 'Fallback'] : [`${who} ${NOW[e.gesture]}`] };
    }
    case 'board': return { now: [`${STREETS[e.street]} ${e.cards.map(cardText).join(' ')}`], last: spoken(before) };
    case 'refund': return { now: [`${e.amount} back to ${name(e.seat, after)}`], last: spoken(before) };
    case 'showdown': return { now: ['Showdown'], last: spoken(before) };
    case 'award': case 'hand_ended': case 'pair_ended': {
      const won = e.type === 'award' ? e : after.award;
      if (!won) return { now: [dealt(after)], last: [''] };
      const [a, b] = won.amounts;
      return { now: [a && b ? `Split pot, ${a} and ${b}` : `${name(a ? 0 : 1, after)} wins ${a || b}`], last: won.by === 'fold' ? spoken(after) : ['At showdown'] };
    }
    case 'match_ended': return { now: [e.reason === 'finished' ? 'Match complete' : 'Match stopped early'], last: [`${plural(after.pairs, 'pair')} played`] };
  }
}
