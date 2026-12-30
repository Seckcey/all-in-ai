export interface Answer {
  text: string;
  promptTokens: number;
  replyTokens: number;
  /** How long the model took, without loading it and without waiting for a turn at a busy provider. */
  ms: number;
}

/**
 * The model gave no answer. The message is shown to every spectator, so it is always our own wording:
 * what a provider or program says can contain part of a key or a path on this PC, and stays here in `aside`.
 */
export class Unanswered extends Error {
  readonly failure: 'model_error' | 'unavailable';
  readonly aside: string;
  constructor(failure: 'model_error' | 'unavailable', message: string, aside = '') {
    super(message);
    this.failure = failure;
    this.aside = aside;
  }
}

export const isTimeout = (reason: unknown): boolean => reason instanceof DOMException && reason.name === 'TimeoutError';

export const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const stop = () => { clearTimeout(timer); reject(signal.reason); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
