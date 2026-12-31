import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Phones, readSubscription, seal, type Subscription } from '../server/push.ts';
import { tempDir, until } from './helpers.ts';

const bytes = (text: string) => Buffer.from(text, 'base64url');

/** A phone as the browser on it sees the world: it has the other half of the lock. */
function phone(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const own = createECDH('prime256v1'), auth = Buffer.alloc(16, 7);
  own.generateKeys();
  const subscription: Subscription = { endpoint, keys: { p256dh: own.getPublicKey('base64url'), auth: auth.toString('base64url') } };
  const read = (sealed: Uint8Array): string => {
    const body = Buffer.from(sealed), salt = body.subarray(0, 16), theirs = body.subarray(21, 21 + body[20]), locked = body.subarray(21 + body[20]);
    const bits = (key: Buffer, using: Buffer, info: Buffer | string, n: number) => Buffer.from(hkdfSync('sha256', key, using, info, n));
    const shared = bits(own.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), own.getPublicKey(), theirs]), 32);
    const open = createDecipheriv('aes-128-gcm', bits(shared, salt, 'Content-Encoding: aes128gcm\0', 16), bits(shared, salt, 'Content-Encoding: nonce\0', 12));
    open.setAuthTag(locked.subarray(-16));
    const text = Buffer.concat([open.update(locked.subarray(0, -16)), open.final()]);
    assert.equal(text.at(-1), 2);
    return text.subarray(0, -1).toString();
  };
  return { subscription, read };
}

test('a message is locked exactly the way browsers expect it', () => {
  // The worked example from the standard itself, RFC 8291, appendix A.
  const own = createECDH('prime256v1');
  own.setPrivateKey(bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  assert.equal(
    seal('When I grow up, I want to be a watermelon', keys, own, bytes('DGv6ra1nlYgDCS1FRnbzlw')).toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

test('a phone can read what it is sent, and the company in between learns nothing but where it goes', async () => {
  const { dir, clean } = tempDir(), { subscription, read } = phone(), sent: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
  const phones = new Phones(dir, async (url, init) => { sent.push({ url, ...init }); return { status: 201 }; });
  phones.add(subscription, { label: 'Android phone', every: false, site: 'https://example.com' });
  const note = { title: 'The evening is over', body: 'Qwen 2.5 beat Llama 3.2.', url: '/tonight', tag: 'result' };
  await phones.tell(note);
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(read(sent[0].body)), note);
  assert.ok(!Buffer.from(sent[0].body).includes('Qwen') && !JSON.stringify(sent[0].headers).includes('Qwen'));

  // The pass is signed with the key that the browser was told, and only good for this one company.
  const [, pass, key] = /^vapid t=(.+), k=(.+)$/.exec(sent[0].headers.authorization)!, [head, claims, signature] = pass.split('.');
  assert.equal(key, phones.publicKey);
  const raw = bytes(key), jwk = { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') };
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, bytes(signature)));
  const { aud, sub, exp } = JSON.parse(bytes(claims).toString());
  assert.deepEqual([aud, sub], ['https://fcm.googleapis.com', 'https://example.com']);
  assert.ok(exp * 1000 > Date.now() && exp * 1000 < Date.now() + 24 * 3600_000);

  // The list and the key outlive a restart, or no phone would accept a message any more.
  const again = new Phones(dir, async () => ({ status: 201 }));
  assert.equal(again.publicKey, phones.publicKey);
  assert.equal(again.list.length, 1);
  assert.deepEqual(Object.keys(again.list[0]).sort(), ['every', 'id', 'label', 'since']);
  clean();
});

test('a phone that has taken back its permission is forgotten, and one that is out of reach is not', async () => {
  const { dir, clean } = tempDir(), gone = phone('https://fcm.googleapis.com/gone'), here = phone('https://web.push.apple.com/here'), refused = phone('https://updates.push.services.mozilla.com/no');
  const phones = new Phones(dir, async (url) => ({ status: url.endsWith('gone') ? 410 : url.endsWith('no') ? 403 : 201 })), error = console.error;
  for (const { subscription } of [gone, here, refused]) phones.add(subscription, { label: 'Phone', every: true, site: '' });
  console.error = () => {};
  await phones.tell({ title: 'Hello', body: '', url: '/', tag: 'hello' });
  console.error = error;
  assert.deepEqual(phones.list.length, 2);
  assert.ok(!readFileSync(join(dir, 'phones.json'), 'utf8').includes('/gone'));
  // Signing up twice does not mean hearing everything twice, and a device can always take itself off.
  phones.add(here.subscription, { label: 'Phone', every: false, site: '' });
  assert.equal(phones.list.length, 2);
  assert.ok(!phones.remove('nobody') && !phones.leave(phones.list[0].id) && phones.leave(here.subscription.endpoint));
  assert.equal(phones.list.length, 1);
  clean();
});

test('messages only ever go to the companies that carry them', () => {
  const { keys } = phone().subscription, ok = (endpoint: string) => readSubscription({ endpoint, keys }) !== null;
  for (const good of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) assert.ok(ok(good), good);
  for (const bad of [
    'http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://fcm.googleapis.com.example.com/x', 'https://example.com/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x',
    'https://user@example.com/x', 'file:///etc/passwd', 'x', '',
  ]) assert.ok(!ok(bad), bad);
  assert.equal(readSubscription({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'short', auth: keys.auth } }), null);
  assert.equal(readSubscription({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: Buffer.alloc(65, 5).toString('base64url'), auth: keys.auth } }), null, 'not a key');
  for (const nothing of [null, undefined, 5, {}, { keys }]) assert.equal(readSubscription(nothing), null);
});

test('six digits let one phone in, once, for ten minutes and five tries', () => {
  const { dir, clean } = tempDir(), phones = new Phones(dir, async () => ({ status: 201 })), now = 1_000_000;
  assert.ok(!phones.redeem('000000', now));
  const code = phones.invite(now), wrong = code === '111111' ? '222222' : '111111';
  assert.match(code, /^\d{6}$/);
  assert.ok(!phones.redeem(wrong, now) && phones.redeem(code, now + 9 * 60_000) && !phones.redeem(code, now));
  const late = phones.invite(now);
  assert.ok(!phones.redeem(late, now + 11 * 60_000));
  const guessed = phones.invite(now), miss = guessed === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) assert.ok(!phones.redeem(miss, now));
  assert.ok(!phones.redeem(guessed, now), 'too many guesses use up the code');
  clean();
});

test('a carrier that is busy for a moment is asked again', async () => {
  const { dir, clean } = tempDir();
  let calls = 0;
  const phones = new Phones(dir, async () => ({ status: ++calls === 1 ? 503 : 201 }));
  phones.add(phone().subscription, { label: 'Phone', every: false, site: '' });
  void phones.tell({ title: 'Hello', body: '', url: '/', tag: 'hello' });
  // Waiting for the second try does not keep the server alive, so the test has to.
  await until(() => calls === 2, 'the second try');
  clean();
});
