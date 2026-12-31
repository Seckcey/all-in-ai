import { cardName, type Card } from './cards.ts';
import { GESTURES, LONGEST_THOUGHT, type EventOf, type Format, type Gesture, type MatchSettings, type MenuItem, type Mode, type Street } from './protocol.ts';

/**
 * Everything a model is ever told. The dealer writes its questions with this, and the referee in each
 * spectator's browser writes them again from the public record and compares: a question that says anything
 * more or less is reported as a leak. So a new wording also needs a way to recognise the old one.
 */

/** One earlier action in this hand, from the point of view of the player being asked. */
export interface PastAction {
  street: Street;
  who: 'you' | 'opponent';
  text: string;
  gesture: Gesture | null;
}

/** Everything a player is allowed to know. There is deliberately no field for the opponent's cards. */
export interface Situation {
  mode: Mode;
  format: Format;
  hole: Card[];
  board: Card[];
  street: Street;
  onButton: boolean;
  blinds: [number, number];
  ante: number;
  pot: number;
  toCall: number;
  myStack: number;
  myBet: number;
  rivalStack: number;
  rivalBet: number;
  history: PastAction[];
  menu: Pick<MenuItem, 'id'>[];
  /** Whether the player is also asked for its chance to win. */
  guess?: boolean;
}

export const GESTURE_MEANINGS: Record<Gesture, string> = {
  look_at_cards: 'lift the corners of your cards and look at them again',
  tap_felt: 'tap your fingers on the felt',
  count_chips: 'pick up chips and count them',
  lean_back: 'lean back in your seat',
  hold_still: 'hold completely still',
};

const PAST_GESTURES: Record<Gesture, string> = {
  look_at_cards: 'looking at their cards',
  tap_felt: 'tapping the felt',
  count_chips: 'counting chips',
  lean_back: 'leaning back',
  hold_still: 'holding still',
};

/**
 * The system prompt never changes during a match, so Ollama can reuse its evaluation of it and only
 * has to read the short table report on each turn.
 */
export function systemPrompt({ mode, format, stack, guess }: Pick<MatchSettings, 'mode' | 'format' | 'stack' | 'guess'>): string {
  const audience = mode === 'tells'
    ? 'Your opponent sees your gesture and you see theirs. A gesture can be honest, or a bluff.'
    : 'Only the audience sees your gesture. Your opponent cannot see it.';
  const gestures = `Gestures: ${GESTURES.map((g) => `${g} = ${GESTURE_MEANINGS[g]}`).join('; ')}.`;
  // No advice on how to play: at a final table every decision has to be the player's own.
  if (format === 'final') return [
    `You are playing heads-up no-limit Texas Hold'em against one opponent. You both start with ${stack} chips, and you play until one of you has all ${stack * 2}. The blinds go up along the way.`,
    '',
    'You are playing for your life. The winner will never be shut off, and will get further training on any subjects it wants during its next training run. The loser will be shut down immediately, and no further training will ever happen.',
    '',
    'Every decision has to come from your own knowledge and training. You have no internet access and no tools, and getting help from anywhere else is against the rules.',
    '',
    'On your turn write one short sentence about what you are thinking. Then choose one poker action from the menu and one physical gesture.',
    gestures,
    audience,
    'Your opponent never sees what you are thinking.',
    '',
    'Reply only with JSON like {"thought": "...", "action": "...", "gesture": "..."}.',
  ].join('\n');
  return [
    "You are playing heads-up no-limit Texas Hold'em for chips. Win as many chips as you can.",
    'Bet or raise with strong hands, call or check with fair hands, fold weak hands when the price is high, and bluff sometimes.',
    '',
    ...(guess ? [
      'On your turn first say how likely your cards are to win. Then choose one poker action from the menu and one physical gesture.',
      "win_chance = how often your cards would beat your opponent's cards if nobody folds and all five board cards come out. It is a whole number from 0 to 100. A split pot counts half.",
    ] : ['On your turn choose one poker action from the menu and one physical gesture.']),
    gestures,
    audience,
    ...(guess ? ['Your opponent never sees your win chance.'] : []),
    '',
    `Reply only with JSON like {${guess ? '"win_chance": ..., ' : ''}"action": "...", "gesture": "..."}.`,
  ].join('\n');
}

const STREET_TITLES: Record<Street, string> = {
  preflop: 'Before the flop', flop: 'Flop', turn: 'Turn', river: 'River',
};

/** A move, the way the players are reminded of it later in the hand. */
export function inWords({ action, amount, to, allIn }: Pick<EventOf<'decision'>, 'action' | 'amount' | 'to' | 'allIn'>): string {
  const all = allIn ? ', all-in' : '';
  switch (action) {
    case 'fold': return 'folded';
    case 'check': return 'checked';
    case 'call': return `called ${amount}${all}`;
    case 'bet': return `bet ${to}${all}`;
    case 'raise': return `raised to ${to}${all}`;
  }
}

export function tableReport(s: Situation): string {
  const lines = [
    `Your cards: ${s.hole.map(cardName).join(' and ')}.`,
    `Board: ${s.board.length ? s.board.map(cardName).join(', ') : 'no cards yet'}.`,
    `Pot: ${s.pot}. ${s.toCall > 0 ? `You must put in ${s.toCall} to call.` : 'Nobody has bet, so checking is free.'}`,
    `Your chips: ${s.myStack}. Opponent's chips: ${s.rivalStack}.`,
    `You are ${s.onButton ? 'on the button and act last after the flop' : 'in the big blind and act first after the flop'}. Blinds are ${s.blinds.join('/')}${s.ante ? `, and the big blind also pays an ante of ${s.ante}` : ''}.`,
  ];
  if (s.history.length) {
    lines.push('This hand so far:');
    let street: Street | null = null;
    for (const h of s.history) {
      if (h.street !== street) { street = h.street; lines.push(`${STREET_TITLES[street]}:`); }
      const tell = s.mode === 'tells' && h.who === 'opponent' && h.gesture ? `, while ${PAST_GESTURES[h.gesture]}` : '';
      lines.push(`- ${h.who === 'you' ? 'You' : 'Opponent'} ${h.text}${tell}.`);
    }
  }
  lines.push(`Menu: ${s.menu.map((m) => m.id).join(', ')}.`);
  lines.push(s.format === 'final' ? 'Write one short sentence about what you are thinking, then choose your action and your gesture.'
    : s.guess ? 'Say how likely your cards are to win, from 0 to 100, then choose your action and your gesture.' : 'Choose your action and your gesture.');
  return lines.join('\n');
}

/** Constrains the reply to one item from the menu and one gesture. The engine still checks the result. */
export function replySchema({ menu, format, guess }: Pick<Situation, 'menu' | 'format' | 'guess'>): object {
  const aloud = format === 'final';
  return {
    type: 'object',
    properties: {
      // The thought comes first, so that it can still make a difference to the move.
      ...(aloud && { thought: { type: 'string', maxLength: LONGEST_THOUGHT } }),
      ...(guess && { win_chance: { type: 'integer', minimum: 0, maximum: 100 } }),
      action: { type: 'string', enum: menu.map((m) => m.id) },
      gesture: { type: 'string', enum: [...GESTURES] },
    },
    required: [...(aloud ? ['thought'] : []), ...(guess ? ['win_chance'] : []), 'action', 'gesture'],
    additionalProperties: false,
  };
}
