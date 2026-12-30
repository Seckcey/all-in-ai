import { signal } from '@preact/signals';
import { keep, recall } from './engine/keep.ts';

/** The controller key, kept in this browser. Everything that changes a match needs it; watching does not. */
export const controller = signal<{ key: string; state: 'locked' | 'checking' | 'open'; message: string }>({ key: '', state: 'locked', message: '' });

export class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const authorized = (): Record<string, string> => ({ authorization: `Bearer ${controller.peek().key}`, 'content-type': 'application/json' });

export async function control<T = unknown>(path: string, body: object = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/control/${path}`, { method: 'POST', headers: authorized(), body: JSON.stringify(body) });
  } catch {
    throw new Refusal(0, 'The server could not be reached. Check the connection and try again.');
  }
  const answer = await response.json().catch(() => ({})) as T & { error?: string };
  if (response.status === 401 && controller.peek().state === 'open') lock(answer.error);
  if (!response.ok) throw new Refusal(response.status, answer.error ?? 'The server did not accept that.');
  return answer;
}

export async function unlock(key: string): Promise<boolean> {
  controller.value = { key: key.trim(), state: 'checking', message: '' };
  try {
    await control('key');
    controller.value = { ...controller.peek(), state: 'open' };
    keep('controller', key.trim());
    return true;
  } catch (error) {
    const { status, message } = error as Refusal;
    controller.value = { key: '', state: 'locked', message };
    if (status === 401) keep('controller', null);
    return false;
  }
}

export function lock(message = ''): void {
  controller.value = { key: '', state: 'locked', message };
  keep('controller', null);
}

/** Pick up where this PC left off. */
export async function unlockAgain(): Promise<boolean> {
  const key = recall('controller');
  return key ? unlock(key) : false;
}
