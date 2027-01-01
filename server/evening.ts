import { join } from 'node:path';
import { billing, outcome, programme, type Entry, type EveningStatus } from '../shared/evening.ts';
import { loadJson, saveJson } from './files.ts';
import type { MatchStore } from './match/store.ts';
import type { Table } from './match/table.ts';
import type { Note } from './push.ts';

const MINUTE = 60_000;
/** A PC that reconnects or a company that is busy for a moment is nothing to wake anybody for. */
const PATIENCE = 3 * MINUTE;
/** The slowest model that is still playing by the rules needs less than this for a move. */
const SILENCE = 15 * MINUTE;
/** When things go wrong again and again, one message is enough for a while. */
const NOT_AGAIN = 30 * MINUTE;
/** How long to wait before the table tries by itself whether a model is back. It takes longer every time. */
const RETRY = [2, 4, 8, 16, 30].map((m) => m * MINUTE);

interface Saved { since: string; matches: string[]; over: boolean; /** Entries whose end has been reported. */ told: string[] }
/** "every" is only for those who want to hear about each match. */
export type Tell = (note: Note, to: 'all' | 'every') => void;

const span = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / MINUTE)), h = Math.floor(minutes / 60), m = minutes % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
};

/** Where there is more about it: the last match, or the leaderboard for a whole climb. */
const pageOf = ({ climb, state, matches }: Entry): string => (climb && state === 'done' ? '/leaderboard' : `/match/${matches.at(-1)!.id}`);

/**
 * Keeps an eye on the table while nobody else does. An evening is whatever has been dealt since the table was last
 * empty: this remembers what was on, says when it is over, and calls for help when the table is stuck.
 */
export class Evening {
  private readonly file: string;
  private readonly store: MatchStore;
  private readonly table: Table;
  private readonly engine: { readonly stalled: boolean };
  private readonly tell: Tell;
  private now: Saved | null;
  /** The last sign of life from the table. */
  private life = { sign: '', at: 0, tried: 0, retries: 0 };
  private alarm = { on: false, at: -Infinity, told: false };

  constructor(dataDir: string, store: MatchStore, table: Table, engine: { readonly stalled: boolean }, tell: Tell) {
    this.file = join(dataDir, 'evening.json');
    this.store = store;
    this.table = table;
    this.engine = engine;
    this.tell = tell;
    this.now = loadJson<Saved>(this.file);
  }

  get status(): EveningStatus | null {
    if (!this.now) return null;
    const { since, over } = this.now, used: EveningStatus['used'] = {}, matches = this.now.matches.filter((id) => this.store.get(id));
    for (const id of matches) {
      const match = this.store.get(id)!, usage = match.usage();
      for (const side of ['A', 'B'] as const) {
        if (!usage[side].counted) continue;
        const so = (used[match.settings.players[side]] ??= { read: 0, written: 0 });
        so.read += usage[side].read;
        so.written += usage[side].written;
      }
    }
    return { since, over, matches, used };
  }

  private entries(): Entry[] {
    const matches = this.now!.matches.flatMap((id) => this.store.get(id)?.summary() ?? []);
    return programme(this.now!.matches, matches);
  }

  /** Take note of what has changed. Called whenever anything has, so it only does the work when there is some. */
  look(now = Date.now()): void {
    const open = this.store.matches.filter((m) => !m.isOver).map((m) => m.id), before = JSON.stringify(this.now);
    if (open.length && (!this.now || this.now.over)) this.now = { since: new Date(now).toISOString(), matches: open, over: false, told: [] };
    if (!this.now || this.now.over) return;
    const evening = this.now;
    evening.matches.push(...open.filter((id) => !evening.matches.includes(id)));

    const entries = this.entries(), ended = entries.filter((e) => (e.state === 'done' || e.state === 'off') && !evening.told.includes(e.id));
    evening.told.push(...ended.map((e) => e.id));
    const next = entries.find((e) => e.state === 'now' || e.state === 'next'), played = entries.filter((e) => e.state === 'done').length;
    if (!open.length) {
      evening.over = true;
      // Whoever has just ended the last match themselves does not have to be told.
      const last = ended.at(-1);
      if (last?.state === 'done' || last?.matches.some((m) => this.table.failed.has(m.id))) this.tell(this.closing(entries, now), 'all');
    } else for (const entry of ended) {
      if (entry.state === 'done') this.tell({ title: this.outcome(entry), body: `${played} of ${entries.length} played.${next ? ` Next: ${billing(next)}.` : ''}`, url: pageOf(entry), tag: 'result' }, 'every');
    }
    if (JSON.stringify(evening) !== before) saveJson(this.file, evening);
  }

  private outcome(entry: Entry): string { return outcome(entry, this.store.matches.map((m) => m.summary())); }

  private closing(entries: Entry[], now: number): Note {
    const last = entries.at(-1)!, took = span(now - Date.parse(this.now!.since));
    if (entries.length === 1) return { title: this.outcome(last), body: `The ${last.climb ? 'climb' : 'match'} is over. It took ${took}.`, url: pageOf(last), tag: 'result' };
    const played = entries.filter((e) => e.state === 'done'), few = played.slice(-4).map((e) => this.outcome(e));
    return {
      title: 'The evening is over', url: '/tonight', tag: 'result',
      body: `${played.length === entries.length ? `All ${entries.length}` : `${played.length} of ${entries.length}`} matches were played in ${took}. ${few.join('. ')}.${played.length > few.length ? ` And ${played.length - few.length} more.` : ''}`,
    };
  }

  /** Called every now and then, because a table that is stuck does not say so. */
  tick(now = Date.now()): void {
    this.look(now);
    const match = this.table.currentMatch;
    if (!match) { this.alarm.on = false; return; }
    const { trouble } = this.table, sign = `${match.id}:${match.events.length}`, byHand = match.status === 'paused' && !trouble;
    if (sign !== this.life.sign || byHand) {
      const moving = sign !== this.life.sign && this.life.sign !== '';
      this.life = { sign, at: now, tried: now, retries: 0 };
      if (this.alarm.on && moving) this.goesOn();
      return;
    }
    const quiet = now - this.life.at, blocked = trouble !== null || this.engine.stalled;
    if (!this.alarm.on && quiet >= (blocked ? PATIENCE : SILENCE)) {
      this.alarm.on = true;
      this.alarm.told = now - this.alarm.at >= NOT_AGAIN;
      if (this.alarm.told) {
        this.alarm.at = now;
        this.tell({ title: 'The table is stuck', body: this.reason(trouble), url: '/', tag: 'stuck', urgent: true }, 'all');
      }
    }
    // The money or the company may be back by itself, and trying costs nothing.
    if (trouble && now - this.life.tried >= RETRY[Math.min(this.life.retries, RETRY.length - 1)]) {
      this.life.tried = now;
      this.life.retries++;
      this.table.resume(match.id);
    }
  }

  private reason(trouble: string | null): string {
    if (trouble) return `${trouble} The table keeps trying by itself.`;
    if (this.engine.stalled) return 'No PC is running the models. The match goes on as soon as one is back.';
    return `Nothing has happened for ${SILENCE / MINUTE} minutes.`;
  }

  private goesOn(): void {
    this.alarm.on = false;
    const entry = this.now && this.entries().find((e) => e.state === 'now');
    if (entry && this.alarm.told) this.tell({ title: 'The table is moving again', body: `${billing(entry)}.`, url: '/', tag: 'stuck' }, 'all');
  }
}
