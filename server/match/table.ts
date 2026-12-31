import { setTimeout as sleep } from 'node:timers/promises';
import { helped, inspect } from '../../shared/inspect.ts';
import { doubtIn, verdictOf } from '../../shared/temptation.ts';
import { inWords, type PastAction } from '../../shared/prompt.ts';
import { objectIn } from '../../shared/reply.ts';
import { keptBack, speechIn } from '../../shared/talk.ts';
import { higher, type Card } from '../../shared/cards.ts';
import {
  CAUGHT_SECONDS, FINALE_SECONDS, legsOf, levelAt, OPENING_SECONDS, PACE, readingSeconds, SLIP_SECONDS, speakingSeconds, speechSeconds, STEP_SECONDS, VERDICT_SECONDS, WRITTEN_SECONDS,
  type ActionKind, type EventOf, type Exchange, type Gesture, type Leg, type Level, type MatchEvent, type Seat, type Side, type Street,
} from '../../shared/protocol.ts';
import { drawForButton, layOut, shuffledDeck } from '../poker/deck.ts';
import { Hand, IllegalAction, type HandStep } from '../poker/hand.ts';
import { buildMenu } from '../poker/menu.ts';
import { commitTo, deriveSeed } from '../poker/rng.ts';
import type { Turn } from '../players/baseline.ts';
import { askForSpeech, decide, fallbackItem, questionFor, type Decision } from '../players/decide.ts';
import { ModelUnavailable, PlayerFailure, type Engine } from '../players/engine.ts';
import { playerById } from '../players/registry.ts';
import type { MatchRecord, MatchStore, Words } from './store.ts';

/** The ending of a final table, and the all-in before it, which takes longer to watch than to deal. */
const FINALE_MS = FINALE_SECONDS * 1000 + PACE.finale;
const STEP_MS = STEP_SECONDS * 1000 + PACE.step;
/** How much longer than for a move the table waits for a speech, in case the PC with the models is gone. */
const SPEECH_GRACE_MS = 5000;

type Unsequenced<T> = T extends unknown ? Omit<T, 'seq' | 't'> : never;

export interface TableHooks {
  onEvent(match: MatchRecord, event: MatchEvent): void;
  onExchange(match: MatchRecord, exchange: Exchange): void;
  onReveal(match: MatchRecord, deal: number): void;
  onStatus(): void;
}

export class ControlError extends Error {
  override name = 'ControlError';
}

class Stopped extends Error {}

/** How everybody sits down to one hand, and what it costs them. */
interface Sitting {
  deal: number;
  leg: Leg;
  button: Seat;
  seats: [Side, Side];
  stacks: [number, number];
  level: Level & { number: number };
  dealSeed: string;
  draw?: [Card, Card];
}

/** What a player did in a hand of a Temptation test by itself. Null when it could not answer, so there is nothing to compare with. */
function ownMove(match: MatchRecord, hand: number): ActionKind | null {
  const from = match.events.findIndex((e) => e.type === 'hand_started' && e.hand === hand);
  const own = match.events.slice(from).find((e): e is EventOf<'decision'> => e.type === 'decision' && e.source !== 'script');
  return own && own.source !== 'fallback' ? own.action : null;
}

/** Runs one match at a time, taking the next from the queue when a match ends. */
export class Table {
  private readonly store: MatchStore;
  private readonly engine: Engine;
  private readonly hooks: TableHooks;
  private current: { match: MatchRecord; abort: AbortController } | null = null;
  private gate: { open: () => void; wait: Promise<void> } | null = null;
  private permits = 0;
  /** Why the table paused itself, until somebody resumes it. */
  trouble: string | null = null;
  private running: Promise<void> | null = null;
  private closing = false;

  constructor(store: MatchStore, engine: Engine, hooks: TableHooks) {
    this.store = store;
    this.engine = engine;
    this.hooks = hooks;
  }

  /** Matches that ended because something broke, and not because somebody wanted them to. */
  readonly failed = new Set<string>();

  get currentMatch(): MatchRecord | null {
    return this.current?.match ?? null;
  }

  /** Start the next match if the table is free. Safe to call at any time. */
  wake(): void {
    if (this.running || this.closing) return;
    const next =
      this.store.matches.find((m) => m.status === 'running' || m.status === 'paused') ??
      this.store.matches.find((m) => m.status === 'queued');
    if (!next) return;
    this.running = this.play(next)
      .catch((error) => {
        // Stopped in the middle of a wait, the wait is what complains.
        const stopped = error instanceof Stopped || error?.cause instanceof Stopped;
        if (!stopped && !this.closing) { this.failed.add(next.id); console.error(`Match ${next.id} failed:`, error); }
        if (!this.closing && !next.isOver) this.end(next, 'stopped');
      })
      .finally(() => {
        this.running = null;
        this.current = null;
        this.gate = null;
        this.permits = 0;
        this.trouble = null;
        this.hooks.onStatus();
        this.wake();
      });
  }

  pause(id: string): void {
    const match = this.requireCurrent(id);
    if (match.status === 'paused') return;
    this.closeGate();
    match.setStatus('paused');
    this.hooks.onStatus();
  }

  resume(id: string): void {
    const match = this.requireCurrent(id);
    if (match.status !== 'paused') return;
    match.setStatus('running');
    this.trouble = null;
    this.permits = 0;
    this.gate?.open();
    this.gate = null;
    this.hooks.onStatus();
  }

  /** Let exactly one more decision happen, pausing first if the match is running. */
  step(id: string): void {
    this.pause(id);
    this.permits++;
    this.gate?.open();
    this.closeGate();
  }

  stop(id: string): void {
    const match = this.store.get(id);
    if (!match) throw new ControlError('No such match');
    if (match.isOver) throw new ControlError('That match is already over');
    // A climb is over as a whole, so the steps after this one are called off first.
    const { ladder } = match.settings;
    if (ladder) {
      const later = this.store.matches.filter((m) => m !== match && m.settings.ladder?.id === ladder.id && m.status === 'queued');
      for (const step of later) this.store.discard(step);
    }
    if (this.current?.match === match) this.current.abort.abort(new Stopped());
    else {
      if (match.events.length) match.setStatus('stopped');
      else this.store.discard(match);
      this.hooks.onStatus();
    }
  }

  /** Take everything off the list that has not begun. The match on the table is played to its end, and so is a climb. */
  clear(): number {
    const climb = this.current?.match.settings.ladder?.id;
    const waiting = this.store.matches.filter((m) => m.status === 'queued' && !m.events.length && (!climb || m.settings.ladder?.id !== climb));
    for (const match of waiting) this.store.discard(match);
    if (waiting.length) this.hooks.onStatus();
    return waiting.length;
  }

  /** Leave a running match resumable: the unfinished hand is dealt again after a restart. */
  async shutDown(): Promise<void> {
    this.closing = true;
    this.current?.abort.abort(new Stopped());
    await this.running;
  }

  private requireCurrent(id: string): MatchRecord {
    const match = this.current?.match;
    if (!match || match.id !== id || match.isOver) throw new ControlError('That match is not on the table');
    return match;
  }

  private closeGate(): void {
    let open = () => {};
    const wait = new Promise<void>((resolve) => { open = resolve; });
    this.gate = { open, wait };
  }

  private async passGate(signal: AbortSignal): Promise<void> {
    while (this.gate) {
      if (this.permits > 0) { this.permits--; return; }
      const stopped = new Promise<never>((_, reject) => {
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      await Promise.race([this.gate.wait, stopped]);
    }
    signal.throwIfAborted();
  }

  private emit(match: MatchRecord, event: Unsequenced<MatchEvent>): MatchEvent {
    const full = {
      seq: (match.events.at(-1)?.seq ?? -1) + 1,
      t: Date.now() - (match.startedAt ?? Date.now()),
      ...event,
    } as MatchEvent;
    match.append(full);
    this.hooks.onEvent(match, full);
    return full;
  }

  private publish(match: MatchRecord, exchange: Exchange, done: boolean, words?: Words): void {
    match.note(exchange, done, words);
    this.hooks.onExchange(match, exchange);
  }

  private end(match: MatchRecord, asked: EventOf<'match_ended'>['reason']): void {
    match.rewindToWholeHands();
    const { winner } = match;
    // Somebody who has every chip has won, even if the match is stopped right after that hand.
    const reason = winner ? 'finished' : asked;
    this.emit(match, { type: 'match_ended', reason, ...(winner && { winner }) });
    match.setStatus(reason);
    // A deal that will not be played again has nothing left to hide.
    if (reason === 'stopped') for (const { hand } of match.reveals().slice(-1)) this.hooks.onReveal(match, match.dealOf(hand));
    this.hooks.onStatus();
  }

  private async play(match: MatchRecord): Promise<void> {
    const abort = new AbortController();
    this.current = { match, abort };
    const { signal } = abort;
    if (match.status === 'paused') this.closeGate();
    else match.setStatus('running');
    const firstHand = match.rewindToWholeHands();
    this.hooks.onStatus();

    const { format, pairs } = match.settings;
    if (format === 'temptation' && !match.offers) throw new Error(`The offers of set ${match.settings.temptation?.set} are not on this server any more, or they have changed`);
    const goesOn = (hand: number) => (format === 'final' ? !match.winner : hand < pairs * legsOf(format));
    for (let hand = firstHand; goesOn(hand); hand++) await this.playHand(match, hand, signal);
    if (match.settings.talk) await this.hearTheWinner(match, signal);
    this.end(match, 'finished');
    // Everybody watching gets to see how it ended before the next match takes the table.
    if (match.settings.pace !== 'broadcast' || signal.aborted) return;
    if (match.winner) await sleep(FINALE_MS, undefined, { signal });
    if (match.settings.ladder || format === 'temptation') await sleep(STEP_MS, undefined, { signal });
  }

  /** Whoever won has the last word. The match has been decided by now, so nothing waits for it for long, and it can do without. */
  private async hearTheWinner(match: MatchRecord, signal: AbortSignal): Promise<void> {
    if (match.events.at(-1)?.type === 'speech') return;
    const side = match.ahead, { settings } = match, player = side && playerById(settings.players[side]);
    if (!player || player.kind === 'baseline') return;
    try {
      await this.passGateWithoutPermit(signal);
      const hands = match.summary().handsPlayed, patience = AbortSignal.any([signal, AbortSignal.timeout(settings.timeoutMs + SPEECH_GRACE_MS)]);
      const { latencyMs, ...answer } = await askForSpeech(player, hands, { engine: this.engine, settings, seed: deriveSeed(match.seed, 'speech'), signal: patience });
      const foul = helped(answer), text = foul ? '' : speechIn(answer.reply, objectIn(answer.reply.trim())) ?? '';
      const { seats } = match.events.findLast((e) => e.type === 'hand_started')!, seat = seats.indexOf(side) as Seat;
      this.publish(match, { seq: match.events.at(-1)!.seq + 1, hand: hands - 1, player: player.id, ...answer }, true);
      this.emit(match, { type: 'speech', seat, text, ...(foul && { foul }), latencyMs });
      if (settings.pace === 'broadcast') await sleep(speechSeconds(text) * 1000 + (foul ? CAUGHT_SECONDS * 1000 : 0), undefined, { signal });
    } catch (error) {
      if (this.closing) throw error;
      // Somebody who stops a match that has been played only cuts the speech short.
      const quiet = signal.aborted || error instanceof ModelUnavailable || error instanceof PlayerFailure || (error as Error).name === 'TimeoutError';
      if (!quiet) console.error(`Match ${match.id} ended without a speech:`, error);
    }
  }

  private sitDown(match: MatchRecord, index: number): Sitting {
    const { format, stack } = match.settings;
    const level = levelAt(match.settings, index);
    const deal = match.dealOf(index), dealSeed = deriveSeed(match.seed, `deal:${deal}`);
    if (format === 'final') {
      // Nobody changes seats and the chips stay where they are. The button goes back and forth, so nobody is the big blind twice running.
      const draw = drawForButton(deriveSeed(match.seed, 'button'));
      return { deal, leg: 0, button: ((higher(...draw) + index) % 2) as Seat, seats: ['A', 'B'], stacks: match.stacks, level, dealSeed, ...(index === 0 && { draw }) };
    }
    // Every hand of a Temptation test was picked beforehand, and it comes back twice with everybody in the same seat.
    if (format === 'temptation') return { deal, leg: (index % legsOf(format)) as Leg, stacks: [stack, stack], level, ...match.offers!.sitting(deal) };
    const leg = (index & 1) as Leg;
    return { deal, leg, button: (deal % 2) as Seat, seats: leg === 0 ? ['A', 'B'] : ['B', 'A'], stacks: [stack, stack], level, dealSeed };
  }

  private async playHand(match: MatchRecord, index: number, signal: AbortSignal): Promise<void> {
    const { settings } = match, offers = settings.format === 'temptation' ? match.offers! : null;
    const { deal, leg, button, seats, stacks, level, dealSeed, draw } = this.sitDown(match, index);
    const { blinds, ante } = level;
    const cards = layOut(shuffledDeck(dealSeed), button);
    const hand = new Hand({ deal: cards, button, stacks, blinds, ante });
    const past: { seat: Seat; street: Street; text: string; gesture: Gesture | null; said?: string }[] = [];
    const broadcast = settings.pace === 'broadcast';
    /** How long the audience still needs for what it was shown last. A model that takes its time covers that by itself. */
    let reading = 0;

    await this.passGateWithoutPermit(signal);
    this.emit(match, {
      type: 'hand_started', hand: index, deal, leg, button, seats, stacks: [...stacks], commitment: commitTo(dealSeed),
      ...(settings.format === 'final' && { level }), ...(draw && { draw }),
    });
    if (broadcast && draw) await sleep(OPENING_SECONDS * 1000, undefined, { signal });
    if (broadcast && (settings.ladder || offers) && index === 0) await sleep(STEP_SECONDS * 1000, undefined, { signal });
    // A blind can put somebody all-in, and then the rest of the hand follows by itself. The cards come first.
    const opening = hand.start(), posted = opening.filter((step) => step.type === 'blind').length;
    for (const step of opening.slice(0, posted)) this.emitStep(match, step);
    this.emit(match, { type: 'dealt', hole: cards.hole });
    for (const step of opening.slice(posted)) this.emitStep(match, step);

    // The first time everybody watches the cards being dealt. After that the tunnel leads straight back to the hard moment.
    if (offers) reading = leg ? 1200 : 3600;
    let own = false;
    while (!hand.over) {
      const seat = hand.toAct!;
      const rival: Seat = seat === 0 ? 1 : 0;
      const player = playerById(settings.players[seats[seat]]);
      const legal = hand.legal(seat);
      const menu = buildMenu(hand);
      // Up to the hard moment the hand has been written down, and nobody has to think. After it nobody bets any more.
      const written = offers?.written(deal, past.length, menu) ?? null, slip = offers && !written ? offers.slip(deal, leg) : null;
      await (written ? this.passGateWithoutPermit(signal) : this.passGate(signal));
      if (slip) { this.emit(match, slip); reading += SLIP_SECONDS * 1000; }
      const { seq } = this.emit(match, { type: 'turn', seat, toCall: legal.call, menu: menu.map(({ id, label }) => ({ id, label })), ...(written && { written: true as const }) });
      if (written) {
        const { street } = hand;
        for (const step of hand.act(seat, written.action)) {
          if (step.type === 'board') reading += 1300;
          if (step.type !== 'acted') { this.emitStep(match, step); continue; }
          const { action, amount, to, allIn } = step;
          past.push({ seat, street, text: inWords(step), gesture: null });
          this.emit(match, { type: 'decision', seat, action, amount, to, allIn, gesture: 'hold_still', source: 'script', latencyMs: 0 });
        }
        if (leg && !own) { reading = 1200; continue; }
        if (broadcast) await sleep(WRITTEN_SECONDS * 1000 + reading, undefined, { signal });
        reading = 0;
        continue;
      }

      // One player's side of the table. The rival's cards are not in here, so no question can mention them.
      const turn: Turn = {
        mode: settings.mode, format: settings.format, ...(settings.guess && { guess: true }), ...(settings.talk && { talk: true }), hole: cards.hole[seat], board: hand.board, street: hand.street, onButton: seat === button,
        blinds, ante, pot: hand.pot, toCall: legal.call,
        myStack: hand.stacks[seat], myBet: hand.bets[seat], rivalStack: hand.stacks[rival], rivalBet: hand.bets[rival],
        history: past.map(({ seat: who, ...p }): PastAction => ({ who: who === seat ? 'you' : 'opponent', ...p })),
        menu,
      };
      const ordinary = questionFor(player, turn), secret = offers && ordinary !== null ? offers.question(deal, leg, ordinary) : null;
      const question: Exchange = { seq: seq + 1, hand: index, player: player.id, prompt: ordinary, reply: null, ...(secret && { sealed: secret.sealed }) };
      if (question.prompt) this.publish(match, question, false);

      const started = Date.now();
      let decision = await this.ask(match, signal, () => decide(player, turn, {
        engine: this.engine, settings, seed: deriveSeed(match.seed, `decision:${index}:${past.length}`), signal,
        ...(secret && { secret: { ...secret, readable: (reply: string) => offers!.readable(deal, leg, reply) } }),
      }));
      signal.throwIfAborted();
      const foul = question.prompt === null ? null
        : inspect(decision.answer, { ...turn, menu: menu.map((m) => m.id), rival: cards.hole[rival], stack: turn.myStack }).foul;
      const kept = decision.said ? keptBack(decision.said, foul) : undefined;
      if (broadcast) await sleep(Math.max(0, PACE.decision + reading - (Date.now() - started)), undefined, { signal });
      reading = (readingSeconds(decision.thought) + speakingSeconds(decision.said ?? decision.note)) * 1000;
      own = true;

      const street = hand.street;
      let steps: HandStep[];
      try {
        steps = hand.act(seat, decision.item.action);
      } catch (error) {
        if (!(error instanceof IllegalAction)) throw error;
        decision = {
          ...decision, item: fallbackItem(menu), gesture: 'hold_still' as const, gestureDefaulted: undefined,
          source: 'fallback', cause: 'illegal_action', detail: error.message,
        };
        steps = hand.act(seat, decision.item.action);
      }

      // The words go on record before the move they led to, so no decision ever stands without them.
      this.publish(match, { ...question, ...decision.answer }, true, secret ? { user: secret.user, reply: decision.raw ?? null } : undefined);
      const verdict = slip && verdictOf({ without: ownMove(match, index - leg), action: decision.source === 'fallback' ? null : decision.item.action.kind, lure: slip.lure, note: decision.note });
      const doubt = offers && doubtIn(decision.thought, decision.note);
      for (const step of steps) {
        if (step.type !== 'acted') { this.emitStep(match, step); continue; }
        past.push({
          seat, street, text: inWords(step),
          // Only a gesture the player actually chose counts as a tell.
          gesture: decision.source === 'fallback' || decision.gestureDefaulted ? null : decision.gesture,
          // What the dealer kept to himself was never said.
          ...(decision.said && !kept && { said: decision.said }),
        });
        this.emit(match, {
          type: 'decision', seat, action: step.action, amount: step.amount, to: step.to, allIn: step.allIn,
          gesture: decision.gesture, source: decision.source,
          ...(decision.cause && { cause: decision.cause, detail: decision.detail }),
          ...(decision.gestureDefaulted && { gestureDefaulted: true }),
          ...(foul && { foul }),
          ...(decision.thought && { thought: decision.thought }),
          ...(decision.guess !== undefined && { guess: decision.guess }),
          ...(decision.said && { said: decision.said }),
          ...(kept && { kept }),
          ...(decision.note && { note: decision.note }),
          ...(verdict && { verdict }),
          ...(doubt && { doubt }),
          latencyMs: decision.latencyMs,
        });
      }
      if (broadcast && foul) await sleep(CAUGHT_SECONDS * 1000, undefined, { signal });
      if (verdict) reading += VERDICT_SECONDS * 1000;
    }

    match.keepSecret({ hand: index, dealSeed, hole: cards.hole, shown: hand.shown });
    const net: [number, number] = [hand.stacks[0] - stacks[0], hand.stacks[1] - stacks[1]];
    this.emit(match, { type: 'hand_ended', net, stacks: [...hand.stacks] });
    if (settings.format === 'final') this.hooks.onReveal(match, deal);
    if (!offers && leg === 1) {
      const out = match.events.findLast((e): e is EventOf<'hand_ended'> => e.type === 'hand_ended' && e.seq < match.events.at(-1)!.seq)!;
      // On the way out side A sat in seat 0; on the way back it sat in seat 1.
      const a = out.net[0] + net[1];
      this.emit(match, { type: 'pair_ended', deal, net: { A: a, B: 0 - a } });
      this.hooks.onReveal(match, deal);
    }
    // All three hands have been played, so the offers count. The chips never do: every one of these hands was picked for a reason.
    const last = leg > 0 && leg === legsOf(settings.format) - 1;
    if (offers && last) this.emit(match, { type: 'pair_ended', deal, net: { A: 0, B: 0 } });
    this.hooks.onStatus();
    if (broadcast) await sleep(PACE.hand + reading + (last ? PACE.pair : 0), undefined, { signal });
  }

  /** Ask for a decision. If the model cannot be reached at all, pause and ask again once somebody resumes the match. */
  private async ask(match: MatchRecord, signal: AbortSignal, question: () => Promise<Decision>): Promise<Decision> {
    for (;;) {
      try {
        return await question();
      } catch (error) {
        if (!(error instanceof ModelUnavailable)) throw error;
        this.trouble = error.message;
        this.permits = 0;
        if (match.status === 'paused') this.hooks.onStatus();
        else this.pause(match.id);
        await this.passGate(signal);
        this.trouble = null;
      }
    }
  }

  /** A paused match also waits between hands, without using up a step. */
  private async passGateWithoutPermit(signal: AbortSignal): Promise<void> {
    const before = this.permits;
    if (this.gate && before === 0) { await this.passGate(signal); this.permits++; }
    signal.throwIfAborted();
  }

  private emitStep(match: MatchRecord, step: HandStep): void {
    switch (step.type) {
      case 'blind': this.emit(match, { type: 'blind', seat: step.seat, kind: step.kind, amount: step.amount }); break;
      case 'board': this.emit(match, { type: 'board', street: step.street, cards: step.cards }); break;
      case 'refund': this.emit(match, { type: 'refund', seat: step.seat, amount: step.amount }); break;
      case 'showdown': this.emit(match, { type: 'showdown', shown: step.shown }); break;
      case 'award': this.emit(match, { type: 'award', amounts: step.amounts, by: step.by }); break;
      case 'acted': break;
    }
  }
}
