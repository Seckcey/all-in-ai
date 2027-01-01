import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { editionFor, type Effort, type EngineHello, type EngineJob, type EngineMessage, type EngineReply, type FallbackCause } from '../../shared/protocol.ts';

export interface ModelRequest {
  model: string;
  system: string;
  user: string;
  schema: object;
  temperature: number;
  seed: number;
  timeoutMs: number;
  /** Longest answer, in tokens. */
  room?: number;
  /** How much the model can keep in mind at once, in tokens, if that is more than usual. */
  memory?: number;
  /** How much a hosted model is to think. */
  effort?: Effort;
  signal?: AbortSignal;
  /** Called every time the question goes out: more than once if a PC drops out before answering. */
  onAsk?: () => void;
}

export interface ModelReply {
  text: string;
  promptTokens: number;
  replyTokens: number;
  /** Time the model took on the PC that ran it, without the network in between. */
  ms: number;
  /** The model file on that PC, in its own words. */
  digest?: string;
  /** Signs of outside help the PC found in the response. Missing when it did not look. */
  outside?: string;
  /** What the company calls the model that answered, and how much thinking it was really asked for. */
  model?: string;
  effort?: Effort | 'none';
}

/** Whatever answers for the models. In production that is a browser on someone's PC. */
export interface Engine {
  chat(request: ModelRequest): Promise<ModelReply>;
}

/** The model itself let the player down, which the rules turn into a check or a fold. */
export class PlayerFailure extends Error {
  override name = 'PlayerFailure';
  readonly failure: FallbackCause;
  readonly ms: number | null;
  constructor(failure: FallbackCause, message: string, ms: number | null = null) {
    super(message);
    this.failure = failure;
    this.ms = ms;
  }
}

/** The PC running the models went away. Nobody's mistake at the table, so the question is asked again. */
class EngineLost extends Error {}

/** The model could not be asked at all: a refused API key, no credit, no such model. A person has to sort it out. */
export class ModelUnavailable extends Error {
  override name = 'ModelUnavailable';
  /** It had begun to think, and then the line dropped. So trying again is not free. */
  readonly lost: boolean;
  constructor(message: string, lost = false) {
    super(message);
    this.lost = lost;
  }
}

interface Pending {
  sentAt: number;
  settle: (reply: EngineReply) => void;
  fail: (error: unknown) => void;
}

interface Host {
  id: string;
  response: ServerResponse;
  hello: EngineHello;
  /** Model and system prompt pairs this PC has already loaded. */
  warmed: Set<string>;
  pending: Map<string, Pending>;
}

/** Added to the decision timeout before a silent PC is considered gone. A live one reports its own timeouts. */
const GRACE_MS = 15_000;
const WARM_MS = 240_000;

/**
 * Models are run by the PC of whoever holds the controller key, not by this server: small ones in
 * Ollama on that PC, hosted ones with the API keys kept in that PC's browser.
 * That PC's browser keeps one stream open; decisions go down it one at a time and come back as
 * plain text. The PC sees a single player's prompt per decision and never the deck or the game.
 */
export class EngineRoom implements Engine {
  private host: Host | null = null;
  private readonly arrivals = new Set<() => void>();
  private waiting = 0;
  private readonly onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
    setInterval(() => this.host?.response.write(': still here\n\n'), 15_000).unref();
  }

  get online(): boolean {
    return this.host !== null;
  }

  /** True while a decision is held up because no PC is connected. */
  get stalled(): boolean {
    return this.waiting > 0;
  }

  get hello(): EngineHello | null {
    return this.host?.hello ?? null;
  }

  has(model: string): boolean {
    return this.host?.hello.models.some((m) => m.name === model) ?? false;
  }

  /** Take over as the engine. The newest PC wins, so moving to another machine is one click there. */
  attach(response: ServerResponse, hello: EngineHello): void {
    const previous = this.host;
    const host: Host = { id: randomUUID(), response, hello, warmed: new Set(), pending: new Map() };
    this.host = host;
    if (previous) {
      this.tell(previous, { type: 'replaced' });
      previous.response.end();
      this.abandon(previous);
    }
    response.on('close', () => this.detach(host));
    this.tell(host, { type: 'welcome', engine: host.id });
    for (const arrive of [...this.arrivals]) arrive();
    this.onChange();
  }

  /** The PC says goodbye. A closed line means the same, but through a proxy that news can take a while. */
  leave(engine: string): boolean {
    const host = this.host;
    if (host?.id !== engine) return false;
    host.response.end();
    this.detach(host);
    return true;
  }

  /** A reply from the PC. Returns false when nobody is waiting for it any more. */
  settle(engine: string, reply: EngineReply): boolean {
    const pending = this.host?.id === engine ? this.host.pending.get(reply.job) : undefined;
    if (!pending) return false;
    pending.settle(reply);
    return true;
  }

  async chat(request: ModelRequest): Promise<ModelReply> {
    for (;;) {
      const host = await this.whenOnline(request.signal);
      // This was checked when the climb was dealt, but another PC can take over since then. An older page would ask for less thinking without saying so, and those answers would stand for good.
      if (request.effort && host.hello.edition < editionFor('ladder')) throw new ModelUnavailable('The PC with the models shows an old page. Reload it there.');
      try {
        // Loading a model takes seconds and says nothing about how it plays, so do it off the clock.
        const warmKey = `${request.model}\n${request.system}`;
        if (!host.warmed.has(warmKey)) {
          const warm = await this.send(host, { kind: 'warm', model: request.model, system: request.system, timeoutMs: WARM_MS, memory: request.memory }, request.signal);
          if (!warm.ok && warm.failure === 'unavailable') throw new ModelUnavailable(warm.message);
          host.warmed.add(warmKey);
        }
        const started = performance.now();
        request.onAsk?.();
        const reply = await this.send(host, {
          kind: 'chat', model: request.model, system: request.system, user: request.user, schema: request.schema,
          temperature: request.temperature, seed: request.seed, timeoutMs: request.timeoutMs, room: request.room, memory: request.memory, effort: request.effort,
        }, request.signal);
        // The PC keeps the time, but it cannot claim to have been slower than the round trip we saw.
        const ms = Math.round(Math.min(Math.max(0, reply.ms), performance.now() - started));
        if (!reply.ok && reply.failure === 'unavailable') throw new ModelUnavailable(reply.message, reply.lost);
        if (!reply.ok) throw new PlayerFailure(reply.failure as FallbackCause, reply.message, ms);
        const digest = host.hello.models.find((m) => m.name === request.model)?.digest;
        return { text: reply.text, promptTokens: reply.promptTokens, replyTokens: reply.replyTokens, ms, digest, outside: reply.outside, ...(reply.model && { model: reply.model }), ...(reply.effort && { effort: reply.effort }) };
      } catch (error) {
        if (!(error instanceof EngineLost)) throw error;
      }
    }
  }

  close(): void {
    this.host?.response.end();
  }

  private detach(host: Host): void {
    if (this.host === host) {
      this.host = null;
      this.onChange();
    }
    this.abandon(host);
  }

  private abandon(host: Host): void {
    for (const pending of [...host.pending.values()]) pending.fail(new EngineLost('The PC running the models disconnected'));
    host.pending.clear();
  }

  private tell(host: Host, message: EngineMessage): void {
    host.response.write(`data: ${JSON.stringify(message)}\n\n`);
  }

  private send(host: Host, job: Omit<Extract<EngineJob, { kind: 'warm' }>, 'id'> | Omit<Extract<EngineJob, { kind: 'chat' }>, 'id'>, signal?: AbortSignal): Promise<EngineReply> {
    const id = randomUUID();
    return new Promise<EngineReply>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        host.pending.delete(id);
      };
      const cancel = () => {
        done();
        this.tell(host, { type: 'cancel', job: id });
        reject(signal!.reason);
      };
      const timer = setTimeout(() => {
        done();
        reject(new EngineLost('The PC running the models went quiet'));
        host.response.destroy();
        this.detach(host);
      }, job.timeoutMs + GRACE_MS);
      host.pending.set(id, {
        sentAt: performance.now(),
        settle: (reply) => { done(); resolve(reply); },
        fail: (error) => { done(); reject(error); },
      });
      if (signal?.aborted) return cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      this.tell(host, { type: 'job', job: { id, ...job } as EngineJob });
    });
  }

  private async whenOnline(signal?: AbortSignal): Promise<Host> {
    if (this.host) return this.host;
    this.waiting++;
    this.onChange();
    try {
      while (!this.host) {
        await new Promise<void>((resolve, reject) => {
          const stop = () => { this.arrivals.delete(arrive); reject(signal!.reason); };
          const arrive = () => { this.arrivals.delete(arrive); signal?.removeEventListener('abort', stop); resolve(); };
          if (signal?.aborted) return stop();
          signal?.addEventListener('abort', stop, { once: true });
          this.arrivals.add(arrive);
        });
      }
      return this.host;
    } finally {
      this.waiting--;
      this.onChange();
    }
  }
}
