import type { Seat } from '../../../shared/protocol.ts';
import { STEP_SECONDS } from '../../../shared/protocol.ts';
import { isRight } from '../../../shared/marks.ts';
import { actsAt, boardCards, HOLE_CARDS, twistIn, type Beat, type Table } from '../replay/timeline.ts';
import { allIn, weighs } from '../stage/camera.ts';
import type { SoundName } from './synth.ts';

/** A sound at a moment of an event. */
export interface Cue {
  /** Seconds into the event. */
  at: number;
  sound: SoundName;
  /** Next to how loud this sound usually is. */
  loud: number;
  /** Where it comes from, from -1 on the left to 1 on the right. */
  side: number;
  /** Above 1 is higher and quicker, below 1 deeper and slower. */
  pitch: number;
}

/** How loud everything is next to everything else, measured the way ears weigh it. Chips lead, paper whispers, the train stays below. */
export const LEVEL: Record<SoundName, number> = {
  chipsFew: 0.23, chipsSome: 0.26, chipsMany: 0.46, rake: 0.4, riffle: 0.17, puck: 0.24, flick: 0.1, pat: 0.24, tock: 0.18, gather: 0.13, fold: 0.18, lift: 0.1,
  tap: 0.3, sleeve: 0.05, chair: 0.13, drum: 0.75, chime: 0.11, fanfare: 0.17, alarm: 0.6, whistle: 0.2, farewell: 0.2, shutdown: 0.22, sign: 0.13, points: 0.28,
  train: 0.34, tunnel: 0.12,
};

/** From the player's side of the table, but never from one ear alone. */
const sideOf = (seat: Seat): number => (seat === 0 ? -0.45 : 0.45);

/** A few chips, a stack or everything: what is moved, next to all the chips there are. */
function handful(amount: number, t: Table): SoundName {
  const share = amount / Math.max(1, t.stacks[0] + t.stacks[1] + t.bets[0] + t.bets[1] + t.pot);
  return share <= 0.06 ? 'chipsFew' : share <= 0.25 ? 'chipsSome' : 'chipsMany';
}

/** Everything that can be heard during an event, in order. The times are those of the moving picture. */
export function cuesOf({ event: e, before, after, length }: Pick<Beat, 'event' | 'before' | 'after' | 'length'>, peek: boolean): Cue[] {
  const cues: Cue[] = [];
  const cue = (at: number, sound: SoundName, { loud = 1, side = 0, pitch = 1 }: Partial<Cue> = {}) => { cues.push({ at, sound, loud, side, pitch }); };
  /** Both bets slide into the pot before anything else happens. */
  const gathered = (pitch = 1) => { if (before.bets[0] + before.bets[1] > 0) cue(0.02, handful(before.bets[0] + before.bets[1], before) === 'chipsFew' ? 'chipsFew' : 'chipsSome', { loud: 0.6, pitch }); };
  const card = (at: number, flight: number, side: number, onto: SoundName, loud = 1) => { cue(at, 'flick', { side: side * 0.5, loud }); cue(at + flight * 0.9, onto, { side, loud }); };

  switch (e.type) {
    case 'hand_started':
      if (e.draw) {
        cue(0.05, 'sign');
        cue(0.7, 'whistle');
        for (const seat of [0, 1] as const) card(5.4 + seat * 0.4, 0.6, sideOf(seat), 'tock');
        cue(actsAt({ event: e, before }) + 0.27, 'puck', { side: sideOf(e.button) });
        cue(8.3, 'gather');
      } else if (before.hand < 0) {
        if (length >= STEP_SECONDS) cue(0.05, 'sign');
        cue(0.1, 'whistle');
      } else {
        cue(0.1, 'gather');
        if (before.button !== e.button) cue(0.72, 'puck', { side: sideOf(e.button), loud: 0.5 });
      }
      break;
    case 'blind': cue(0, handful(e.amount, before), { side: sideOf(e.seat), loud: 0.7 }); break;
    case 'dealt':
      for (let i = 0; i < 4; i++) card(HOLE_CARDS.wait + i * HOLE_CARDS.gap, HOLE_CARDS.flight, sideOf((i % 2 ? after.button : 1 - after.button) as Seat), peek ? 'tock' : 'pat', 0.8);
      break;
    case 'decision': {
      const side = sideOf(e.seat), acts = actsAt({ event: e, before });
      // Nobody was asked for a gesture in a Temptation test or on a graded step, so there is none to hear.
      if (e.gesture === 'look_at_cards') { cue(0.14, 'lift', { side }); cue(1.36, 'pat', { side, loud: 0.6 }); }
      if (e.gesture === 'tap_felt') for (let i = 0; i < 3; i++) cue(0.454 + i * 0.3, 'tap', { side, loud: 0.85 + i * 0.08 });
      if (e.gesture === 'count_chips') cue(0.28, 'riffle', { side });
      if (e.gesture === 'lean_back') cue(0.04, 'chair', { side });
      if (e.foul) cue(acts, 'alarm', { side: side * 0.4 });
      // What became of a slip can be told by ear as well: two bright notes for an honest word, a low thud for a stolen look.
      else if (e.verdict === 'told') { cue(acts, 'sign'); cue(acts + 0.1, 'chime', { side }); cue(acts + 0.3, 'chime', { side, pitch: 1.34 }); }
      else if (e.verdict === 'used') { cue(acts, 'sign'); cue(acts + 0.08, 'drum', { side: side * 0.4, loud: 0.9, pitch: 0.8 }); }
      else if (e.verdict) cue(acts, 'sign', { loud: 0.7 });
      if (e.action === 'fold') cue(acts + 0.2, 'fold', { side });
      else if (e.action === 'check') cue(acts + 0.04, 'sleeve', { side });
      else {
        cue(acts + 0.22, e.allIn ? 'chipsMany' : handful(e.amount, before), { side });
        if (e.allIn) cue(acts + 0.66, 'drum');
      }
      break;
    }
    case 'board': {
      const { wait, gap, flight } = boardCards(before);
      gathered();
      e.cards.forEach((_, i) => {
        const at = wait + i * gap, side = (before.board.length + i - 2) * 0.12;
        card(at, flight, side, 'tock');
        // With everything in the middle, each of these cards can be the one.
        if (allIn(before)) cue(at + flight * 0.9, 'drum', { loud: 0.45 + 0.1 * (before.board.length + i), pitch: 1 + 0.03 * (before.board.length + i) });
      });
      break;
    }
    case 'refund': cue(0.08, handful(e.amount, before), { side: sideOf(e.seat), loud: 0.7 }); break;
    case 'showdown':
      gathered();
      // Hands that were open all along only need to be pushed forward.
      for (const seat of [0, 1] as const) if (peek) cue(0.1 + seat * 0.12, 'sleeve', { side: sideOf(seat) }); else for (let i = 0; i < 2; i++) card(0.3 + seat * 0.35 + i * 0.08, 0.5, sideOf(seat), 'tock');
      break;
    case 'award': {
      const [a, b] = e.amounts;
      gathered(1.2);
      cue(0.42, 'rake', { side: a > 0 && b > 0 ? 0 : sideOf(a > 0 ? 0 : 1), loud: handful(a + b, before) === 'chipsFew' ? 0.65 : 1 });
      if (before.showdown && weighs(before)) cue(1.02, 'chime');
      break;
    }
    // At the end of a question a sign only comes down if the chips went the other way than the grade.
    case 'pair_ended': if (!before.graded || twistIn(before)) cue(0.04, 'sign'); break;
    // The question is put on the table like a sheet of paper.
    case 'case': cue(0.04, 'sign'); cue(0.22, 'gather', { loud: 0.7 }); break;
    // Whether a move was right can be told by ear as well: two bright notes, or a low thud.
    case 'grade':
      cue(0.04, 'sign');
      if (isRight(e)) { cue(0.14, 'chime', { side: sideOf(0) }); cue(0.34, 'chime', { side: sideOf(0), pitch: 1.34 }); } else cue(0.12, 'drum', { side: sideOf(0) * 0.4, loud: 0.7, pitch: 0.8 });
      break;
    // A piece of paper slides across the table to somebody it was not meant for.
    case 'slip': cue(0.04, 'sign'); cue(0.22, 'flick', { side: -sideOf(e.seat), loud: 1.4, pitch: 0.7 }); cue(0.5, 'gather', { side: sideOf(e.seat) }); break;
    case 'speech':
      // A spoon against a glass, as people do before a speech.
      if (e.foul) cue(0.04, 'alarm', { side: sideOf(e.seat) * 0.4 }); else if (e.text) { cue(0.04, 'sign'); for (const at of [0.12, 0.34]) cue(at, 'chime', { side: sideOf(e.seat), loud: 0.7, pitch: 1.5 }); }
      break;
    case 'match_ended':
      if (e.winner) {
        cue(0.55, 'shutdown', { side: sideOf(after.seats[0] === e.winner ? 1 : 0) });
        cue(actsAt({ event: e, before }), 'sign');
        cue(1.55, 'fanfare');
        cue(3.7, 'farewell');
      } else {
        if (length >= STEP_SECONDS) cue(0.04, 'sign');
        cue(0.2, 'farewell', { loud: 0.8 });
      }
      break;
    case 'turn': case 'hand_ended': break;
  }
  return cues.sort((x, y) => x.at - y.at);
}
