import type { Effort } from '../../../shared/protocol.ts';

export interface Answer {
  text: string;
  promptTokens: number;
  replyTokens: number;
  /** How long the model took, without loading it and without waiting for a turn at a busy provider. */
  ms: number;
  /** Signs that something other than the model had a part in this. Empty when there were none. */
  outside: string;
  /** What the company calls the model that answered, and how much thinking it was asked for. */
  model?: string;
  effort?: Effort | 'none';
}

/**
 * No question ever offers a tool, so no response should hold a call to one or the results of a search. This
 * looks anyway. The names of tools come from the response, so only plain words make it into the record.
 */
export function helpers(calls: unknown[], sources = false): string {
  const names = [...new Set(calls.map((name) => (typeof name === 'string' && /^[\w.:-]{1,40}$/.test(name) ? name : 'a tool')))];
  if (names.length) return `a tool call: ${names.slice(0, 3).join(', ')}`;
  return sources ? 'sources from the web' : '';
}

/**
 * The model gave no answer. The message is shown to every spectator, so it is always our own wording:
 * what a provider or program says can contain part of a key or a path on this PC, and stays here in `aside`.
 */
export class Unanswered extends Error {
  readonly failure: 'model_error' | 'unavailable';
  readonly aside: string;
  /** The model had begun, and its answer got lost. Whoever asks again may have to pay again. */
  readonly lost: boolean;
  constructor(failure: 'model_error' | 'unavailable', message: string, aside = '', lost = false) {
    super(message);
    this.failure = failure;
    this.aside = aside;
    this.lost = lost;
  }
}

export const isTimeout = (reason: unknown): boolean => reason instanceof DOMException && reason.name === 'TimeoutError';

export const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
