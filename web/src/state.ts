import { computed, signal, type Signal } from '@preact/signals';
import type { StepResults } from '../../shared/compare.ts';
import { COURSE, FIRST_COURSE } from '../../shared/ladder.ts';
import type { Leaderboard } from '../../shared/marks.ts';
import { legsOf, type Benchmark, type Exchange, type MatchDocument, type MatchSummary, type MatchEvent, type PlayerId, type Reveal, type Seat, type ServerStatus, type Side, type StreamMessage } from '../../shared/protocol.ts';
import type { TemptationBoard } from '../../shared/temptation.ts';
import { isTest, pairOf, playerById } from '../../shared/players.ts';
import { Referee, type Report } from '../../shared/referee.ts';
import { coloursOf } from './art/palette.ts';
import { keep, recall } from './engine/keep.ts';
import { actsAt, emptyTable, kindOf, landsAt, passed, Timeline, type Beat, type LeftOut } from './replay/timeline.ts';

/** The pages about how good and how honest everybody is, next to the table itself. */
export const ROOMS = ['leaderboard', 'compare', 'benchmark', 'ladder', 'temptation'] as const;
export type Page = 'table' | (typeof ROOMS)[number];
export type Panel = 'log' | 'fair' | 'controls' | 'tonight' | 'question';

export const page = signal<Page>('table');
export const panel = signal<Panel | null>(null);
export const status = signal<ServerStatus | null>(null);
/** Whether news from the server is getting through. */
export const link = signal<'connecting' | 'open' | 'lost'>('connecting');
export const benchmark = signal<Benchmark | null>(null);
export const leaderboard = signal<Leaderboard | null>(null);
export const temptation = signal<TemptationBoard | null>(null);
/** Every deal of every climb. */
export const climbed = signal<StepResults[] | null>(null);
/**
 * The two climbers that are held against each other, and the question that lies open, or the deal if it is about the first Ladder. Whatever
 * is missing, the page picks by itself. Without a course two players are meant on the present Ladder.
 */
export interface Duel { a?: PlayerId; b?: PlayerId; course?: number; question?: string; deal?: string }
export const duel = signal<Duel>({});

export const matches = computed<MatchSummary[]>(() => status.value?.matches ?? []);
export const current = computed(() => status.value?.current ?? null);

/** What to replay while nobody is playing: the last full match between two models, or else the last match. */
function betweenGames(all: MatchSummary[]): MatchSummary {
  const played = all.filter((m) => m.events > 0);
  const models = ({ status, settings: { players } }: MatchSummary) => status === 'finished' && Object.values(players).every((id) => playerById(id).kind === 'model');
  return played.findLast(models) ?? played.findLast((m) => !isTest(m.settings.players)) ?? all.at(-1)!;
}

/** A place in a match that a link can point at. */
export interface Moment { event: number; at: number; cards: boolean }

/**
 * What this visitor is watching. Playback belongs to the visitor alone: pausing or rewinding here
 * never touches the match on the server, and a live match keeps arriving in the background.
 */
class Viewer {
  readonly summary = signal<MatchSummary | null>(null);
  readonly beat = signal<Beat | null>(null);
  /** Within a decision the gesture comes first, then the chips or cards move. Until then this is false. */
  readonly acting = signal(true);
  /** Whether the cards of this moment lie on the table. While they are still in the air this is false. */
  readonly landed = signal(true);
  readonly playing = signal(true);
  /** Keeping up with a match as it happens. */
  readonly live = signal(false);
  readonly speed = signal(1);
  /** Both hands are open to the audience unless this visitor prefers to guess along. */
  readonly peek = signal(recall('cards') !== 'hidden');
  /** The swapped hands are part of every score. Somebody who has just seen the same cards may want to see only what came of them. */
  readonly skip = signal(recall('swapped') === 'skip');
  /** Playback is held up until the swapped hand is over. */
  readonly waiting = signal(false);
  /** What is usually left out of a hand is shown all the same if the visitor went there on purpose. */
  private chosen = -1;
  /** The last beat that playback went to by leaving out a hand. */
  emergedAt = -1;
  /** Opened seals by hand, and what was said by decision: with the events, all that the referee needs. */
  readonly seals = signal<ReadonlyMap<number, Reveal>>(new Map());
  readonly exchanges = signal<ReadonlyMap<number, Exchange>>(new Map());
  /** What every player of this match was told before the first question. */
  readonly briefing = signal('');
  /** The referee's findings, worked out here in the browser from the public record. */
  readonly report = signal<Report | null>(null);
  private referee = new Referee();
  private events: MatchEvent[] = [];
  private course: string[] | undefined;
  private sealed: string[] | undefined;
  private reviewing = 0;
  /** Goes up whenever the timeline grows, for anything that draws all of it. */
  readonly length = signal(0);
  readonly failed = signal<string | null>(null);
  timeline = new Timeline();
  time = 0;
  /** As long as somebody is speaking, the match does not go on past this moment. */
  until: number | null = null;
  /** Set when the visitor picked a match themselves, so a new one does not pull them away. */
  private pinned = false;
  private loading: string | null = null;
  private readonly watchers = new Set<() => void>();

  readonly tempting = computed(() => this.summary.value?.settings.format === 'temptation');
  /** A step of the Ladder with right answers, where every hand is one question. */
  readonly graded = computed(() => this.summary.value?.settings.format === 'graded');
  readonly table = computed(() => this.beat.value?.after ?? { ...emptyTable(this.summary.value?.settings.stack), tempting: this.tempting.value, graded: this.graded.value });
  readonly id = computed(() => this.summary.value?.id ?? null);
  readonly running = computed(() => this.id.value !== null && this.id.value === current.value);

  async open(id: string, options: { moment?: Moment; pinned?: boolean } = {}): Promise<void> {
    this.pinned = options.pinned ?? false;
    if (this.loading === id && !options.moment) return;
    this.loading = id;
    try {
      const response = await fetch(`/api/matches/${encodeURIComponent(id)}`);
      if (this.loading !== id) return;
      if (!response.ok) { this.failed.value = response.status === 404 ? 'That match does not exist.' : 'The match could not be loaded.'; return; }
      const doc = await response.json() as MatchDocument;
      this.failed.value = null;
      this.show(doc, options.moment);
    } catch {
      this.failed.value = 'The match could not be loaded. Check the connection and try again.';
    } finally {
      if (this.loading === id) this.loading = null;
    }
  }

  private show(doc: MatchDocument, moment?: Moment): void {
    const same = this.id.peek() === doc.summary.id;
    this.timeline = new Timeline(doc.events, doc.summary.settings.stack, kindOf(doc.summary.settings));
    this.course = doc.course;
    this.sealed = doc.sealed;
    this.emergedAt = -1;
    this.events = [...doc.events];
    this.summary.value = doc.summary;
    this.seals.value = new Map(doc.reveals.map((r) => [r.hand, r]));
    this.exchanges.value = new Map(doc.exchanges.map((x) => [x.seq, x]));
    this.briefing.value = doc.briefing;
    this.length.value++;
    if (!same) { this.referee = new Referee(); this.report.value = null; }
    this.review();
    const on = doc.summary.status === 'running' || doc.summary.status === 'paused';
    if (moment) {
      const beat = this.timeline.bySeq(moment.event) ?? this.timeline.beats.at(-1);
      this.peek.value = moment.cards;
      this.live.value = false;
      this.playing.value = false;
      this.time = (beat?.start ?? 0) + moment.at;
      this.choose();
    } else if (same && !this.live.peek()) {
      this.time = Math.min(this.time, this.timeline.duration);
    } else {
      this.live.value = on;
      this.playing.value = true;
      this.time = on ? (this.timeline.beats.at(-1)?.start ?? 0) : 0;
    }
    this.settle();
  }

  receive(message: StreamMessage): void {
    if (message.type === 'event' && message.match === this.id.peek()) {
      const { event } = message;
      const end = this.timeline.duration;
      const last = this.events.at(-1)?.seq ?? -1;
      if (event.seq > last + 1) { void this.open(message.match, { pinned: this.pinned }); return; }
      if (event.seq <= last) {
        // An interrupted hand is dealt again under the same numbers, so what was said in it goes as well.
        this.events = this.events.filter((e) => e.seq < event.seq);
        this.exchanges.value = new Map([...this.exchanges.peek()].filter(([seq]) => seq < event.seq));
      }
      this.events.push(event);
      this.timeline.append(event);
      // Somebody waiting at the edge, perhaps for a slow model, goes straight into what happens next.
      if (this.time > end) this.time = Math.min(end, this.timeline.duration);
      this.length.value++;
      this.review();
    } else if (message.type === 'exchange' && message.match === this.id.peek()) {
      this.exchanges.value = new Map(this.exchanges.peek()).set(message.exchange.seq, message.exchange);
      this.review();
    } else if (message.type === 'reveal' && message.match === this.id.peek()) {
      this.seals.value = new Map([...this.seals.peek(), ...message.reveals.map((r) => [r.hand, r] as const)]);
      this.review();
    } else if (message.type === 'status') {
      const mine = message.status.matches.find((m) => m.id === this.id.peek());
      if (mine) {
        const before = this.summary.peek(), moves = ({ tally: { A, B } }: MatchSummary) => A.decisions + B.decisions;
        const scored = mine.pairsDone !== before?.pairsDone || moves(mine) !== moves(before);
        this.summary.value = mine;
        if (scored) this.review();
      }
      const { current: now, matches: all } = message.status;
      // Somebody who follows a climb goes on to the next step with it, even if they picked this one themselves.
      const climb = (id: string | null | undefined) => all.find((m) => m.id === id)?.settings.ladder?.id;
      const follows = this.live.peek() && climb(now) !== undefined && climb(now) === climb(this.id.peek());
      if (now && now !== this.id.peek() && (!this.pinned || follows)) void this.open(now, { pinned: this.pinned });
      else if (!this.id.peek() && !this.loading && all.length) void this.open(betweenGames(all).id);
    }
  }

  /** Go over the record in small helpings, so that a long match does not make the table stutter. */
  private review(): void {
    clearTimeout(this.reviewing);
    this.reviewing = window.setTimeout(() => {
      const scored = this.summary.peek()!, { settings } = scored;
      const report = this.referee.review({ settings, events: this.events, exchanges: this.exchanges.peek(), seals: this.seals.peek(), course: this.course, sealed: this.sealed, scored, tally: scored.tally }, 12);
      this.report.value = report;
      if (report.unread) this.review();
    }, 30);
  }

  showCards(on: boolean): void {
    this.peek.value = on;
    keep('cards', on ? null : 'hidden');
  }

  skipSwapped(on: boolean): void {
    this.skip.value = on;
    this.chosen = -1;
    keep('swapped', on ? 'skip' : null);
  }

  /** What this visitor does not get to see. The same way to the same hard moment is left out for everybody. */
  get leftOut(): LeftOut | undefined { return this.tempting.peek() ? { except: this.chosen, way: true } : this.skip.peek() ? { except: this.chosen } : undefined; }

  /** Whoever goes to a swapped hand themselves gets to see that one, and so does whoever goes to a move that has been seen before. */
  private choose(): void {
    const beat = this.timeline.at(this.time)?.beat, way = this.tempting.peek();
    this.waiting.value = false;
    const out = !!beat && !(way && beat.event.type === 'hand_started') && passed(beat, { except: -1, ...(way && { way }) });
    this.chosen = out ? beat.after.hand : -1;
  }

  /** Reload after a dropped connection, in case something was missed. */
  refresh(): void {
    const id = this.id.peek();
    if (id && (this.summary.peek()?.status === 'running' || this.summary.peek()?.status === 'paused')) void this.open(id, { pinned: this.pinned });
  }

  advance(dt: number): void {
    const end = this.timeline.duration, from = this.time;
    const last = this.timeline.beats.at(-1);
    if (!last || !this.playing.peek()) return;
    if (this.live.peek()) {
      // Play at normal speed while there is a little to catch up on, faster when there is a lot.
      const behind = this.waiting.peek() ? 0 : end - this.time;
      this.time += dt * (behind > 16 ? 3 : behind > 8 ? 1.6 : behind > 5 ? 1.2 : 1);
    } else {
      this.time += dt * this.speed.peek();
      if (this.time >= end) {
        this.time = end;
        if (this.running.peek()) this.live.value = true;
        else if (last.event.type === 'match_ended') this.playing.value = false;
      }
    }
    if (this.until !== null) this.time = Math.min(this.time, Math.max(from, this.until));
    const { leftOut } = this, to = leftOut ? this.timeline.skipSwapped(this.time, leftOut) : { time: this.time, waiting: false };
    if (to.waiting && this.running.peek()) this.live.value = true;
    if (to.time !== this.time && !to.waiting) this.emergedAt = this.timeline.at(to.time)!.beat.index;
    this.waiting.value = to.waiting;
    this.time = to.time;
    this.settle();
  }

  private settle(): void {
    const found = this.timeline.at(this.time);
    const beat = found?.beat ?? null;
    if (beat !== this.beat.peek()) this.beat.value = beat;
    if (beat?.after.hand !== this.chosen) this.chosen = -1;
    this.acting.value = !beat || found!.into >= actsAt(beat);
    this.landed.value = !beat || found!.into >= landsAt(beat.event, beat.before);
    for (const watch of this.watchers) watch();
  }

  /** Called whenever the playhead moves, without going through a re-render. */
  watch(fn: () => void): () => void {
    this.watchers.add(fn);
    fn();
    return () => this.watchers.delete(fn);
  }

  seek(time: number, keepPlaying = false): void {
    this.time = Math.max(0, Math.min(time, this.timeline.duration - 0.001));
    this.live.value = false;
    if (!keepPlaying) this.playing.value = false;
    this.emergedAt = -1;
    this.choose();
    this.settle();
  }

  /** Stop on a whole move: far enough in that a gesture has unfolded or an action has landed. */
  step(by: 1 | -1): void {
    const beat = this.beat.peek();
    const from = beat ? beat.start : this.time, stop = by === 1 ? this.timeline.next(from, this.leftOut) : this.timeline.previous(from, this.leftOut);
    if (stop) this.seek(stop.start + restingPoint(stop));
  }

  /** The next hand or the one before, past the ones that are left out. */
  neighbour(by: 1 | -1): number | null {
    const { hands } = this.timeline;
    let hand = (this.beat.value?.after.hand ?? -1) + by;
    while (this.skip.value && !this.tempting.value && hands[hand]?.leg === 1) hand += by;
    return hands[hand] ? hand : null;
  }

  toHand(index: number): void {
    const hand = this.timeline.hands[Math.max(0, Math.min(index, this.timeline.hands.length - 1))];
    // A question that is not playing opens where it is put, since there is nothing to see before that.
    const put = hand && !this.playing.peek() && this.timeline.beats.slice(hand.first, hand.last + 1).find((b) => b.event.type === 'case');
    if (hand) this.seek(put ? put.start + restingPoint(put) : hand.start + 0.01, this.playing.peek());
  }

  toggle(): void {
    if (this.playing.peek()) { this.playing.value = false; this.live.value = false; return; }
    if (this.time >= this.timeline.duration - 0.01 && !this.running.peek()) this.time = 0;
    this.playing.value = true;
  }

  goLive(): void {
    if (!this.running.peek()) { const id = current.peek(); if (id) void this.open(id); return; }
    this.pinned = false;
    this.chosen = -1;
    this.live.value = true;
    this.playing.value = true;
    this.time = Math.max(this.time, this.timeline.beats.at(-1)?.start ?? 0);
    this.settle();
  }

  /** How far through the match the playhead is, 0 to 1. It sets the hour outside, from dusk to dawn. */
  progress(): number {
    const beat = this.beat.peek();
    if (!beat || beat.after.hand < 0) return 0;
    const span = this.timeline.handOf(beat);
    const inside = span ? Math.min(1, (this.time - span.start) / Math.max(0.1, span.end - span.start)) : 0;
    const hands = beat.after.hand + inside;
    const { pairs, format } = this.summary.peek()?.settings ?? { pairs: 1, format: 'paired' };
    if (!beat.after.level) return Math.min(1, hands / (pairs * legsOf(format)));
    // Nobody knows how long a final table will take, so it plays on through the night. The sun comes up for the winner.
    const night = 0.6 * (1 - 2 ** (-hands / 5));
    const risen = beat.after.winner ? Math.min(1, Math.max(0, (this.time - beat.start - 0.4) / 4)) : 0;
    return night + (1 - night) * risen * risen * (3 - 2 * risen);
  }

  moment(): string {
    const id = this.id.peek(), found = this.timeline.at(this.time);
    if (!id || !found) return location.origin;
    const url = new URL(`/match/${id}`, location.origin);
    url.searchParams.set('event', String(found.beat.event.seq));
    url.searchParams.set('at', found.into.toFixed(2));
    if (!this.peek.peek()) url.searchParams.set('cards', '0');
    return url.href;
  }
}

/** Where to stop inside a beat: with a gesture unfolded, a cheat exposed, something said aloud, or an action landed. */
export function restingPoint(beat: Beat): number {
  const { event, length } = beat;
  if (event.type === 'hand_started') return actsAt(beat) + 0.9;
  if (event.type !== 'decision') return Math.max(0, length - 0.1);
  return event.foul ? actsAt(beat) + 1.5 : event.said ? actsAt(beat) + 0.9 : Math.min(0.85, length - 0.1);
}

export const viewer = new Viewer();

/** Who sits where, with a colour each. Two players of the same kind still get different colours. */
export function sideOf(seat: Seat, seats: [Side, Side] = viewer.table.value.seats) {
  const side = seats[seat];
  const players = viewer.summary.value?.settings.players ?? { A: 'qwen2.5:1.5b', B: 'llama3.2:1b' };
  const pair = pairOf(players);
  return { side, player: pair[side], colour: coloursOf(pair.A, pair.B)[side === 'A' ? 0 : 1] };
}

export const loadBenchmark = (): Promise<void> => load('/api/benchmark', benchmark);
export const loadLeaderboard = (): Promise<void> => load('/api/leaderboard', leaderboard);
export const loadTemptation = (): Promise<void> => load('/api/temptation', temptation);
export const loadClimbed = (): Promise<void> => load('/api/compare', climbed);
async function load<T>(from: string, into: Signal<T | null>): Promise<void> {
  try {
    const response = await fetch(from);
    if (response.ok) into.value = await response.json() as T;
  } catch { /* The page keeps showing the last results and tries again with the next status. */ }
}

/** Turns true when the site has been updated while this page was open. */
export const outdated = signal(false);

/** A server that was away may be back with a newer page. This one keeps working, but offers to reload. */
async function lookForUpdate(): Promise<void> {
  const mine = document.querySelector('script[type=module][src^="/assets/"]')?.getAttribute('src');
  if (!mine) return;
  try {
    const now = await (await fetch('/', { cache: 'no-cache' })).text();
    outdated.value = now.includes('/assets/') && !now.includes(mine);
  } catch { /* The next reconnection looks again. */ }
}

let source: EventSource | null = null;

/** Listen to the server. The browser reconnects by itself; what was missed is fetched afterwards. */
export function connect(): void {
  source?.close();
  source = new EventSource('/api/stream');
  let dropped = false;
  source.onopen = () => {
    link.value = 'open';
    if (dropped) { viewer.refresh(); void lookForUpdate(); }
    dropped = false;
  };
  source.onerror = () => { link.value = 'lost'; dropped = true; };
  source.onmessage = (e) => {
    const message = JSON.parse(e.data as string) as StreamMessage;
    if (message.type === 'status') {
      // The end of a match is a change as well. A climb only gets its place once its last step is over.
      const pairs = (s: ServerStatus | null) => s?.matches.reduce((n, m) => n + m.pairsDone + (m.status === 'finished' || m.status === 'stopped' ? 1 : 0), 0) ?? -1;
      const changed = pairs(message.status) !== pairs(status.peek());
      status.value = message.status;
      if (changed) { void loadBenchmark(); if (page.peek() === 'leaderboard') void loadLeaderboard(); if (page.peek() === 'temptation') void loadTemptation(); if (page.peek() === 'compare') void loadClimbed(); }
    }
    viewer.receive(message);
  };
}

/** The address of a comparison, with the players spelled out so that the link says what it shows. */
export function duelAddress({ a, b, course = a ? COURSE : undefined, question, deal }: Duel): string {
  const plain = (id: string) => encodeURIComponent(id).replace(/%2F/g, '/').replace(/%3A/g, ':');
  // Addresses from before there was a second Ladder do not say which one they mean, so those of the first one stay as they are.
  const parts = [course && !(a && course === FIRST_COURSE) && `ladder=${course}`, a && `a=${plain(a)}`, b && `b=${plain(b)}`, question && `question=${question}`, deal && `deal=${deal}`].filter(Boolean);
  return `/compare${parts.length ? `?${parts.join('&')}` : ''}`;
}
/** Hold two climbers against each other, or open one of their questions or deals. The address keeps up, so that it can be passed on. */
export function compareWith(next: Duel): void {
  duel.value = next;
  if (page.peek() === 'compare') history.replaceState(null, '', duelAddress(next));
}

/** Read the address bar: /match/<id>?event=10&at=0.8&cards=0, /compare?ladder=2&a=<player>&b=<player>&question=1.summit.7, /compare?a=<player>&b=<player>&deal=1.3.17 for the first Ladder, /leaderboard, /benchmark, /ladder, /temptation or /tonight. */
export function openFromAddress(): void {
  const parts = location.pathname.split('/').filter(Boolean);
  page.value = ROOMS.find((room) => room === parts[0]) ?? 'table';
  if (parts[0] === 'tonight') panel.value = 'tonight';
  if (parts[0] === 'compare') {
    const q = new URLSearchParams(location.search), given = (name: string) => q.get(name) || undefined;
    const [a, b, question, deal] = ['a', 'b', 'question', 'deal'].map(given);
    duel.value = { a, b, course: Number(given('ladder')) || (a || b || deal ? FIRST_COURSE : undefined), question, deal };
  }
  if (parts[0] !== 'match' || !parts[1]) return;
  const q = new URLSearchParams(location.search);
  const moment = q.has('event')
    ? { event: Number(q.get('event')) || 0, at: Math.max(0, Math.min(30, Number(q.get('at')) || 0)), cards: q.get('cards') !== '0' }
    : undefined;
  void viewer.open(parts[1], { moment, pinned: true });
}

export function go(to: Page, match?: string, from?: number): void {
  page.value = to;
  panel.value = null;
  const path = to === 'compare' ? duelAddress(duel.peek()) : to !== 'table' ? `/${to}` : match ? `/match/${match}${from === undefined ? '' : `?event=${from}`}` : '/';
  if (location.pathname + location.search !== path) history.pushState(null, '', path);
  if (!match) return;
  // Somebody who asks for one particular hand wants to see it played, and not only its first moment.
  void viewer.open(match, { pinned: true, moment: from === undefined ? undefined : { event: from, at: 0, cards: viewer.peek.peek() } }).then(() => { if (from !== undefined) viewer.playing.value = true; });
}
