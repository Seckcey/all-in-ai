import { effect, signal } from '@preact/signals';
import { EDITION, type EngineHello, type EngineJob, type EngineMessage, type EngineReply } from '../../../shared/protocol.ts';
import { HOSTED_PROVIDERS, hostedModel, type HostedProvider } from '../../../shared/players.ts';
import { authorized, controller } from '../control.ts';
import { current, status } from '../state.ts';
import { isTimeout, pause, Unanswered, type Answer } from './answer.ts';
import { askHosted, listModels } from './hosted.ts';
import { keep, recall } from './keep.ts';
import { askOllama, lookForOllama, unload, wouldAsk, type OllamaState } from './ollama.ts';

/**
 * Runs the models for the table from this browser. The server sends one question at a time; the answer
 * comes from Ollama on this PC, or from a company's API with a key that stays in this browser.
 */
export type Running = 'off' | 'starting' | 'on' | 'reconnecting' | 'replaced' | 'other-tab';
export interface Account { key: string; state: 'none' | 'checking' | 'ready' | 'refused'; models: string[]; message: string; aside: string }

export const running = signal<Running>('off');
export const ollama = signal<OllamaState>({ state: 'unknown' });
/** The model that is thinking right now. */
export const thinking = signal<string | null>(null);
/** The last thing that went wrong, in the provider's own words. Shown on this PC only. */
export const mishap = signal<string | null>(null);

const none = (): Account => ({ key: '', state: 'none', models: [], message: '', aside: '' });
export const accounts = signal(Object.fromEntries(HOSTED_PROVIDERS.map((p) => [p, none()])) as Record<HostedProvider, Account>);
const account = (p: HostedProvider, change: Partial<Account>) => { accounts.value = { ...accounts.peek(), [p]: { ...accounts.peek()[p], ...change } }; };

// ---------------------------------------------------------------- what this PC can offer

export async function look(): Promise<void> {
  ollama.value = { state: 'looking' };
  ollama.value = await lookForOllama();
  offerAgain();
}

export async function addKey(provider: HostedProvider, key: string): Promise<boolean> {
  account(provider, { ...none(), key: key.trim(), state: 'checking' });
  try {
    account(provider, { state: 'ready', models: await listModels(provider, key.trim()) });
    keep(`key.${provider}`, key.trim());
    offerAgain();
    return true;
  } catch (error) {
    const { message, aside } = error as Unanswered;
    // A key that worked before may only be out of reach for a moment, so it is not thrown away.
    account(provider, { state: 'refused', message, aside: aside ?? '' });
    return false;
  }
}

export function removeKey(provider: HostedProvider): void {
  account(provider, none());
  keep(`key.${provider}`, null);
  offerAgain();
}

function hello(): EngineHello {
  const here = ollama.peek();
  const agent = navigator as Navigator & { userAgentData?: { platform?: string } };
  return {
    edition: EDITION,
    ollama: here.state === 'ready' ? here.version : '',
    platform: agent.userAgentData?.platform || navigator.platform || '',
    models: [
      ...(here.state === 'ready' ? here.models : []),
      ...HOSTED_PROVIDERS.flatMap((p) => accounts.peek()[p].models.map((m) => ({ name: `${p}/${m}`, digest: '', quantization: '' }))),
    ],
  };
}

/** Everything this PC could run right now, as player ids. */
export const offered = (): string[] => hello().models.map((m) => m.name);

// ---------------------------------------------------------------- the connection

let session: AbortController | null = null;
let link: AbortController | null = null;
/** What the server calls this PC while it is connected. */
let engine = '';
let sent = '';
let refreshing = false;

export async function start(): Promise<void> {
  if (running.peek() !== 'off' && running.peek() !== 'replaced' && running.peek() !== 'other-tab') return;
  running.value = 'starting';
  mishap.value = null;
  const saved = HOSTED_PROVIDERS.filter((p) => accounts.peek()[p].key && accounts.peek()[p].state !== 'ready');
  await Promise.all([look(), ...saved.map((p) => addKey(p, accounts.peek()[p].key))]);
  if (!offered().length) { running.value = 'off'; return; }
  keep('engine', 'on');
  session = new AbortController();
  const { signal: over } = session;
  if (!navigator.locks) return stayConnected(over);
  // The lock keeps a second tab from taking over, and keeps the browser from putting this one to sleep.
  await navigator.locks.request('model-poker-engine', { ifAvailable: true }, async (lock) => {
    if (lock) await stayConnected(over);
    else running.value = 'other-tab';
  });
}

export function stop(): void {
  keep('engine', null);
  goodbye();
  session?.abort();
  session = null;
  running.value = 'off';
  unload();
}

/** The server would find out by itself, but a proxy in between can keep a closed line looking open for a while. */
function goodbye(): void {
  if (!engine) return;
  void fetch(`/api/control/engine/${engine}/leave`, { method: 'POST', headers: authorized(), keepalive: true }).catch(() => {});
  engine = '';
  if (status.value) status.value = { ...status.value, engine: { ...status.value.engine, online: false } };
}

/** Tell the server when this PC can run more or fewer models than it said before. */
function offerAgain(): void {
  if (running.peek() !== 'on' || !link || JSON.stringify(hello()) === sent) return;
  if (!offered().length) { stop(); return; }
  refreshing = true;
  link.abort();
}

async function stayConnected(over: AbortSignal): Promise<void> {
  let wait = 1000;
  while (!over.aborted) {
    const since = Date.now();
    const ended = await connect(over);
    if (over.aborted) return;
    if (ended === 'replaced') { keep('engine', null); running.value = 'replaced'; return; }
    if (ended === 'locked') { running.value = 'off'; return; }
    if (ended === 'refresh') continue;
    running.value = 'reconnecting';
    if (Date.now() - since > 30_000) wait = 1000;
    await pause(wait, over).catch(() => {});
    wait = Math.min(wait * 2, 15_000);
  }
}

async function connect(over: AbortSignal): Promise<'replaced' | 'lost' | 'refresh' | 'locked'> {
  const mine = link = new AbortController();
  const hangUp = () => mine.abort();
  over.addEventListener('abort', hangUp, { once: true });
  const jobs = new Map<string, AbortController>();
  let quiet = 0;
  // The server says something every 15 seconds. Longer silence means the line is dead.
  const listen = () => { clearTimeout(quiet); quiet = window.setTimeout(hangUp, 50_000); };
  refreshing = false;
  try {
    sent = JSON.stringify(hello());
    listen();
    const response = await fetch('/api/control/engine', { method: 'POST', headers: authorized(), body: sent, signal: mine.signal });
    if (response.status === 401) return 'locked';
    if (!response.ok || !response.body) return 'lost';
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return 'lost';
      listen();
      buffer += value;
      for (let cut; (cut = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(cut + 2)) {
        const line = buffer.slice(0, cut);
        if (!line.startsWith('data: ')) continue;
        const message = JSON.parse(line.slice(6)) as EngineMessage;
        if (message.type === 'welcome') { engine = message.engine; running.value = 'on'; }
        else if (message.type === 'replaced') return 'replaced';
        else if (message.type === 'cancel') jobs.get(message.job)?.abort();
        else void work(message.job, engine, jobs);
      }
    }
  } catch {
    return refreshing ? 'refresh' : 'lost';
  } finally {
    clearTimeout(quiet);
    over.removeEventListener('abort', hangUp);
    mine.abort();
    for (const job of jobs.values()) job.abort();
    thinking.value = null;
  }
}

async function work(job: EngineJob, engine: string, jobs: Map<string, AbortController>): Promise<void> {
  const abort = new AbortController();
  jobs.set(job.id, abort);
  const clock = setTimeout(() => abort.abort(new DOMException('Out of time', 'TimeoutError')), job.timeoutMs);
  const started = performance.now();
  thinking.value = job.model;
  let reply: EngineReply;
  try {
    reply = { job: job.id, ok: true, ...await answer(job, abort.signal) };
    mishap.value = null;
  } catch (error) {
    const late = isTimeout(abort.signal.reason) && !(error instanceof Unanswered);
    if (abort.signal.aborted && !isTimeout(abort.signal.reason)) return; // Called off by the server.
    const ms = Math.round(performance.now() - started);
    if (late) reply = { job: job.id, ok: false, failure: 'timeout', message: `No answer within ${Math.round(job.timeoutMs / 100) / 10} seconds`, ms };
    else if (error instanceof Unanswered) {
      mishap.value = error.aside || null;
      reply = { job: job.id, ok: false, failure: error.failure, message: error.message, ms, ...(error.lost && { lost: true }) };
    } else {
      console.error(error);
      reply = { job: job.id, ok: false, failure: 'model_error', message: 'The reply could not be read', ms };
    }
  } finally {
    clearTimeout(clock);
    jobs.delete(job.id);
    if (!jobs.size) thinking.value = null;
  }
  await deliver(engine, reply);
}

async function answer(job: EngineJob, stop: AbortSignal): Promise<Answer> {
  const hosted = hostedModel(job.model);
  if (!hosted) return askOllama(job, stop);
  const { key } = accounts.peek()[hosted.provider];
  if (!key) throw new Unanswered('unavailable', 'The PC that runs the models no longer has a key for this one.');
  // Nothing to load: a hosted model is always warm, and its key was checked when it was added.
  if (job.kind === 'warm') return { text: '', promptTokens: 0, replyTokens: 0, ms: 0, outside: '' };
  return askHosted(hosted.provider, hosted.model, key, job, stop);
}

/** An answer took seconds of work, so a hiccup on the way back is worth a few more tries. */
async function deliver(engine: string, reply: EngineReply): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(`/api/control/engine/${engine}/reply`, { method: 'POST', headers: authorized(), body: JSON.stringify(reply) });
      if (response.status < 500) return;
    } catch { /* Try again. */ }
    await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
  }
}

// ---------------------------------------------------------------- staying awake

let screen: { release(): Promise<void>; released: boolean } | null = null;
async function stayAwake(): Promise<void> {
  const needed = running.peek() === 'on' && current.peek() !== null && !document.hidden;
  if (needed && (!screen || screen.released)) screen = await navigator.wakeLock?.request('screen').catch(() => null) ?? null;
  else if (!needed && screen && !screen.released) { await screen.release().catch(() => {}); screen = null; }
}

/** Load saved keys, and go on running the models if this PC was doing that before the page was reloaded. */
export async function resume(): Promise<void> {
  for (const p of HOSTED_PROVIDERS) {
    const key = recall(`key.${p}`);
    if (key) account(p, { key });
  }
  effect(() => { void running.value; void current.value; void stayAwake(); });
  document.addEventListener('visibilitychange', () => void stayAwake());
  addEventListener('pagehide', goodbye);
  addEventListener('beforeunload', (e) => { if (running.peek() === 'on' && current.peek() !== null) e.preventDefault(); });
  if (controller.peek().state !== 'open') return;
  if (recall('engine') && !(await wouldAsk())) await start();
  else for (const p of HOSTED_PROVIDERS) if (accounts.peek()[p].key) void addKey(p, accounts.peek()[p].key);
}
