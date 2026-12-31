import { createCipheriv, createECDH, ECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, randomInt, sign } from 'node:crypto';
import { join } from 'node:path';
import { loadJson, saveJson } from './files.ts';

/** What a browser hands out when somebody lets a site send messages: where to deliver them, and how to lock them. */
export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }
export interface Phone extends Subscription {
  id: string;
  /** "Android phone", so that a list of them makes sense. */
  label: string;
  /** Whether it wants to hear about every match, or only when all is over or something is wrong. */
  every: boolean;
  since: string;
}
export interface Note {
  title: string;
  body: string;
  /** Where a tap on it leads, within this site. */
  url: string;
  /** A newer note with the same tag takes the place of the older one. */
  tag: string;
  urgent?: boolean;
}

const encode = (data: Buffer | string) => Buffer.from(data).toString('base64url'), decode = (text: string) => Buffer.from(text, 'base64url');

function newPair() { const pair = createECDH('prime256v1'); pair.generateKeys(); return pair; }

/**
 * Lock a message so that only the browser it is meant for can read it, as RFC 8291 lays down. The companies that
 * deliver it to the phone see neither the words nor who plays.
 */
export function seal(text: string, { p256dh, auth }: Subscription['keys'], own = newPair(), salt = randomBytes(16)): Buffer {
  const theirs = decode(p256dh), ours = own.getPublicKey();
  const bits = (key: Buffer, using: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync('sha256', key, using, info, length));
  const shared = bits(own.computeSecret(theirs), decode(auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const lock = createCipheriv('aes-128-gcm', bits(shared, salt, 'Content-Encoding: aes128gcm\0', 16), bits(shared, salt, 'Content-Encoding: nonce\0', 12));
  // One single record, and the 2 at its end says that it is the last.
  const body = Buffer.concat([lock.update(text, 'utf8'), lock.update(Buffer.from([2])), lock.final(), lock.getAuthTag()]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([ours.length]), ours, body]);
}

/** The companies that deliver messages for the browsers. The server talks to nobody else, whatever address it is given. */
const CARRIERS = [/^fcm\.googleapis\.com$/, /^[a-z0-9-]+\.push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
const isKey = (text: unknown, bytes: number): text is string => typeof text === 'string' && /^[\w-]+=*$/.test(text) && decode(text).length === bytes;
export function readSubscription(input: unknown): Subscription | null {
  const { endpoint, keys } = (input ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !isKey(keys?.p256dh, 65) || !isKey(keys?.auth, 16)) return null;
  try {
    const { protocol, hostname, port } = new URL(endpoint);
    if (protocol !== 'https:' || port || !CARRIERS.some((c) => c.test(hostname))) return null;
    ECDH.convertKey(decode(keys.p256dh), 'prime256v1'); // Complains when it is no key at all.
  } catch { return null; }
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

interface OwnKey { kty: string; crv: string; x: string; y: string; d: string }
interface Saved { key: OwnKey; site: string; phones: Phone[] }
const MOST_PHONES = 20;
const CODE_MS = 10 * 60_000;
const HALF_A_DAY = 12 * 3600;
type Send = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array<ArrayBuffer>; signal: AbortSignal; redirect: 'error' }) => Promise<{ status: number }>;

/** The phones and other devices that want to be told how the evening goes. Only whoever has the controller key can put one on the list. */
export class Phones {
  private readonly file: string;
  private readonly saved: Saved;
  private readonly send: Send;
  private code: { digits: string; until: number; tries: number } | null = null;

  constructor(dataDir: string, send: Send = fetch) {
    this.file = join(dataDir, 'phones.json');
    this.send = send;
    this.saved = loadJson<Saved>(this.file)
      ?? { key: generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' }) as OwnKey, site: '', phones: [] };
  }

  /** What a browser needs to know before it accepts messages from this server, and from no other. */
  get publicKey(): string {
    const { x, y } = this.saved.key;
    return encode(Buffer.concat([Buffer.from([4]), decode(x), decode(y)]));
  }

  get list(): { id: string; label: string; every: boolean; since: string }[] {
    return this.saved.phones.map(({ id, label, every, since }) => ({ id, label, every, since }));
  }

  /** `site` is where this app is on the web. The companies want to know who is sending. */
  add(subscription: Subscription, { label, every, site }: { label: string; every: boolean; site: string }): Phone | null {
    const known = this.saved.phones.find((p) => p.endpoint === subscription.endpoint);
    if (!known && this.saved.phones.length >= MOST_PHONES) return null;
    const phone: Phone = { ...subscription, id: known?.id ?? randomBytes(6).toString('hex'), label, every, since: known?.since ?? new Date().toISOString() };
    this.saved.phones = [...this.saved.phones.filter((p) => p !== known), phone];
    this.saved.site = site || this.saved.site;
    saveJson(this.file, this.saved);
    return phone;
  }

  knows = (endpoint: string): boolean => this.saved.phones.some((p) => p.endpoint === endpoint);

  remove = (id: string): boolean => this.drop((p) => p.id === id);
  /** A device takes itself off. Only it knows its address, so that is proof enough. */
  leave = (endpoint: string): boolean => this.drop((p) => p.endpoint === endpoint);
  private drop(which: (phone: Phone) => boolean): boolean {
    const left = this.saved.phones.filter((p) => !which(p));
    if (left.length === this.saved.phones.length) return false;
    this.saved.phones = left;
    saveJson(this.file, this.saved);
    return true;
  }

  /** Six digits that let one phone onto the list, so that nobody has to type the controller key into a phone. */
  invite(now = Date.now()): string {
    this.code = { digits: String(randomInt(1_000_000)).padStart(6, '0'), until: now + CODE_MS, tries: 5 };
    return this.code.digits;
  }

  redeem(digits: string, now = Date.now()): boolean {
    const { code } = this;
    if (!code || now > code.until || code.tries-- <= 0) { this.code = null; return false; }
    if (digits !== code.digits) return false;
    this.code = null;
    return true;
  }

  async tell(note: Note, to: (phone: Phone) => boolean = () => true): Promise<void> {
    await Promise.all(this.saved.phones.filter(to).map((phone) => this.deliver(phone, note).catch((error) => console.error(`A message to ${phone.label} failed:`, error))));
  }

  private async deliver(phone: Phone, { urgent, ...note }: Note): Promise<void> {
    const body = new Uint8Array(seal(JSON.stringify(note), phone.keys)), headers = {
      'content-type': 'application/octet-stream', 'content-encoding': 'aes128gcm', ttl: String(HALF_A_DAY), urgency: urgent ? 'high' : 'normal',
      topic: note.tag, authorization: `vapid t=${this.pass(phone.endpoint)}, k=${this.publicKey}`,
    };
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const { status } = await this.send(phone.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), body, headers });
        if (status < 300) return;
        // The phone has taken its permission back, or the app is gone from it.
        if (status === 404 || status === 410) { this.remove(phone.id); return; }
        if (status < 500 && status !== 429) { console.error(`A message to ${phone.label} was turned away with status ${status}`); return; }
      } catch { /* Out of reach for a moment. */ }
      await new Promise((resolve) => setTimeout(resolve, 2000 * 4 ** attempt).unref());
    }
    console.error(`A message to ${phone.label} could not be delivered`);
  }

  /** Proof that the message comes from this server, good for one company and half a day. */
  private pass(endpoint: string): string {
    const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + HALF_A_DAY, sub: this.saved.site || 'https://localhost' };
    const words = `${encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${encode(JSON.stringify(claims))}`;
    return `${words}.${encode(sign('sha256', Buffer.from(words), { key: createPrivateKey({ key: { ...this.saved.key }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }))}`;
  }
}
