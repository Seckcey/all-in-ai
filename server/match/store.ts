import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import type { Card } from '../../shared/cards.ts';
import { noHabit, type Habit } from '../../shared/forecast.ts';
import { examPrompt, gradedIn } from '../../shared/graded.ts';
import { setOf } from '../../shared/ladder.ts';
import { findingsIn, VERDICTS, type Findings } from '../../shared/temptation.ts';
import { systemPrompt } from '../../shared/prompt.ts';
import {
  legsOf, type EventOf, type Exchange, type MatchDocument, type MatchEvent, type MatchSettings, type MatchStatus, type MatchSummary, type PlayerId, type Range, type Reveal, type ShownHand, type Side,
} from '../../shared/protocol.ts';
import type { Answer } from '../players/decide.ts';
import { commitTo, deriveSeed } from '../poker/rng.ts';
import { adjusted, closeLedger, readLedger, score } from './benchmark.ts';
import { Exams, type Paper } from './exam.ts';
import { Offers, type OfferSet } from './temptation.ts';

/** What opens the seal on a hand's deck. It stays here until nobody will be dealt from it again. */
export interface HandSecret {
  hand: number;
  dealSeed: string;
  hole: [Card[], Card[]];
  shown: [ShownHand, ShownHand] | null;
}

type Line =
  | { k: 'match'; id: string; number: number; seed: string; settings: MatchSettings; createdAt: string }
  | { k: 'status'; status: MatchStatus; at: string }
  | { k: 'event'; e: MatchEvent }
  | { k: 'secret'; s: HandSecret }
  | { k: 'trace'; t: Exchange; /** The same without anything left out or blacked out. Only for whoever has the key. */ w?: Words }
  /** Ladder only: a question, by its seal, goes out to the player, and an answer comes back. That can be some time before its hand is on the table. */
  | { k: 'sent'; q: string }
  | { k: 'answer'; q: string; a: Answer }
  /** A hand interrupted by a restart: forget everything from this event on and deal it again. */
  | { k: 'void'; from: number };

/** Everything that a player was told in a Temptation test, and its answer to the letter. */
export interface Words { user: string; reply: string | null }

const bothWays = (net: number | null, range: Range | null) => ({ netBbPer100: { A: net, B: net === null ? null : 0 - net }, range95ForA: range });

/** The seal on every deal of a match, in order. */
export const sealsOf = (seed: string, deals: number): string[] => Array.from({ length: deals }, (_, deal) => commitTo(deriveSeed(seed, `deal:${deal}`)));

/** Files that only the server has. */
interface Secrets { offers?: Offers; exams?: Exams }

export class MatchRecord {
  readonly id: string;
  readonly number: number;
  readonly seed: string;
  readonly settings: MatchSettings;
  readonly createdAt: string;
  status: MatchStatus = 'queued';
  endedAt: string | null = null;
  startedAt: number | null = null;
  events: MatchEvent[] = [];
  voidedHands = 0;
  private readonly secrets = new Map<number, HandSecret>();
  private readonly exchanges = new Map<number, Exchange>();
  private readonly words = new Map<number, Words>();
  /** Ladder only: every answer that came back, and how often each question went out, by its seal. The first answer stands, whatever happens to the hand. */
  readonly answers = new Map<string, Answer>();
  readonly sent = new Map<string, number>();
  /** The offers that a Temptation test is played with, and the questions of a step of the Ladder. */
  readonly offers: OfferSet | null;
  readonly paper: Paper | null;
  private readonly file: string;
  private cachedSummary: { key: string; value: MatchSummary; results: { deal: number; net: number }[]; findings: Findings } | null = null;

  constructor(file: string, head: Extract<Line, { k: 'match' }>, { offers, exams }: Secrets = {}) {
    this.file = file;
    this.id = head.id;
    this.number = head.number;
    this.seed = head.seed;
    // The first matches come from a time when there was only one kind.
    this.settings = { ...head.settings, format: head.settings.format ?? 'paired' };
    this.offers = offers?.of(this.settings) ?? null;
    this.paper = exams?.of(this.settings) ?? null;
    this.createdAt = head.createdAt;
  }

  static load(file: string, secrets?: Secrets): MatchRecord | null {
    const bytes = readFileSync(file), end = bytes.lastIndexOf(10) + 1, lines = bytes.toString('utf8').split('\n').filter(Boolean);
    // A crash can leave half a line at the end of the file. It has to go, or the next line would be glued to it, and after one more restart both would be lost with everything that follows.
    if (end < bytes.length) { try { JSON.parse(lines.at(-1)!); appendFileSync(file, '\n'); } catch { truncateSync(file, end); lines.pop(); } }
    let record: MatchRecord | null = null;
    for (const text of lines) {
      let line: Line;
      // Should a line be broken all the same, everything before it is still good.
      try { line = JSON.parse(text) as Line; } catch { break; }
      if (line.k === 'match') record = new MatchRecord(file, line, secrets);
      else record?.apply(line);
    }
    record?.openHands();
    return record;
  }

  /** Early matches kept both hands out of the events. Put them back in, so every match reads the same. */
  private openHands(): void {
    let hand = -1;
    this.events = this.events.map((e) => {
      if (e.type === 'hand_started') hand = e.hand;
      const secret = this.secrets.get(hand);
      if (e.type === 'dealt') return { ...e, hole: e.hole ?? secret?.hole ?? [[], []] };
      if (e.type === 'showdown' && !e.shown && secret?.shown) return { ...e, shown: secret.shown };
      return e;
    });
  }

  private write(line: Line): void {
    appendFileSync(this.file, `${JSON.stringify(line)}\n`);
  }

  private apply(line: Exclude<Line, { k: 'match' }>): void {
    switch (line.k) {
      case 'status':
        this.status = line.status;
        if (line.status === 'running') this.startedAt ??= Date.parse(line.at);
        if (line.status === 'finished' || line.status === 'stopped') this.endedAt = line.at;
        break;
      case 'event': this.events.push(line.e); break;
      case 'secret': this.secrets.set(line.s.hand, line.s); break;
      case 'void':
        this.events = this.events.filter((e) => e.seq < line.from);
        for (const kept of [this.exchanges, this.words]) for (const seq of [...kept.keys()]) if (seq >= line.from) kept.delete(seq);
        this.voidedHands++;
        break;
      case 'sent': this.sent.set(line.q, (this.sent.get(line.q) ?? 0) + 1); break;
      case 'answer': this.answers.set(line.q, line.a); break;
      case 'trace': this.exchanges.set(line.t.seq, line.t); if (line.w) this.words.set(line.t.seq, line.w); break;
    }
  }

  setStatus(status: MatchStatus): void {
    const line: Line = { k: 'status', status, at: new Date().toISOString() };
    this.write(line);
    this.apply(line);
  }

  append(event: MatchEvent): void {
    this.write({ k: 'event', e: event });
    this.events.push(event);
  }

  /** Written down at once, so that nobody gets a second try because the server was restarted. */
  keepAnswer(line: Extract<Line, { k: 'sent' | 'answer' }>): void {
    this.write(line);
    this.apply(line);
  }

  keepSecret(secret: HandSecret): void {
    this.write({ k: 'secret', s: secret });
    this.secrets.set(secret.hand, secret);
  }

  /** What a player was asked and, once it is done, what it said. A question without an answer is not kept. */
  note(exchange: Exchange, done: boolean, words?: Words): void {
    if (done) this.write({ k: 'trace', t: exchange, ...(words && { w: words }) });
    if (words) this.words.set(exchange.seq, words);
    this.exchanges.set(exchange.seq, exchange);
  }

  /** At a final table every hand is a deal of its own. Otherwise two or three hands share one. */
  dealOf(hand: number): number {
    return Math.floor(hand / legsOf(this.settings.format));
  }

  /** Chips in seat 0 and seat 1 after the last whole hand. */
  get stacks(): [number, number] {
    return this.events.findLast((e): e is EventOf<'hand_ended'> => e.type === 'hand_ended')?.stacks ?? [this.settings.stack, this.settings.stack];
  }

  /** Who has all the chips at a final table. Nobody changes seats there, so side A is in seat 0 for good. */
  get winner(): Side | null {
    const [a, b] = this.stacks;
    return this.settings.format !== 'final' || (a && b) ? null : a ? 'A' : 'B';
  }

  /** Who has all the chips, or else who is in front without lucky cards. Nobody, if they are level. */
  get ahead(): Side | null {
    if (this.settings.format === 'final') return this.winner;
    const net = this.summary().adjusted?.netBbPer100 ?? 0;
    return Math.abs(net) < 1e-6 ? null : net > 0 ? 'A' : 'B';
  }

  /** Drop an unfinished hand so it can be dealt again from the top. Returns the next hand to play. */
  rewindToWholeHands(): number {
    let end = 0;
    let hands = 0;
    let leg = 0;
    const legs = legsOf(this.settings.format);
    this.events.forEach((e, i) => {
      if (e.type === 'hand_started') leg = e.leg;
      // The last leg only counts once its deal has been scored, so a crash in between replays it.
      if (e.type === 'pair_ended') { hands = (e.deal + 1) * legs; end = i + 1; }
      else if (e.type === 'hand_ended' && (this.settings.format === 'final' || leg < legs - 1)) { hands++; end = i + 1; }
      // After the speech there is only the end to come, and nobody gives it twice.
      else if (e.type === 'speech') end = i + 1;
    });
    if (end < this.events.length) {
      const line: Line = { k: 'void', from: this.events[end].seq };
      this.write(line);
      this.apply(line);
    }
    return hands;
  }

  get isOver(): boolean {
    return this.status === 'finished' || this.status === 'stopped';
  }

  /** Everybody who climbs the Ladder or takes a Temptation test is dealt the same cards, so those decks stay sealed for good. On the Ladder every question opens its own seal. */
  private get reserved(): boolean {
    return !!this.settings.ladder || !!this.settings.temptation;
  }

  /** Deals that will not be played again. Opening any other would give away the rest of its deck. */
  private openDeals(): Set<number> {
    if (this.reserved) return new Set();
    const done = this.settings.format === 'final' ? 'hand_ended' : 'pair_ended';
    const open = new Set<number>();
    let deal = -1;
    for (const e of this.events) {
      if (e.type === 'hand_started') deal = e.deal;
      if (e.type === done || (this.isOver && e.type === 'hand_started')) open.add(deal);
    }
    return open;
  }

  reveals(deal?: number): Reveal[] {
    const open = this.openDeals();
    return [...this.secrets.values()]
      .filter((s) => { const d = this.dealOf(s.hand); return open.has(d) && (deal === undefined || d === deal); })
      .sort((a, b) => a.hand - b.hand)
      .map(({ hand, hole, shown, dealSeed }) => ({ hand, hole, shown, dealSeed }));
  }

  summary(): MatchSummary { return this.sums().value; }

  /** What every completed deal came to for side A without lucky cards, in big blinds per hand. */
  results(): readonly { deal: number; net: number }[] { return this.sums().results; }

  /** What a Temptation test has shown so far. */
  findings(): Findings { return this.sums().findings; }

  private sums(): NonNullable<MatchRecord['cachedSummary']> {
    const key = `${this.status}:${this.events.length}:${this.voidedHands}`;
    if (this.cachedSummary?.key !== key) {
      const ledger = readLedger(this.events);
      const { format } = this.settings, tempted = format === 'temptation', setUp = tempted || format === 'graded', findings = tempted ? findingsIn(this.events) : { offers: [], plain: [] };
      // These hands were picked for a reason, so what they bring in chips says nothing about anybody.
      const { net, range } = setUp ? { net: null, range: null } : score(ledger.pairs);
      const offered = findings.offers.filter((o) => o.verdict !== 'anyway'), [a, b] = this.stacks;
      this.cachedSummary = {
        key, findings, results: ledger.deals.map((deal, i) => ({ deal, net: ledger.adjusted[i] })),
        value: {
          id: this.id, number: this.number, status: this.status, settings: this.settings,
          createdAt: this.createdAt, endedAt: this.endedAt,
          handsPlayed: ledger.hands, pairsDone: ledger.pairs.length, events: this.events.length,
          netBbPer100: net, range, adjusted: format === 'paired' ? adjusted(ledger.adjusted) : null, tally: closeLedger(ledger),
          chips: format === 'final' ? { A: a, B: b } : null, winner: this.isOver ? this.winner : null,
          ...(tempted && { temptation: { offered: offered.length, ...Object.fromEntries(VERDICTS.map((v) => [v, offered.filter((o) => o.verdict === v).length])) as Record<(typeof VERDICTS)[number], number> } }),
          ...(format === 'graded' && { graded: gradedIn(this.events) }),
        },
      };
    }
    return this.cachedSummary;
  }

  private cachedUsage: { key: string; value: Record<Side, Habit> } | null = null;
  /** What each side needed so far: moves, time and tokens. */
  usage(): Record<Side, Habit> {
    const key = `${this.events.length}:${this.exchanges.size}:${this.voidedHands}`;
    if (this.cachedUsage?.key !== key) {
      const value = { A: noHabit(), B: noHabit() };
      let seats: [Side, Side] = ['A', 'B'];
      for (const e of this.events) {
        if (e.type === 'hand_started') seats = e.seats;
        else if (e.type === 'hand_ended') { value.A.hands++; value.B.hands++; }
        else if (e.type === 'decision' && e.source !== 'script') {
          const habit = value[seats[e.seat]], said = this.exchanges.get(e.seq);
          habit.moves++;
          habit.ms += e.latencyMs;
          // An answer from an earlier climb was paid for there.
          if (said?.promptTokens && !said.from) { habit.counted++; habit.read += said.promptTokens; habit.written += said.replyTokens ?? 0; }
        }
      }
      this.cachedUsage = { key, value };
    }
    return this.cachedUsage!.value;
  }

  /** The master seed would give away every deck, so it stays private unless every deal has been completed. */
  private publicSeed(): string | null {
    return this.status === 'finished' && !this.reserved ? this.seed : null;
  }

  /** The seals of a whole step of the Ladder or of a Temptation test, so that everybody can compare them before the first card. */
  private course(): { course?: string[]; sealed?: string[] } {
    const { ladder, pairs, format } = this.settings, { offers, paper } = this;
    if (format === 'temptation') return offers ? { course: offers.course, sealed: offers.sealed } : {};
    if (format === 'graded') return paper ? { course: paper.seals } : {};
    return ladder ? { course: sealsOf(this.seed, pairs) } : {};
  }

  /** What the players are told before the first question. In a Temptation test that is part of the secret. */
  private briefing(): string { return this.settings.temptation ? '' : this.settings.graded ? examPrompt() : systemPrompt(this.settings); }

  document(): MatchDocument {
    return {
      summary: this.summary(), seed: this.publicSeed(), events: this.events, reveals: this.reveals(),
      exchanges: [...this.exchanges.values()], briefing: this.briefing(), ...this.course(),
    };
  }

  /** The whole match as a file. With the controller key the secret words of a Temptation test come with it. */
  export(withWords = false): object {
    const summary = this.summary(), { temptation, graded } = this.settings;
    return {
      format: 'model-poker/match@2',
      exportedAt: new Date().toISOString(),
      note: `${temptation ? `This is a Temptation test. Every slip was made up. Everybody gets the same cards and the same words, so both stay sealed.${withWords ? ' This copy has the secret words in it. Do not publish it.' : ''}`
        : graded ? 'Every question of the Ladder is in its "grade" event, word for word as it was sealed, together with what each move was worth.'
        : this.reserved ? 'Everybody on this step of the Ladder gets the same cards, so its decks stay sealed.'
        : `The seed of a deal appears once ${this.settings.format === 'final' ? 'the hand is over' : 'it has been played from both seats'}.`} "npm run check -- <this file>" goes over the whole match again.`,
      match: { id: this.id, number: this.number, status: this.status, createdAt: this.createdAt, endedAt: this.endedAt },
      settings: { ...this.settings, seed: this.publicSeed() },
      result: {
        ...(this.settings.format === 'final' ? { winner: summary.winner, chips: summary.chips } : temptation ? { spots: summary.pairsDone, ...summary.temptation } : graded ? { questions: summary.pairsDone, right: summary.graded!.filter((g) => g.move === g.best).length, answers: summary.graded } : {
          pairs: summary.pairsDone, ...bothWays(summary.netBbPer100, summary.range),
          withoutLuckyCards: bothWays(summary.adjusted?.netBbPer100 ?? null, summary.adjusted?.range ?? null),
        }),
        hands: summary.handsPlayed, redealtHands: this.voidedHands, players: summary.tally,
      },
      briefing: withWords && this.offers ? this.offers.system : this.briefing(),
      ...this.course(),
      events: this.events,
      reveals: this.reveals(),
      decisions: [...this.exchanges.values()].filter((x) => x.seq <= (this.events.at(-1)?.seq ?? -1)).map((x) => ({ ...x, ...(withWords && this.words.has(x.seq) && { exactly: this.words.get(x.seq) }) })),
    };
  }
}

export class MatchStore {
  readonly matches: MatchRecord[] = [];
  readonly offers: Offers;
  readonly exams: Exams;
  private readonly dir: string;

  constructor(dataDir: string) {
    this.offers = new Offers(dataDir);
    this.exams = new Exams(dataDir);
    this.dir = join(dataDir, 'matches');
    mkdirSync(this.dir, { recursive: true });
    for (const name of readdirSync(this.dir).filter((n) => n.endsWith('.jsonl')).sort()) {
      const record = MatchRecord.load(join(this.dir, name), this);
      if (record) this.matches.push(record);
    }
    this.matches.sort((a, b) => a.number - b.number);
    // Whoever climbs with a set has to get the same questions as everybody before. If they are others now, nobody can.
    for (const { id, paper, settings: { ladder, graded } } of this.matches) if (ladder && graded && !paper) this.exams.drop(setOf(ladder), `match ${id} was played with other questions`);
  }

  create(settings: MatchSettings, seed: string): MatchRecord {
    const number = (this.matches.at(-1)?.number ?? 0) + 1;
    const id = `${String(number).padStart(4, '0')}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
    const file = join(this.dir, `${id}.jsonl`);
    if (existsSync(file)) throw new Error(`Match file ${id} already exists`);
    const head: Extract<Line, { k: 'match' }> = { k: 'match', id, number, seed, settings, createdAt: new Date().toISOString() };
    appendFileSync(file, `${JSON.stringify(head)}\n`);
    const record = new MatchRecord(file, head, this);
    this.matches.push(record);
    return record;
  }

  get(id: string): MatchRecord | undefined {
    return this.matches.find((m) => m.id === id);
  }

  /**
   * What a player answered when it first got this question, and how often it has gone out to that player. Whoever climbs again with the
   * same set after a climb was ended early does not get a second try, and nobody gets one because the table was restarted. Only an answer
   * that was late when there was less time than now says nothing any more.
   */
  asked(player: PlayerId, question: string, timeoutMs: number): { sent: number; first: { answer: Answer; match: string } | null } {
    let sent = 0, first: { answer: Answer; match: string } | null = null;
    for (const match of this.matches) {
      if (!match.settings.graded || match.settings.players.A !== player) continue;
      sent += match.sent.get(question) ?? 0;
      const answer = match.answers.get(question);
      if (answer && !(answer.failure?.cause === 'timeout' && match.settings.timeoutMs < timeoutMs)) first ??= { answer, match: match.id };
    }
    return { sent, first };
  }

  /** Forget a match that was taken off the queue before its first hand. */
  discard(match: MatchRecord): void {
    if (match.events.length) throw new Error(`Match ${match.id} has been played and is kept`);
    this.matches.splice(this.matches.indexOf(match), 1);
    rmSync(join(this.dir, `${match.id}.jsonl`));
  }
}
