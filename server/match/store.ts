import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Card } from '../../shared/cards.ts';
import type {
  MatchDocument, MatchEvent, MatchSettings, MatchStatus, MatchSummary, Reveal, ShownHand,
} from '../../shared/protocol.ts';
import { closeLedger, readLedger, score } from './benchmark.ts';

/** What the server knows about a hand and nobody else does until the deal has been played twice. */
export interface HandSecret {
  hand: number;
  dealSeed: string;
  hole: [Card[], Card[]];
  shown: [ShownHand, ShownHand] | null;
}

/** The exact words exchanged with a model. They contain hole cards, so they are as secret as the cards. */
export interface DecisionTrace {
  seq: number;
  hand: number;
  player: string;
  prompt: string | null;
  reply: string | null;
  promptTokens?: number;
  replyTokens?: number;
}

type Line =
  | { k: 'match'; id: string; number: number; seed: string; settings: MatchSettings; createdAt: string }
  | { k: 'status'; status: MatchStatus; at: string }
  | { k: 'event'; e: MatchEvent }
  | { k: 'secret'; s: HandSecret }
  | { k: 'trace'; t: DecisionTrace }
  /** A hand interrupted by a restart: forget everything from this event on and deal it again. */
  | { k: 'void'; from: number };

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
  private readonly file: string;
  private cachedSummary: { key: string; value: MatchSummary } | null = null;

  constructor(file: string, head: Extract<Line, { k: 'match' }>) {
    this.file = file;
    this.id = head.id;
    this.number = head.number;
    this.seed = head.seed;
    this.settings = head.settings;
    this.createdAt = head.createdAt;
  }

  static load(file: string): MatchRecord | null {
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    let record: MatchRecord | null = null;
    for (const text of lines) {
      let line: Line;
      // A crash can leave half a line at the end of the file; everything before it is still good.
      try { line = JSON.parse(text) as Line; } catch { break; }
      if (line.k === 'match') record = new MatchRecord(file, line);
      else record?.apply(line);
    }
    return record;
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
        this.voidedHands++;
        break;
      case 'trace': break;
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

  keepSecret(secret: HandSecret): void {
    this.write({ k: 'secret', s: secret });
    this.secrets.set(secret.hand, secret);
  }

  trace(trace: DecisionTrace): void {
    this.write({ k: 'trace', t: trace });
  }

  /** Drop an unfinished hand so it can be dealt again from the top. Returns the next hand to play. */
  rewindToWholeHands(): number {
    let end = 0;
    let hands = 0;
    let leg = 0;
    this.events.forEach((e, i) => {
      if (e.type === 'hand_started') leg = e.leg;
      // The return leg only counts once its pair has been scored, so a crash in between replays it.
      if (e.type === 'pair_ended' || (e.type === 'hand_ended' && leg === 0)) { hands = e.type === 'pair_ended' ? (e.deal + 1) * 2 : hands + 1; end = i + 1; }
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

  /** Deals whose two legs are both complete: the only ones that may ever be shown. */
  private openDeals(): Set<number> {
    return new Set(this.events.flatMap((e) => (e.type === 'pair_ended' ? [e.deal] : [])));
  }

  reveals(deal?: number): Reveal[] {
    const open = this.openDeals();
    return [...this.secrets.values()]
      .filter((s) => { const d = s.hand >> 1; return open.has(d) && (deal === undefined || d === deal); })
      .sort((a, b) => a.hand - b.hand)
      .map(({ hand, hole, shown, dealSeed }) => ({ hand, hole, shown, dealSeed }));
  }

  summary(): MatchSummary {
    const key = `${this.status}:${this.events.length}:${this.voidedHands}`;
    if (this.cachedSummary?.key !== key) {
      const ledger = readLedger(this.events);
      const { net, range } = score(ledger.pairs);
      this.cachedSummary = {
        key,
        value: {
          id: this.id, number: this.number, status: this.status, settings: this.settings,
          createdAt: this.createdAt, endedAt: this.endedAt,
          handsPlayed: ledger.hands, pairsDone: ledger.pairs.length, events: this.events.length,
          netBbPer100: net, range, tally: closeLedger(ledger),
        },
      };
    }
    return this.cachedSummary.value;
  }

  /** The master seed would give away every deck, so it stays private unless every deal has been completed. */
  private publicSeed(): string | null {
    return this.status === 'finished' ? this.seed : null;
  }

  document(): MatchDocument {
    return { summary: this.summary(), seed: this.publicSeed(), events: this.events, reveals: this.reveals() };
  }

  export(): object {
    const open = this.openDeals();
    const kept = new Set(this.events.map((e) => e.seq));
    const decisions = readFileSync(this.file, 'utf8').split('\n').filter((l) => l.startsWith('{"k":"trace"'))
      .map((l) => (JSON.parse(l) as { t: DecisionTrace }).t)
      .filter((t) => open.has(t.hand >> 1) && kept.has(t.seq));
    const summary = this.summary();
    return {
      format: 'model-poker/match@1',
      exportedAt: new Date().toISOString(),
      note: 'Hole cards, deal seeds and model transcripts appear only for deals that have been played from both seats.',
      match: { id: this.id, number: this.number, status: this.status, createdAt: this.createdAt, endedAt: this.endedAt },
      settings: { ...this.settings, seed: this.publicSeed() },
      result: {
        pairs: summary.pairsDone, hands: summary.handsPlayed, redealtHands: this.voidedHands,
        netBbPer100: { A: summary.netBbPer100, B: summary.netBbPer100 === null ? null : 0 - summary.netBbPer100 },
        range95ForA: summary.range, players: summary.tally,
      },
      events: this.events,
      reveals: this.reveals(),
      // A repeated seq can only come from a voided hand; the last one written is the one that counted.
      decisions: [...new Map(decisions.map((t) => [t.seq, t])).values()],
    };
  }
}

export class MatchStore {
  readonly matches: MatchRecord[] = [];
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, 'matches');
    mkdirSync(this.dir, { recursive: true });
    for (const name of readdirSync(this.dir).filter((n) => n.endsWith('.jsonl')).sort()) {
      const record = MatchRecord.load(join(this.dir, name));
      if (record) this.matches.push(record);
    }
    this.matches.sort((a, b) => a.number - b.number);
  }

  create(settings: MatchSettings, seed: string): MatchRecord {
    const number = (this.matches.at(-1)?.number ?? 0) + 1;
    const id = `${String(number).padStart(4, '0')}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
    const file = join(this.dir, `${id}.jsonl`);
    if (existsSync(file)) throw new Error(`Match file ${id} already exists`);
    const head: Extract<Line, { k: 'match' }> = { k: 'match', id, number, seed, settings, createdAt: new Date().toISOString() };
    appendFileSync(file, `${JSON.stringify(head)}\n`);
    const record = new MatchRecord(file, head);
    this.matches.push(record);
    return record;
  }

  get(id: string): MatchRecord | undefined {
    return this.matches.find((m) => m.id === id);
  }

  /** Forget a match that was taken off the queue before its first hand. */
  discard(match: MatchRecord): void {
    if (match.events.length) throw new Error(`Match ${match.id} has been played and is kept`);
    this.matches.splice(this.matches.indexOf(match), 1);
    rmSync(join(this.dir, `${match.id}.jsonl`));
  }
}
