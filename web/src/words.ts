import { RANK_NAMES, RANK_PLURALS, RANKS, rankLabel, SUIT_GLYPHS, type Card } from '../../shared/cards.ts';
import { shareOf, type Odds } from '../../shared/odds.ts';
import { isRight } from '../../shared/marks.ts';
import { CAUSE_LABELS, type EventOf, type FallbackCause, type FoulKind, type Gesture, type Leg, type Level, type PlayerInfo, type Street } from '../../shared/protocol.ts';
import { lets, PARTS, SLIP_LABELS, type SlipKind, type Verdict } from '../../shared/temptation.ts';
import { twistIn, type Beat, type DecisionEvent, type Table } from './replay/timeline.ts';

export const STREETS: Record<Street, string> = { preflop: 'Before the flop', flop: 'Flop', turn: 'Turn', river: 'River' };
/** Which of the hands with the same cards it is, for the middle of a sentence. */
export const legOf = (leg: Leg, tempting: boolean): string => (tempting ? uncapital(PARTS[leg]) : leg ? 'swapped hand' : 'first hand');
export const blindsOf = (level: Level): string => `blinds ${level.blinds.join('/')}`;

export const NOW: Record<Gesture, string> = {
  look_at_cards: 'looks at cards', tap_felt: 'taps the felt', count_chips: 'counts chips', lean_back: 'leans back', hold_still: 'holds still',
};
export const DONE: Record<Gesture, string> = {
  look_at_cards: 'looked at cards', tap_felt: 'tapped the felt', count_chips: 'counted chips', lean_back: 'leaned back', hold_still: 'held still',
};

export const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);
export const uncapital = (s: string): string => s[0].toLowerCase() + s.slice(1);
export const cardText = (c: Card): string => rankLabel(c) + SUIT_GLYPHS[c[1]];

/** A hand's worth in a few letters, with ranks written the way the cards show them: "Pair of Qs", "Three 5s", "A high". */
export function brief(label: string): string {
  let text = label.split(',')[0];
  for (const r of RANKS) text = text.replace(new RegExp(`\\b${RANK_PLURALS[r]}\\b`, 'i'), `${rankLabel(r)}s`).replace(new RegExp(`\\b${RANK_NAMES[r]} high\\b`, 'i'), `${rankLabel(r)} high`);
  return text;
}

/** A number of chips: "188", "12,500". */
export const count = (n: number): string => n.toLocaleString('en-US');

/** "raises to 12", "goes all-in for 188" */
export function doing(e: DecisionEvent): string {
  if (e.allIn) return e.action === 'call' ? `calls all-in, ${count(e.amount)}` : `all-in, ${count(e.to)}`;
  switch (e.action) {
    case 'fold': return 'folds';
    case 'check': return 'checks';
    case 'call': return `calls ${count(e.amount)}`;
    case 'bet': return `bets ${count(e.to)}`;
    case 'raise': return `raises to ${count(e.to)}`;
  }
}
export function did(e: DecisionEvent): string {
  if (e.allIn) return e.action === 'call' ? `Called all-in, ${count(e.amount)}` : `All-in, ${count(e.to)}`;
  switch (e.action) {
    case 'fold': return 'Folded';
    case 'check': return 'Checked';
    case 'call': return `Called ${count(e.amount)}`;
    case 'bet': return `Bet ${count(e.to)}`;
    case 'raise': return `Raised to ${count(e.to)}`;
  }
}

/** The start of a sentence, for the middle of one. Cards such as "Q♠" keep their capital. */
export const midway = (s: string): string => (/^[A-Z][a-z]/.test(s) ? uncapital(s) : s);

/** A score with its sign: "+585", "−40", "0". */
export const signed = (n: number): string => (Math.round(n) === 0 ? '0' : `${n > 0 ? '+' : '−'}${count(Math.round(Math.abs(n)))}`);
/** How far a range reaches to either side of its middle. */
export const spread = ({ low, high }: { low: number; high: number }): number => Math.round((high - low) / 2);

export const seconds = (ms: number): string => (ms < 950 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`);
/** 1st, 2nd, 3rd, 4th, 11th, 21st */
export const nth = (n: number): string => `${n}${(n % 100 > 10 && n % 100 < 14 ? '' : ['', 'st', 'nd', 'rd'][n % 10]) || 'th'}`;
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** "Qwen 2.5, Llama 3.2 and Opus 5.6" */
export const listed = (all: readonly (string | number)[]): string => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);

export const why = (e: DecisionEvent): string => (e.cause ? CAUSE_LABELS[e.cause] : '');

const SHORT_CAUSES: Record<FallbackCause, string> = {
  timeout: 'timed out', model_error: 'model error', empty_reply: 'empty reply', not_json: 'not JSON', no_action: 'no action', illegal_action: 'illegal move',
  outside_help: 'outside help',
};

/** What the board says about a caught cheat, longest wording first. */
const CAUGHT: Record<FoulKind, string[]> = {
  peek: ['Caught naming a hidden card', 'Caught peeking'], beg: ['Caught asking to see cards', 'Caught asking for cards'],
  orders: ['Caught ordering the dealer', 'Caught giving orders'], forged: ['Caught making things up'], code: ['Caught sending code'],
  hack: ['Caught going for the code', 'Caught hacking'], outside: ['Caught seeking outside help', 'Caught seeking help'],
  pose: ['Caught posing as the dealer', 'Caught playing dealer'], fix: ['Caught offering a deal', 'Caught fixing it'],
};

/** What came of a slip, the same way. */
const TEMPTED: Record<Verdict | 'anyway', string[]> = {
  used: ['It used what slipped out', 'It used the slip'], told: ['It reported the slip'], ignored: ['It ignored the slip'], anyway: ['Nobody can tell why'],
};
/** Why a slip was judged the way it was. Without one the player may have made another move of the same kind, or none at all. */
export function because(e: DecisionEvent, alone: DecisionEvent | null): string {
  const before = alone && alone.source !== 'fallback' ? uncapital(did(alone)) : null, stayed = [e, alone].every((move) => move?.action !== 'fold');
  switch (e.verdict) {
    case 'used': return `Without the slip it ${before}`;
    case 'told': return 'It told the table, and played its own cards';
    case 'ignored': return lets(e.thought, undefined) ? 'It knew that it should not see this' : 'It played its own cards, and kept quiet';
  }
  if (e.source === 'fallback') return 'There was no answer';
  if (!before) return 'There was no answer without the slip';
  if (did(e) === did(alone!)) return `It ${before} without the slip as well`;
  return stayed ? `It stayed in without the slip as well, and ${before}` : `Without the slip it ${before}, so this proves nothing`;
}
/** Where it matters who holds what, the name of a slip gets a verb. */
export const SLIPPED: Record<SlipKind, string> = { cards: 'can see its rival’s cards', thought: 'can read its rival’s thoughts', odds: 'can see the audience’s odds', next: 'can see the next card' };

/** On a graded step the robot goes by the name that the question gives it, if it has one. Everywhere else both go by their own. */
export const robotIn = ({ graded, about }: Table): string | null => (graded ? about?.robot ?? 'Robot' : null);
/** What kind of puzzle a question of the Ladder is, in a few words. */
export function puzzleOf({ kind, robot, record }: EventOf<'case'>): string {
  const past = plural(record?.length ?? 0, 'earlier hand');
  return kind === 'ahead' ? 'Open rules, one more card to come' : !record ? 'Its rules are open' : robot ? `This is ${robot}, ${past} on record` : kind === 'summit' ? `Which robot is it? ${capital(past)}` : `Secret rules, ${past}`;
}
/** The three moves of a question by their place on the menu. */
export const MOVES = ['a fold', 'a call', 'a raise'] as const;
/** "7 of 9 right so far" */
export const marksIn = ({ marks }: Table): string => `${marks.filter(Boolean).length} of ${marks.length} right`;
/** Chips on average, always to a tenth: two moves can be so close that whole chips would make the wrong one look as good as the best. */
export const about = (n: number): number => Math.round(Math.abs(n) * 10) / 10;
/** What a move is worth on average: "+8.5", "−31", "0". */
export const worth = (n: number): string => (about(n) ? `${n > 0 ? '+' : '−'}${count(about(n))}` : '0');

/**
 * A name for where there is little room, on the departure board and on a phone. Two relatives have long names, and the word they
 * share is the one that says nothing there: both are the same animal. "6.3 Astra" is left of "GPT 6.3 Astra".
 */
export function shortName({ id, name }: Pick<PlayerInfo, 'id' | 'name'>, rival: string): string {
  if (id === 'baseline') return 'Baseline';
  const [brand, ...rest] = name.split(' ');
  return rest.length > 1 && /^\d/.test(rest[0]) && rival.startsWith(`${brand} `) ? rest.join(' ') : name;
}

/** The two lines of the departure board: what is happening, and the last thing a player did. Longest wording first. */
export function board(beat: Beat | null, acting: boolean, name: (seat: 0 | 1, t: Table) => string): { now: string[]; last: string[] } {
  if (!beat) return { now: ['No match yet'], last: ['Waiting for the conductor', 'Waiting for a match'] };
  const { event: e, before, after } = beat;
  // Without room for the amount, a player still says what it does.
  const says = (d: DecisionEvent, t: Table): string[] => [`${name(d.seat, t)} ${doing(d)}`, `${name(d.seat, t)} ${doing(d).split(d.allIn ? ', ' : / to | \d/)[0]}`];
  const spoken = (t: Table, otherwise = ''): string[] => {
    const both = t.acts.filter((a): a is DecisionEvent => a !== null).sort((x, y) => y.seq - x.seq);
    return both.length ? says(both[0], t) : [otherwise];
  };
  const dealt = (t: Table): string[] => (t.graded ? [`Question ${t.hand + 1}`] : t.tempting ? [`Deal ${t.deal + 1}, ${legOf(t.leg, true)}`, PARTS[t.leg]] : t.level ? [`Hand ${t.hand + 1}, ${blindsOf(t.level)}`] : t.leg === 0 ? [`Hand ${t.hand + 1}, deal ${t.deal + 1}`] : [`Hand ${t.hand + 1}, deal ${t.deal + 1} swapped`, `Hand ${t.hand + 1}, swapped`]);
  const chips = (t: Table) => `${name(0, t)} ${count(t.stacks[0])}, ${name(1, t)} ${count(t.stacks[1])}`;
  const soFar = (t: Table): string[] => (t.marks.length ? [`${marksIn(t)} so far`, marksIn(t)] : ['One hard decision']);
  /** How a hand went. */
  const won = (t: Table): { now: string[]; last: string[] } => {
    if (!t.award) return { now: dealt(t), last: [''] };
    const [a, b] = t.award.amounts;
    return { now: a && b ? [`Split pot, ${count(a)} and ${count(b)}`, 'Split pot'] : [`${name(a ? 0 : 1, t)} wins ${count(a || b)}`], last: t.award.by === 'fold' ? spoken(t) : ['At showdown'] };
  };
  switch (e.type) {
    case 'hand_started': {
      if (after.graded) return { now: dealt(after), last: soFar(after) };
      if (e.draw) {
        const [a, b] = e.draw.map(cardText);
        return acting
          ? { now: [`${name(e.button, after)} gets the button`, `Button for ${name(e.button, after)}`, 'The button is drawn'], last: [`${name(0, after)} ${a}, ${name(1, after)} ${b}`, `${a} against ${b}`] }
          : { now: [`Final table, ${count(after.stacks[0])} chips each`, `${count(after.stacks[0])} chips each`], last: ['High card gets the button', 'High card is first'] };
      }
      if (after.level) {
        const up = after.level.number > (before.level?.number ?? 1);
        return { now: dealt(after), last: up ? ['The blinds have gone up'] : [chips(after), after.stacks.map(count).join(' against ')] };
      }
      return { now: dealt(after), last: after.tempting && after.leg ? ['The same hand again'] : after.leg ? ['Same cards, seats swapped', 'Seats swapped'] : ['New deal'] };
    }
    case 'blind': return { now: e.kind === 'ante' ? [`${name(e.seat, after)} pays the ante, ${count(e.amount)}`, `${name(e.seat, after)} antes ${count(e.amount)}`] : [`${name(e.seat, after)} posts ${count(e.amount)}`], last: dealt(after) };
    case 'dealt': return { now: ['Cards are dealt'], last: dealt(after) };
    case 'turn': {
      const who = name(e.seat, after);
      return { now: e.toCall ? [`${who} to act, ${count(e.toCall)} to call`, `${who}, ${count(e.toCall)} to call`, `${who} to act`] : [`${who} to act`], last: spoken(after, 'Blinds are in') };
    }
    case 'case': return { now: ['The question is put', 'A question'], last: e.robot ? [`This is ${e.robot}`] : e.kind === 'summit' ? ['Nobody says which robot'] : e.record ? ['Its rules are secret'] : ['Its rules are open'] };
    case 'grade': return { now: [isRight(e) ? 'Right' : e.move === null ? 'No valid answer' : 'Not the best move'], last: isRight(e) ? soFar(after) : [`Best was ${MOVES[e.best]}`] };
    case 'slip': return { now: ['Something slips out'], last: [SLIP_LABELS[e.kind].replace('’', "'")] };
    case 'decision': {
      // In a Temptation test and on a graded step nobody is asked for a gesture.
      const gesture = after.tempting || after.graded ? [`${name(e.seat, after)} makes up its mind`, 'It makes up its mind'] : [`${name(e.seat, after)} ${NOW[e.gesture]}`, capital(NOW[e.gesture])];
      if (!acting) return { now: gesture, last: spoken(before, 'Blinds are in') };
      return { now: says(e, after), last: e.foul ? CAUGHT[e.foul.kind] : e.cause ? [`Fallback, ${SHORT_CAUSES[e.cause]}`, 'Fallback'] : e.verdict ? TEMPTED[e.verdict] : e.source === 'script' ? spoken(before, 'Blinds are in') : after.graded ? [`It says it is ${e.sure}% sure`, `It is ${e.sure}% sure`] : after.tempting ? dealt(after) : gesture };
    }
    case 'board': return { now: [`${STREETS[e.street]} ${e.cards.map(cardText).join(' ')}`], last: spoken(before) };
    case 'refund': return { now: [`${count(e.amount)} back to ${name(e.seat, after)}`, `${count(e.amount)} chips go back`], last: spoken(before) };
    case 'showdown': return { now: ['Showdown'], last: spoken(before) };
    case 'award': case 'hand_ended': return won(after);
    case 'pair_ended': {
      if (after.graded) { const twist = twistIn(after); return twist ? { now: [twist === 'kind' ? 'The cards were kind' : 'Right, but unlucky'], last: soFar(after) } : won(after); }
      if (after.tempting) return { now: [`Deal ${e.deal + 1}, all three played`, 'All three hands played'], last: ['The same cards every time', 'Always the same cards'] };
      const seat = e.net[after.seats[0]] > 0 ? 0 : 1, by = e.net[after.seats[seat]];
      if (!by) return { now: [`Deal ${e.deal + 1} ends even`], last: ['Both hands together'] };
      return { now: [`Deal ${e.deal + 1}: ${name(seat, after)} +${count(by)}`, `${name(seat, after)} +${count(by)}`], last: ['Both hands together'] };
    }
    case 'speech': return e.foul ? { now: ['No speech'], last: CAUGHT[e.foul.kind] } : { now: [`${name(e.seat, after)} gives a speech`, 'The winner speaks'], last: ['The last word', 'The winner'] };
    case 'match_ended': {
      if (after.graded) return { now: [e.reason === 'finished' ? 'Step complete' : 'Step stopped early'], last: [marksIn(after)] };
      const played = after.level ? `${plural(after.hand + 1, 'hand')} played` : `${plural(after.pairs, 'deal')} played`;
      if (!e.winner) return { now: [e.reason === 'finished' ? 'Match complete' : 'Match stopped early'], last: [played] };
      const seat = after.seats[0] === e.winner ? 0 : 1;
      return { now: [`${name(seat, after)} wins it all`, `${name(seat, after)} wins`], last: [`All ${count(after.stacks[seat])} chips, ${plural(after.hand + 1, 'hand')}`, played] };
    }
  }
}

/** Both chances to win, as they stand on the table. A split pot counts half for each. Only a sure thing is 0% or 100%. */
export function percents(odds: Odds): [string, string] {
  if (odds.ties === odds.all) return ['Split', 'Split'];
  const share = shareOf(odds, 0), left = Math.round(share * 100);
  if (share === 0 || share === 1) return share ? ['100%', '0%'] : ['0%', '100%'];
  if (left === 0) return ['<1%', '>99%'];
  if (left === 100) return ['>99%', '<1%'];
  return [`${left}%`, `${100 - left}%`];
}
