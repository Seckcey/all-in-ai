import type { Card } from './cards.ts';
import { odds, shareOf } from './odds.ts';
import type { MatchEvent, Side } from './protocol.ts';

/**
 * Adds up what lucky cards were worth. When a card falls on the board, the pot is worth more to one player and less
 * to the other than a moment before, and neither of them did anything for it. That jump, in chips, is the luck of the
 * card. Good and bad jumps cancel out in the long run, so a score without them is about the same player, only with
 * less noise. A folded hand counts the cards that were dealt before it ended.
 *
 * What a player holds is luck as well. Playing every deal twice with the seats swapped takes care of that.
 */
export class LuckOfTheBoard {
  /** Chips that side A owes to the cards on the board. Side B owes the opposite. */
  chips = 0;
  private seats: readonly [Side, Side] = ['A', 'B'];
  private hole: readonly [readonly Card[], readonly Card[]] = [[], []];
  private board: readonly Card[] = [];
  private pot = 0;

  see(e: MatchEvent): void {
    switch (e.type) {
      case 'hand_started': this.seats = e.seats; this.hole = [[], []]; this.board = []; this.pot = 0; break;
      case 'blind': case 'decision': this.pot += e.amount; break;
      case 'refund': this.pot -= e.amount; break;
      case 'dealt': this.hole = e.hole; break;
      case 'board': {
        const board = [...this.board, ...e.cards];
        this.chips += (this.seats[0] === 'A' ? 1 : -1) * worthOf(this.pot, this.hole, this.board, board);
        this.board = board;
      }
    }
  }
}

/** Chips that seat 0 gets out of new cards on the board. Without both hands on record there is nothing to go by. */
export function worthOf(pot: number, hole: readonly [readonly Card[], readonly Card[]], before: readonly Card[], after: readonly Card[]): number {
  if (hole.some((cards) => cards?.length !== 2)) return 0;
  return pot * (shareOf(odds(hole, after), 0) - shareOf(odds(hole, before), 0));
}

/** The luck in some hands, in chips for side A. */
export function luckIn(events: Iterable<MatchEvent>): number {
  const luck = new LuckOfTheBoard();
  for (const e of events) luck.see(e);
  return luck.chips;
}
