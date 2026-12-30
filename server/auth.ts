import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const digest = (text: string) => createHash('sha256').update(text).digest();

const WINDOW_MS = 5 * 60_000;
const MAX_FAILURES = 8;

/** Checks the controller key in constant time and slows down anyone guessing. */
export class ControllerAuth {
  private readonly expected: Buffer;
  private readonly failures = new Map<string, { count: number; since: number }>();

  constructor(key: string) {
    this.expected = digest(key);
  }

  check(request: IncomingMessage, now = Date.now()): 'ok' | 'denied' | 'throttled' {
    const who = clientAddress(request);
    const record = this.failures.get(who);
    if (record && now - record.since > WINDOW_MS) this.failures.delete(who);
    else if (record && record.count >= MAX_FAILURES) return 'throttled';

    const header = request.headers.authorization ?? '';
    const given = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (given && timingSafeEqual(digest(given), this.expected)) {
      this.failures.delete(who);
      return 'ok';
    }
    if (given) {
      const entry = this.failures.get(who) ?? { count: 0, since: now };
      entry.count++;
      this.failures.set(who, entry);
      if (this.failures.size > 5000) this.failures.delete(this.failures.keys().next().value!);
    }
    return 'denied';
  }
}

/** Behind the tunnel every request arrives from the same address, so use the one Cloudflare reports. */
function clientAddress(request: IncomingMessage): string {
  const forwarded = request.headers['cf-connecting-ip'];
  return (Array.isArray(forwarded) ? forwarded[0] : forwarded) ?? request.socket.remoteAddress ?? 'unknown';
}
