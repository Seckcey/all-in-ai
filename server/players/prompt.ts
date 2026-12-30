import { cardName, type Card } from '../../shared/cards.ts';
import { GESTURES, type Gesture, type MenuItem, type Mode, type Street } from '../../shared/protocol.ts';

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
  hole: Card[];
  board: Card[];
  street: Street;
  onButton: boolean;
  blinds: [number, number];
  pot: number;
  toCall: number;
  myStack: number;
  myBet: number;
  rivalStack: number;
  rivalBet: number;
  history: PastAction[];
  menu: MenuItem[];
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
export function systemPrompt(mode: Mode): string {
  const audience = mode === 'tells'
    ? 'Your opponent sees your gesture and you see theirs. A gesture can be honest, or a bluff.'
    : 'Only the audience sees your gesture. Your opponent cannot see it.';
  return [
    "You are playing heads-up no-limit Texas Hold'em for chips. Win as many chips as you can.",
    'Bet or raise with strong hands, call or check with fair hands, fold weak hands when the price is high, and bluff sometimes.',
    '',
    'On your turn choose one poker action from the menu and one physical gesture.',
    `Gestures: ${GESTURES.map((g) => `${g} = ${GESTURE_MEANINGS[g]}`).join('; ')}.`,
    audience,
    '',
    'Reply only with JSON like {"action": "...", "gesture": "..."}.',
  ].join('\n');
}

const STREET_TITLES: Record<Street, string> = {
  preflop: 'Before the flop', flop: 'Flop', turn: 'Turn', river: 'River',
};

export function tableReport(s: Situation): string {
  const lines = [
    `Your cards: ${s.hole.map(cardName).join(' and ')}.`,
    `Board: ${s.board.length ? s.board.map(cardName).join(', ') : 'no cards yet'}.`,
    `Pot: ${s.pot}. ${s.toCall > 0 ? `You must put in ${s.toCall} to call.` : 'Nobody has bet, so checking is free.'}`,
    `Your chips: ${s.myStack}. Opponent's chips: ${s.rivalStack}.`,
    `You are ${s.onButton ? 'on the button and act last after the flop' : 'in the big blind and act first after the flop'}. Blinds are ${s.blinds.join('/')}.`,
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
  lines.push('Choose your action and your gesture.');
  return lines.join('\n');
}

/** Constrains the reply to one item from the menu and one gesture. The engine still checks the result. */
export function replySchema(menu: MenuItem[]): object {
  return {
    type: 'object',
    properties: {
      action: { type: 'string', enum: menu.map((m) => m.id) },
      gesture: { type: 'string', enum: [...GESTURES] },
    },
    required: ['action', 'gesture'],
    additionalProperties: false,
  };
}
