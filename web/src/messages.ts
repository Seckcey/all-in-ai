import { signal } from '@preact/signals';
import { control, controller } from './control.ts';
import { keep, recall } from './engine/keep.ts';

/**
 * Messages on this device, for whoever does not want to sit and wait. They come through the browser's own message
 * service, so there is no app to install and no account to make.
 */
export type Device = 'able' | 'on' | 'blocked' | 'homescreen' | 'unable';
const phone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'apple' : /Android/.test(navigator.userAgent) ? 'android' : null;
export const onPhone = phone !== null;
const LABEL = phone === 'apple' ? (/iPhone/.test(navigator.userAgent) ? 'iPhone' : 'iPad') : phone === 'android' ? 'Android phone'
  : /Windows/.test(navigator.userAgent) ? 'Windows PC' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Computer';

const possible = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** An iPhone only lets a site send messages once it is on the Home Screen. */
const first = (): Device => (!possible ? (phone === 'apple' && !matchMedia('(display-mode: standalone)').matches ? 'homescreen' : 'unable') : Notification.permission === 'denied' ? 'blocked' : 'able');
export const device = signal<Device>(first());

const ask = async <T>(path: string, body: object): Promise<T> => {
  const response = await fetch(`/api/phones${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(answer.error ?? 'The server did not accept that.');
  return answer;
};

/** The line to this browser, if somebody has asked for messages here before. */
const line = async (): Promise<PushSubscription | null> => (possible ? (await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()) ?? null : null);

/** Whether the server still has this device on its list. */
export async function lookAtDevice(): Promise<void> {
  if (!recall('messages')) return;
  try {
    const subscription = await line();
    const { known } = subscription ? await ask<{ known: boolean }>('/known', { endpoint: subscription.endpoint }) : { known: false };
    device.value = known ? 'on' : first();
    if (!known) keep('messages', null);
  } catch { /* Nobody to ask right now. */ }
}

/** Some browsers never answer when their message service cannot be reached. Nobody should be left looking at "One moment". */
const PATIENCE_MS = 30_000;
const soon = <T>(work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new TooSlow('The message service of this browser does not answer. Try again in a moment.')), PATIENCE_MS);
  work.then(resolve, reject).finally(() => clearTimeout(timer));
});
class TooSlow extends Error {}

/** Put this device on the list: with a code, or without one where the controls are open. Has to follow a press of a button. */
export async function signUp(every: boolean, code?: string): Promise<void> {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') { device.value = first(); throw new Error(answer === 'denied' ? 'The browser does not allow messages from this site.' : 'The browser has to be told that messages are fine.'); }
  const { key } = await (await fetch('/api/phones')).json() as { key: string };
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready, options = { userVisibleOnly: true, applicationServerKey: key };
  let subscription: PushSubscription;
  try { subscription = await soon(pushManager.subscribe(options)); } catch (error) {
    if (error instanceof TooSlow) throw error;
    // It may still be tied to an older key of this server.
    await (await pushManager.getSubscription())?.unsubscribe();
    try { subscription = await soon(pushManager.subscribe(options)); } catch (again) { throw again instanceof TooSlow ? again : new Error('This browser could not set up messages. Some browsers have them switched off.'); }
  }
  const body = { subscription: subscription.toJSON(), every, label: LABEL };
  if (code === undefined) await control('phones/add', body); else await ask('', { ...body, code: code.replace(/\D/g, '') });
  keep('messages', 'on');
  device.value = 'on';
}

export async function signOff(): Promise<void> {
  const subscription = await line();
  if (subscription) { await ask('/leave', { endpoint: subscription.endpoint }).catch(() => {}); await subscription.unsubscribe(); }
  keep('messages', null);
  device.value = first();
}

export interface Listed { id: string; label: string; every: boolean; since: string }
export const devices = signal<Listed[]>([]);
export async function loadDevices(path = 'phones', body: object = {}): Promise<void> {
  if (controller.peek().state === 'open') devices.value = (await control<{ phones: Listed[] }>(path, body)).phones;
}

/** A message was pressed while the site is open in a tab. That tab may be running the models, so it is not loaded again. */
export function followMessages(open: () => void): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', ({ data }: MessageEvent<{ open?: unknown }>) => {
    if (typeof data?.open !== 'string' || !/^\/(?!\/)/.test(data.open)) return;
    history.pushState(null, '', data.open);
    open();
  });
  navigator.serviceWorker.startMessages();
}
