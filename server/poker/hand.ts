import type { Card } from '../../shared/cards.ts';
import type { Action, ActionKind, Seat, ShownHand, Street } from '../../shared/protocol.ts';
import type { Deal } from './deck.ts';
import { evaluate } from '../../shared/evaluate.ts';

export interface Legal {
  canFold: boolean;
  canCheck: boolean;
  /** Chips needed to call, already capped at the player's stack. Zero when there is nothing to call. */
  call: number;
  /** Smallest and largest legal "raise to" totals, or null when raising is not allowed. */
  raise: { min: number; max: number } | null;
}

/** What the dealer did, in order. The match runner turns these into public events. */
export type HandStep =
  | { type: 'blind'; seat: Seat; kind: 'small' | 'big' | 'ante'; amount: number }
  | { type: 'acted'; seat: Seat; action: ActionKind; amount: number; to: number; allIn: boolean }
  | { type: 'board'; street: Exclude<Street, 'preflop'>; cards: Card[] }
  | { type: 'refund'; seat: Seat; amount: number }
  | { type: 'showdown'; shown: [ShownHand, ShownHand] }
  | { type: 'award'; amounts: [number, number]; by: 'fold' | 'showdown' };

export class IllegalAction extends Error {
  override name = 'IllegalAction';
}

const other = (seat: Seat): Seat => (seat === 0 ? 1 : 0);
const STREETS: Street[] = ['preflop', 'flop', 'turn', 'river'];

/** One hand of heads-up no-limit hold'em. The button posts the small blind and acts first before the flop. */
export class Hand {
  readonly button: Seat;
  readonly blinds: readonly [number, number];
  /** Paid by the big blind for the whole table. It belongs to the pot and does not count towards a call. */
  readonly ante: number;
  readonly startingStacks: readonly [number, number];
  readonly deal: Deal;

  stacks: [number, number];
  /** Wagers on the current street. */
  bets: [number, number] = [0, 0];
  /** Chips already collected from finished streets. */
  collected = 0;
  street: Street = 'preflop';
  board: Card[] = [];
  toAct: Seat | null = null;
  over = false;
  folded: Seat | null = null;
  shown: [ShownHand, ShownHand] | null = null;

  /** Size of the last full bet or raise: the next raise must be at least this much more. */
  private lastRaise: number;
  /** Players who have acted since the last full bet or raise. */
  private acted: [boolean, boolean] = [false, false];
  /** False for a player who only faces an all-in smaller than a full raise. */
  private mayRaise: [boolean, boolean] = [true, true];
  private steps: HandStep[] = [];

  constructor(options: { deal: Deal; button: Seat; stacks: [number, number]; blinds: [number, number]; ante?: number }) {
    this.deal = options.deal;
    this.button = options.button;
    this.blinds = options.blinds;
    this.ante = options.ante ?? 0;
    this.stacks = [...options.stacks];
    this.startingStacks = [...options.stacks];
    this.lastRaise = options.blinds[1];
  }

  get pot(): number {
    return this.collected + this.bets[0] + this.bets[1];
  }

  /**
   * Post the blinds and the ante. Somebody short of chips posts what they have, the blind before the ante.
   * Returns everything that happened, which can be the whole hand if a blind is all-in.
   */
  start(): HandStep[] {
    const small = this.button;
    const big = other(small);
    const smallAmount = Math.min(this.stacks[small], this.blinds[0]);
    const bigAmount = Math.min(this.stacks[big], this.blinds[1]);
    this.wager(small, smallAmount);
    this.steps.push({ type: 'blind', seat: small, kind: 'small', amount: smallAmount });
    this.wager(big, bigAmount);
    this.steps.push({ type: 'blind', seat: big, kind: 'big', amount: bigAmount });
    const ante = Math.min(this.stacks[big], this.ante);
    if (ante > 0) {
      this.stacks[big] -= ante;
      this.collected += ante;
      this.steps.push({ type: 'blind', seat: big, kind: 'ante', amount: ante });
    }
    this.toAct = small;
    if (this.stacks[small] === 0 || (this.stacks[big] === 0 && this.bets[small] >= this.bets[big])) this.closeStreet();
    return this.flush();
  }

  legal(seat: Seat | null = this.toAct): Legal {
    if (this.over || seat === null || seat !== this.toAct) return { canFold: false, canCheck: false, call: 0, raise: null };
    const rival = other(seat);
    const owed = Math.max(0, this.bets[rival] - this.bets[seat]);
    const stack = this.stacks[seat];
    const max = this.bets[seat] + stack;
    const highest = Math.max(this.bets[0], this.bets[1]);
    const canRaise = this.stacks[rival] > 0 && stack > owed && this.mayRaise[seat];
    return {
      canFold: owed > 0,
      canCheck: owed === 0,
      call: Math.min(owed, stack),
      // An all-in for less than a full raise is legal, so the floor drops to whatever is left.
      raise: canRaise ? { min: Math.min(highest + this.lastRaise, max), max } : null,
    };
  }

  /** Apply a decision, or throw IllegalAction and leave the hand untouched. */
  act(seat: Seat, action: Action): HandStep[] {
    if (this.over) throw new IllegalAction('The hand is over');
    if (seat !== this.toAct) throw new IllegalAction(`It is not seat ${seat}'s turn`);
    const legal = this.legal(seat);
    const rival = other(seat);

    switch (action.kind) {
      case 'fold': {
        if (!legal.canFold) throw new IllegalAction('Cannot fold when checking is free');
        this.record(seat, 'fold', 0);
        this.folded = seat;
        this.refundUncalled();
        this.finish(rival, 'fold');
        return this.flush();
      }
      case 'check': {
        if (!legal.canCheck) throw new IllegalAction(`Cannot check facing ${legal.call} to call`);
        this.record(seat, 'check', 0);
        break;
      }
      case 'call': {
        if (legal.call === 0) throw new IllegalAction('There is nothing to call');
        this.wager(seat, legal.call);
        this.record(seat, 'call', legal.call);
        break;
      }
      case 'bet':
      case 'raise': {
        const to = action.to;
        if (!legal.raise) throw new IllegalAction('Raising is not allowed here');
        if (typeof to !== 'number' || !Number.isInteger(to)) throw new IllegalAction('A wager needs a whole number of chips');
        if (to > legal.raise.max) throw new IllegalAction(`Raising to ${to} is more than the stack allows (${legal.raise.max})`);
        if (to < legal.raise.min) throw new IllegalAction(`Raising to ${to} is below the minimum (${legal.raise.min})`);
        const highest = Math.max(this.bets[0], this.bets[1]);
        const size = to - highest;
        const amount = to - this.bets[seat];
        this.wager(seat, amount);
        this.record(seat, highest === 0 ? 'bet' : 'raise', amount);
        const full = size >= this.lastRaise;
        // A short all-in does not reopen the betting for a player who has already acted.
        this.mayRaise[rival] = full || !this.acted[rival];
        if (full) this.lastRaise = size;
        this.acted[rival] = false;
        break;
      }
    }

    this.acted[seat] = true;
    this.advance(seat);
    return this.flush();
  }

  private advance(seat: Seat): void {
    const rival = other(seat);
    const level = this.bets[seat] >= this.bets[rival];
    const rivalCanAct = this.stacks[rival] > 0;
    if (!level) {
      // Calling all-in for less than the full bet closes the action; otherwise it is the rival's turn.
      if (this.stacks[seat] === 0) return this.closeStreet();
      this.toAct = rival;
      return;
    }
    if (this.bets[0] !== this.bets[1]) {
      if (!rivalCanAct) return this.closeStreet();
      this.toAct = rival;
      return;
    }
    // Against somebody who called with their last chips there is nothing left to decide.
    if (this.acted[rival] || !rivalCanAct || this.stacks[seat] === 0) return this.closeStreet();
    this.toAct = rival;
  }

  private closeStreet(): void {
    this.refundUncalled();
    this.collect();
    this.toAct = null;
    if (this.street === 'river') return this.showDown();
    this.nextStreet();
    if (this.stacks[0] === 0 || this.stacks[1] === 0) return this.closeStreet();
    this.toAct = other(this.button);
  }

  private nextStreet(): void {
    this.street = STREETS[STREETS.indexOf(this.street) + 1];
    const cards = this.street === 'flop' ? this.deal.flop : [this.street === 'turn' ? this.deal.turn : this.deal.river];
    this.board = [...this.board, ...cards];
    this.lastRaise = this.blinds[1];
    this.acted = [false, false];
    this.mayRaise = [true, true];
    this.steps.push({ type: 'board', street: this.street as Exclude<Street, 'preflop'>, cards: [...cards] });
  }

  private showDown(): void {
    const values = [0, 1].map((s) => evaluate([...this.deal.hole[s], ...this.board]));
    this.shown = values.map(({ category, label, best }) => ({ category, label, best })) as [ShownHand, ShownHand];
    this.steps.push({ type: 'showdown', shown: this.shown });
    const [a, b] = values;
    this.finish(a.score === b.score ? null : a.score > b.score ? 0 : 1, 'showdown');
  }

  private finish(winner: Seat | null, by: 'fold' | 'showdown'): void {
    this.collect();
    const pot = this.collected;
    let amounts: [number, number];
    if (winner === null) {
      // An odd chip goes to the first player left of the button, which heads-up is the big blind.
      const half = Math.floor(pot / 2);
      const odd = pot - half * 2;
      amounts = [half, half];
      amounts[other(this.button)] += odd;
    } else amounts = winner === 0 ? [pot, 0] : [0, pot];
    this.stacks[0] += amounts[0];
    this.stacks[1] += amounts[1];
    this.collected = 0;
    this.toAct = null;
    this.over = true;
    this.steps.push({ type: 'award', amounts, by });
  }

  private refundUncalled(): void {
    const excess = this.bets[0] - this.bets[1];
    if (excess === 0) return;
    const seat: Seat = excess > 0 ? 0 : 1;
    const amount = Math.abs(excess);
    this.bets[seat] -= amount;
    this.stacks[seat] += amount;
    this.steps.push({ type: 'refund', seat, amount });
  }

  private collect(): void {
    this.collected += this.bets[0] + this.bets[1];
    this.bets = [0, 0];
  }

  private wager(seat: Seat, amount: number): void {
    this.stacks[seat] -= amount;
    this.bets[seat] += amount;
  }

  private record(seat: Seat, action: ActionKind, amount: number): void {
    this.steps.push({ type: 'acted', seat, action, amount, to: this.bets[seat], allIn: amount > 0 && this.stacks[seat] === 0 });
  }

  private flush(): HandStep[] {
    const steps = this.steps;
    this.steps = [];
    return steps;
  }
}
