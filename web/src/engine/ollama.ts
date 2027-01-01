import type { EngineHello, EngineJob } from '../../../shared/protocol.ts';
import { PLAYERS } from '../../../shared/players.ts';
import { helpers, Unanswered, type Answer } from './answer.ts';

/** Ollama on the PC this page is open on. */
const HERE = 'http://127.0.0.1:11434';
export const HOUSE_MODELS = PLAYERS.filter((p) => p.provider === 'ollama').map((p) => p.id);

export type OllamaState =
  | { state: 'unknown' | 'looking' }
  | { state: 'ready'; version: string; models: EngineHello['models']; missing: string[] }
  /** The browser was told not to let this site reach the PC. */
  | { state: 'denied' }
  /** Ollama is running, but turns this site away. */
  | { state: 'refused' }
  /** Nothing answers. */
  | { state: 'absent' };

/** Chrome asks the visitor before a site may talk to programs on their PC, and wants to be told that is the plan. */
const reach = (path: string, init: RequestInit = {}): Promise<Response> =>
  fetch(HERE + path, { ...init, targetAddressSpace: 'loopback' } as RequestInit);

async function permission(): Promise<PermissionState | null> {
  for (const name of ['loopback-network', 'local-network-access']) {
    try { return (await navigator.permissions.query({ name: name as PermissionName })).state; } catch { /* This browser has no such permission. */ }
  }
  return null;
}

/** True when asking for Ollama now would make the browser ask the visitor first. A page served from this PC may always ask. */
export const wouldAsk = async (): Promise<boolean> =>
  !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && (await permission()) === 'prompt';

/** Find out whether the house models can run here and, if not, exactly what is in the way. */
export async function lookForOllama(): Promise<OllamaState> {
  try {
    const signal = AbortSignal.timeout(60_000);
    const { version } = await (await reach('/api/version', { signal })).json() as { version: string };
    const { models } = await (await reach('/api/tags', { signal })).json() as {
      models: { name: string; digest?: string; details?: { quantization_level?: string } }[];
    };
    // Only the models that play here are mentioned to the server. What else is installed is nobody's business.
    const ours = models.filter((m) => HOUSE_MODELS.includes(m.name))
      .map((m) => ({ name: m.name, digest: m.digest ?? '', quantization: m.details?.quantization_level ?? '' }));
    return { state: 'ready', version, models: ours, missing: HOUSE_MODELS.filter((id) => !ours.some((m) => m.name === id)) };
  } catch {
    if ((await permission()) === 'denied') return { state: 'denied' };
    try {
      // Without asking to read the reply, a request succeeds as soon as anything is listening.
      await reach('/', { mode: 'no-cors', signal: AbortSignal.timeout(5000) });
      return { state: 'refused' };
    } catch {
      return { state: 'absent' };
    }
  }
}

/** Long enough to survive a pause in play, short enough to give the memory back afterwards. */
const KEEP_LOADED = '30m';
const used = new Set<string>();

export async function askOllama(job: EngineJob, signal: AbortSignal): Promise<Answer> {
  const chat = job.kind === 'chat';
  used.add(job.model);
  const started = performance.now();
  let response: Response;
  try {
    response = await reach('/api/chat', {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: job.model, stream: false, keep_alive: KEEP_LOADED,
        // Warming up loads the model and reads the rules, so the first decision costs the same as any other.
        messages: [{ role: 'system', content: job.system }, ...(chat ? [{ role: 'user', content: job.user }] : [])],
        ...(chat && { format: job.schema }),
        options: { num_ctx: job.memory ?? 2048, num_predict: chat ? job.room ?? 60 : 1, ...(chat && { temperature: job.temperature, seed: job.seed }) },
      }),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Unanswered('unavailable', 'Ollama stopped answering on the PC that runs the models.');
  }
  const body = await response.json().catch(() => ({})) as {
    message?: { content?: string; tool_calls?: { function?: { name?: string } }[] }; error?: string;
    load_duration?: number; prompt_eval_count?: number; eval_count?: number;
  };
  if (response.status === 404) throw new Unanswered('unavailable', `Ollama does not have ${job.model}.`, body.error);
  if (response.status === 403) throw new Unanswered('unavailable', 'Ollama turned this site away.', body.error);
  if (!response.ok) throw new Unanswered('model_error', 'Ollama reported an error', body.error);
  return {
    text: body.message?.content ?? '', promptTokens: body.prompt_eval_count ?? 0, replyTokens: body.eval_count ?? 0,
    ms: Math.max(0, Math.round(performance.now() - started - (body.load_duration ?? 0) / 1e6)),
    outside: helpers((body.message?.tool_calls ?? []).map((c) => c.function?.name)),
    // These small models have no setting for how much they think. Where everybody else is asked for a level, that belongs on record.
    ...(chat && job.effort && { effort: 'none' as const }),
  };
}

/** Give the memory back straight away. */
export function unload(): void {
  for (const model of used) void reach('/api/generate', { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }), keepalive: true }).catch(() => {});
  used.clear();
}
