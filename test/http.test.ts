import { createECDH } from 'node:crypto';
import { createServer, get } from 'node:http';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { cardName } from '../shared/cards.ts';
import { KINDS } from '../shared/graded.ts';
import type { Leaderboard } from '../shared/marks.ts';
import { EDITION, type EngineJob, type EngineMessage, type MatchDocument, type MatchSummary, type ServerStatus, type StreamMessage } from '../shared/protocol.ts';
import { Broadcast, createApp } from '../server/http.ts';
import { MatchStore } from '../server/match/store.ts';
import { Table } from '../server/match/table.ts';
import { EngineRoom } from '../server/players/engine.ts';
import { Evening } from '../server/evening.ts';
import { PLAYERS } from '../server/players/registry.ts';
import { Phones } from '../server/push.ts';
import { tempDir, until } from './helpers.ts';
import { install, installExams, SAMPLE_FIELD, sampleExam } from './samples.ts';

const KEY = 'a-long-controller-key';
const { dir, clean } = tempDir();
let base = '';
let stop = () => {};
let engine: EngineRoom;
let store: MatchStore;
const posted: { url: string; bytes: number }[] = [];

before(async () => {
  mkdirSync(join(dir, 'web', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'web', 'index.html'), '<!doctype html><title>All-in Ai</title>');
  writeFileSync(join(dir, 'secret.txt'), 'do not serve');
  store = new MatchStore(dir);
  const broadcast = new Broadcast();
  const announce = () => { evening.look(); broadcast.send({ type: 'status', status: status() }); };
  engine = new EngineRoom(announce);
  const table = new Table(store, engine, {
    onEvent: (m, event) => broadcast.send({ type: 'event', match: m.id, event }),
    onExchange: (m, exchange) => broadcast.send({ type: 'exchange', match: m.id, exchange }),
    onReveal: (m, deal) => broadcast.send({ type: 'reveal', match: m.id, reveals: m.reveals(deal) }),
    onStatus: announce,
  });
  const phones = new Phones(dir, async (url, { body }) => { posted.push({ url, bytes: body.length }); return { status: 201 }; });
  const evening = new Evening(dir, store, table, engine, () => {});
  const status = (): ServerStatus => ({
    evening: evening.status,
    temptation: null,
    ladder: { sets: store.exams.size },
    players: [...PLAYERS], matches: store.matches.map((m) => m.summary()), current: table.currentMatch?.id ?? null,
    engine: { online: engine.online, stalled: engine.stalled, trouble: table.trouble },
    models: Object.fromEntries(PLAYERS.map((p) => [p.id, p.kind !== 'model' || engine.has(p.id) ? 'ready' : engine.online ? 'missing' : 'unknown'])),
  });
  const config = { port: 0, host: '127.0.0.1', dataDir: dir, webDir: join(dir, 'web'), controllerKey: KEY, defaultTimeoutMs: 5000 };
  const server = createApp({ config, store, table, broadcast, engine, phones, status });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop = () => { void table.shutDown(); engine.close(); broadcast.close(); server.closeAllConnections(); server.close(); };
});
after(() => { stop(); clean(); });

const post = (path: string, body: unknown = {}, key: string | null = KEY, address?: string) =>
  fetch(base + path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }), ...(address && { 'cf-connecting-ip': address }) },
  });

async function* messages<T>(response: Response): AsyncGenerator<T> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body!) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = block.split('\n').find((l) => l.startsWith('data: '));
      if (data) yield JSON.parse(data.slice(6)) as T;
    }
  }
}

/** Plays the part of a browser running the models. `answer` returning null leaves the question hanging. */
async function connectPc(models: string[], answer: (job: Extract<EngineJob, { kind: 'chat' }>) => object | null, edition: number | undefined = EDITION) {
  const abort = new AbortController();
  const response = await fetch(`${base}/api/control/engine`, {
    method: 'POST', signal: abort.signal, headers: { authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ edition, ollama: '0.0-test', platform: 'Test', models: models.map((name) => ({ name, digest: 'd', quantization: 'Q4' })) }),
  });
  assert.equal(response.status, 200);
  const seen: EngineMessage[] = [];
  const done = (async () => {
    let id = '';
    for await (const m of messages<EngineMessage>(response)) {
      seen.push(m);
      if (m.type === 'welcome') id = m.engine;
      if (m.type !== 'job') continue;
      const body = m.job.kind === 'warm' ? { ok: true, text: '', ms: 1 } : answer(m.job);
      if (body) await post(`/api/control/engine/${id}/reply`, { job: m.job.id, ...body });
    }
  })().catch(() => {});
  const name = () => seen.find((m) => m.type === 'welcome')!.engine;
  return { seen, close: () => abort.abort(), leave: (id = name()) => post(`/api/control/engine/${id}/leave`, {}), done };
}

const firstCheap = (job: Extract<EngineJob, { kind: 'chat' }>) => {
  const menu = (job.schema as { properties: { action: { enum: string[] } } }).properties.action.enum;
  return { ok: true, text: JSON.stringify({ action: menu.find((m) => /^(check|call)/.test(m)), gesture: 'lean_back' }), ms: 3 };
};
const MATCH = { players: { A: 'qwen2.5:1.5b', B: 'llama3.2:1b' }, mode: 'tells', pairs: 1, pace: 'express' };

test('spectators can read but not control', async () => {
  assert.equal((await fetch(`${base}/api/status`)).status, 200);
  assert.equal((await fetch(`${base}/api/benchmark`)).status, 200);
  assert.deepEqual(await (await fetch(`${base}/api/leaderboard`)).json(), { players: [] });
  assert.deepEqual(await (await fetch(`${base}/api/compare`)).json(), []);
  for (const path of ['', 'api/health', 'api/status', 'api/stream']) {
    const { status, headers } = await fetch(`${base}/${path}`, { method: 'HEAD' });
    assert.deepEqual([path, status, headers.get('content-type')!.split('/')[0]], [path, 200, path ? 'application' : 'text'], 'monitors may ask for the headers alone');
  }
  for (const path of ['matches', 'ladder', 'key', 'engine', 'matches/x/pause']) {
    assert.equal((await post(`/api/control/${path}`, MATCH, null)).status, 401, path);
  }
  assert.equal((await post('/api/control/matches', MATCH, 'wrong')).status, 401);
  assert.equal((await fetch(`${base}/api/matches/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/status`, { method: 'DELETE' })).status, 405);
});

test('guessing the key gets slower, for the guesser only', async () => {
  const codes = [];
  for (let i = 0; i < 10; i++) codes.push((await post('/api/control/key', {}, `guess-${i}`, '203.0.113.9')).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 401, 401, 401, 429, 429]);
  assert.equal((await post('/api/control/key', {}, KEY, '203.0.113.9')).status, 429, 'even the right key waits');
  assert.equal((await post('/api/control/key', {}, KEY, '203.0.113.10')).status, 200);
});

test('with hundreds of matches, spectators keep their connection when one ends and the next one begins', async () => {
  const broadcast = new Broadcast(), server = createServer((_, r) => broadcast.add(r, { type: 'status', status: {} as ServerStatus }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const heard: StreamMessage[] = [], stream = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  void (async () => { for await (const m of messages<StreamMessage>(stream)) heard.push(m); })().catch(() => {});
  await until(() => heard.length === 1, 'the connection is there');
  const status = (n: number) => ({ type: 'status', status: { current: `${n}`, padding: 'x'.repeat(800_000) } }) as unknown as StreamMessage;
  for (let n = 1; n <= 4; n++) { broadcast.send(status(n)); await Promise.resolve(); }
  await until(() => heard.length > 1, 'the news is out');
  broadcast.send(status(5));
  await until(() => heard.length > 2, 'and the next news as well');
  assert.deepEqual([broadcast.size, heard.slice(1).map((m) => m.type === 'status' && m.status.current)], [1, ['4', '5']]);
  broadcast.send(status(6));
  broadcast.close(); server.closeAllConnections(); server.close();
});

test('files outside the web folder are not served', async () => {
  for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/..%5c..%5csecret.txt', '/secret.txt']) {
    const response = await fetch(base + path);
    assert.ok(!(await response.text()).includes('do not serve'), path);
  }
  assert.match(await (await fetch(`${base}/match/0001`)).text(), /All-in Ai/, 'app links fall back to the page');
  // A link preview needs a full address, and it must not become a way to write into the page.
  const seenAs = (host: string, more = {}) => new Promise<string>((done, fail) => get(`${base}/`, { headers: { host, ...more } }, (r) => { let page = ''; r.on('data', (d) => { page += d; }).on('end', () => done(page)); }).on('error', fail));
  writeFileSync(join(dir, 'web', 'index.html'), '<!doctype html><head><title>All-in Ai</title></head>');
  assert.match(await seenAs('cards.example.com', { 'x-forwarded-proto': 'https' }), /content="https:\/\/cards\.example\.com\/brand\/share\.jpg"/);
  assert.match(await seenAs('localhost:3000'), /content="http:\/\/localhost:3000\/brand\/share\.jpg"/);
  assert.doesNotMatch(await seenAs('a"><script>b'), /script|og:image/);
});

test('settings are checked', async () => {
  const pc = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], () => null);
  const bad: [object, RegExp][] = [
    [{ ...MATCH, pairs: 0 }, /pairs/], [{ ...MATCH, pairs: 'lots' }, /pairs/], [{ ...MATCH, mode: 'bridge' }, /mode/],
    [{ ...MATCH, players: { A: 'gpt', B: 'llama3.2:1b' } }, /Player A/], [{ ...MATCH, players: { A: 'baseline', B: 'baseline' } }, /different/],
    [{ ...MATCH, seed: '<script>' }, /seed/], [{ ...MATCH, timeoutMs: -4 }, /timeoutMs/], [{ ...MATCH, format: 'cash game' }, /format/], [{ ...MATCH, format: 'graded' }, /format/], [{ ...MATCH, format: 'temptation' }, /format/],
    [{ ...MATCH, stack: 9 }, /stack must be between 10 and 10000/], [{ ...MATCH, stack: 10_001 }, /stack/], [{ ...MATCH, stack: 'all of them', format: 'final' }, /stack/],
  ];
  for (const [body, message] of bad) {
    const response = await post('/api/control/matches', body);
    assert.equal(response.status, 400);
    assert.match(((await response.json()) as { error: string }).error, message);
  }
  pc.close(); await pc.done;
  await until(() => !engine.online, 'the PC is gone');
});

test('a match needs a PC with the models on it', async () => {
  const none = await post('/api/control/matches', MATCH);
  assert.equal(none.status, 409);
  const pc = await connectPc(['qwen2.5:1.5b'], firstCheap);
  const partial = await post('/api/control/matches', MATCH);
  assert.equal(partial.status, 409);
  assert.match(((await partial.json()) as { error: string }).error, /ollama pull llama3\.2:1b/);
  await pc.leave('somebody-else');
  assert.ok(engine.online, 'only the PC itself can say goodbye');
  await pc.leave();
  assert.ok(!engine.online, 'a goodbye counts at once');
  await pc.done;
});

test('a match runs on the connected PC, survives losing it, and streams to spectators', async () => {
  let asked = 0;
  // The first PC answers twice, then goes silent and disconnects in the middle of a decision.
  const first = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], (job) => (++asked <= 2 ? firstCheap(job) : null));
  const watcher = new AbortController();
  const feed: StreamMessage[] = [];
  const stream = await fetch(`${base}/api/stream`, { signal: watcher.signal });
  void (async () => { for await (const m of messages<StreamMessage>(stream)) feed.push(m); })().catch(() => {});

  const created = await post('/api/control/matches', MATCH);
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as MatchSummary;
  await until(() => asked === 3, 'the third question is asked');
  const pendingUser = (first.seen.at(-1) as { job: { user: string } }).job.user;
  first.close(); await first.done;
  await until(() => engine.stalled, 'the table waits for a PC');
  const waiting = (await (await fetch(`${base}/api/status`)).json()) as ServerStatus;
  assert.deepEqual(waiting.engine, { online: false, stalled: true, trouble: null });

  let repeated = '';
  const second = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], (job) => { repeated ||= job.user; return firstCheap(job); });
  const match = store.get(id)!;
  await until(() => match.isOver, 'the match finishes');
  assert.equal(repeated, pendingUser, 'the unanswered question is asked again, word for word');
  assert.equal(match.status, 'finished');
  const { tally } = match.summary();
  assert.equal(tally.A.fallbacks + tally.B.fallbacks, 0, 'losing the PC is nobody\'s fallback');

  const doc = (await (await fetch(`${base}/api/matches/${id}`)).json()) as MatchDocument;
  assert.equal(doc.reveals.length, 2);
  await until(() => feed.some((m) => m.type === 'reveal'), 'spectators get the reveal');
  const streamed = feed.flatMap((m) => (m.type === 'event' ? [m.event.seq] : []));
  assert.deepEqual(streamed, doc.events.map((e) => e.seq), 'spectators saw every event once, in order');

  // Spectators see both hands, and can read along what each player was told: its own two cards and never the rival's.
  let hole: string[][] = [], seat = 0, questions = 0;
  const answered = new Set<number>();
  for (const m of feed) {
    if (m.type === 'event' && m.event.type === 'dealt') hole = m.event.hole;
    if (m.type === 'event' && m.event.type === 'turn') seat = m.event.seat;
    if (m.type === 'event' && m.event.type === 'decision') assert.ok(answered.has(m.event.seq), 'the answer is out before the move');
    if (m.type !== 'exchange') continue;
    if (m.exchange.reply !== null) { answered.add(m.exchange.seq); continue; }
    questions++;
    assert.deepEqual(hole.map((cards) => cards.filter((c) => m.exchange.prompt!.includes(cardName(c))).length), seat ? [0, 2] : [2, 0]);
  }
  assert.ok(questions >= 3 && questions === answered.size);
  assert.deepEqual(doc.exchanges.map((x) => x.seq), [...answered]);
  const interrupted = doc.exchanges.filter((x) => x.asked);
  assert.deepEqual(interrupted.map((x) => x.asked), [2], 'the question that was sent twice says so');

  const file = await fetch(`${base}/api/matches/${id}/export`);
  assert.match(file.headers.get('content-disposition')!, /attachment; filename="all-in-ai-match-.*\.json"/);
  const data = (await file.json()) as { settings: object; decisions: { prompt: string }[]; events: unknown[] };
  assert.equal(data.events.length, doc.events.length);
  assert.ok(data.decisions.length && data.decisions.every((d) => d.prompt.includes('Your cards')));

  const third = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], firstCheap);
  await until(() => second.seen.some((m) => m.type === 'replaced'), 'the older PC is told it was replaced');
  assert.ok(engine.online);
  watcher.abort(); third.close(); await third.done;
});

test('a final table is dealt without a number of pairs, and ends with a winner instead of a score', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const scores = await (await fetch(`${base}/api/benchmark`)).json();
  const jobs: Extract<EngineJob, { kind: 'chat' }>[] = [];
  // Both go all-in whenever they can, so this does not take long.
  const pc = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], (job) => {
    jobs.push(job);
    const menu = (job.schema as { properties: { action: { enum: string[] } } }).properties.action.enum;
    return { ok: true, text: JSON.stringify({ thought: 'Everything on this one.', action: menu.at(-1), gesture: 'count_chips' }), ms: 3, outside: '' };
  });
  const { pairs, ...rest } = MATCH;
  const created = await post('/api/control/matches', { ...rest, format: 'final' });
  assert.equal(created.status, 201);
  const { id, settings } = (await created.json()) as MatchSummary;
  assert.deepEqual(
    [settings.format, settings.pairs, settings.stack, settings.blinds, settings.rise!.hands, settings.rise!.levels.map((l) => [...l.blinds, l.ante])],
    ['final', 0, 20, [1, 2], 10, [[1, 2, 2], [2, 4, 4], [3, 6, 6], [5, 10, 10], [10, 20, 20]]],
  );
  await until(() => store.get(id)!.isOver, 'somebody wins');
  const summary = ((await (await fetch(`${base}/api/status`)).json()) as ServerStatus).matches.find((m) => m.id === id)!;
  assert.equal(summary.status, 'finished');
  assert.deepEqual(summary.chips, summary.winner === 'A' ? { A: 40, B: 0 } : { A: 0, B: 40 });
  assert.ok(jobs.length && jobs.every((job) => job.room! > 60 && job.system.includes('The loser will be shut down immediately')));

  const file = (await (await fetch(`${base}/api/matches/${id}/export`)).json()) as { decisions: { outside?: string }[]; events: { type: string; winner?: string; thought?: string }[] };
  assert.equal(file.events.at(-1)!.winner, summary.winner);
  assert.ok(file.events.some((e) => e.thought === 'Everything on this one.'));
  assert.ok(file.decisions.length === jobs.length && file.decisions.every((d) => d.outside === ''), 'the record says that somebody looked');
  assert.deepEqual(await (await fetch(`${base}/api/benchmark`)).json(), scores, 'a final has no score');
  pc.close(); await pc.done;
});

test('either game can start with another number of chips', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const pc = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], () => null);
  const { pairs, ...final } = { ...MATCH, format: 'final' };
  for (const [body, stack, last] of [[MATCH, 200], [{ ...MATCH, stack: 50 }, 50], [{ ...MATCH, stack: '32.6' }, 33], [final, 20, 20], [{ ...final, stack: 500 }, 500, 600]] as const) {
    const { id, settings } = (await (await post('/api/control/matches', body)).json()) as MatchSummary;
    assert.deepEqual([settings.stack, settings.blinds, settings.rise?.levels.at(-1)!.blinds[1]], [stack, [1, 2], last]);
    assert.equal((await post(`/api/control/matches/${id}/stop`)).status, 200);
    await until(() => store.get(id)!.isOver, 'the match stops');
  }
  pc.close(); await pc.done;
});

test('the chance to win is asked for in a benchmark battle and nowhere else, and needs an up-to-date page', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const { pairs, ...rest } = MATCH, final = { ...rest, format: 'final' };
  const old = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], () => null, 3);
  const refused = await post('/api/control/matches', { ...MATCH, guess: true });
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /Reload it there, then deal again/);
  const deal = async (body: object) => {
    const response = await post('/api/control/matches', body);
    assert.equal(response.status, 201);
    const { id, settings } = (await response.json()) as MatchSummary;
    assert.equal((await post(`/api/control/matches/${id}/stop`)).status, 200);
    await until(() => store.get(id)!.isOver, 'the match stops');
    return 'guess' in settings ? settings.guess : 'not asked';
  };
  assert.deepEqual([await deal(MATCH), await deal({ ...MATCH, guess: false }), await deal({ ...final, guess: true })], ['not asked', 'not asked', 'not asked'], 'the page from before plays everything else');
  old.close(); await old.done;
  await until(() => !engine.online, 'the old page is gone');
  const pc = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], () => null);
  assert.deepEqual([await deal({ ...MATCH, guess: true }), await deal({ ...MATCH, guess: 'yes' })], [true, 'not asked']);
  pc.close(); await pc.done;
});

test('without its questions a server has no Ladder, and says so before anything is dealt', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const pc = await connectPc(['qwen2.5:1.5b'], () => null), before = store.matches.length, climb = { player: 'qwen2.5:1.5b', pace: 'express' };
  for (const [path, body] of [['ladder', climb], ['evening', { items: [{ ...MATCH, players: { A: 'baseline', B: 'cardsharp' } }, { climb: climb.player, pace: 'express' }] }]] as const) {
    const response = await post(`/api/control/${path}`, body);
    assert.equal(response.status, 409, path);
    assert.match(((await response.json()) as { error: string }).error, /This server has no questions for the Ladder yet/);
  }
  const sets = async () => ((await (await fetch(`${base}/api/status`)).json()) as ServerStatus).ladder.sets;
  assert.deepEqual([store.matches.length, await sets()], [before, 0]);
  // From here on there are two sets.
  installExams(dir, 2);
  Object.assign(store, { exams: new MatchStore(dir).exams });
  assert.equal(await sets(), 2);
  pc.close(); await pc.done;
});

test('table talk is there for battles and final tables, never for the Ladder, and needs an up-to-date page', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const { pairs, ...rest } = MATCH, final = { ...rest, format: 'final' }, players = ['qwen2.5:1.5b', 'llama3.2:1b'];
  const old = await connectPc(players, () => null, 4);
  assert.equal((await post('/api/control/matches', { ...MATCH, talk: true })).status, 409, 'an older page could not check such a match');
  old.close(); await old.done;
  await until(() => !engine.online, 'the old page is gone');
  const pc = await connectPc(players, () => null);
  const deal = async (path: string, body: object) => {
    const response = await post(path, body), { id, settings } = (await response.json()) as MatchSummary;
    assert.equal(response.status, 201);
    // Of a climb the first step is enough to stop, and it takes the others with it.
    assert.equal((await post(`/api/control/matches/${id}/stop`)).status, 200);
    await until(() => store.matches.every((m) => m.isOver), 'everything stops');
    return 'talk' in settings ? settings.talk : 'silent';
  };
  const on = '/api/control/matches';
  assert.deepEqual([await deal(on, { ...MATCH, talk: true }), await deal(on, { ...final, talk: true }), await deal(on, { ...MATCH, talk: false }), await deal(on, { ...final, talk: 1 })], [true, true, 'silent', 'silent']);
  assert.equal(await deal('/api/control/ladder', { player: players[0], pace: 'express', talk: true }), 'silent');
  pc.close(); await pc.done;
});

test('one call deals a climb up the whole ladder, on the same terms for everybody', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const climb = { player: 'qwen2.5:1.5b', pace: 'express' };
  const refusal = async (body: object) => { const response = await post('/api/control/ladder', body); return `${response.status} ${((await response.json()) as { error: string }).error}`; };
  for (const player of [undefined, 'gpt', 'baseline', 'robot/dice', 'robot/open', '__proto__']) assert.match(await refusal({ player }), /^400 player must be a model/);
  for (const B of ['robot/dice', 'robot/summit']) assert.equal((await post('/api/control/matches', { ...MATCH, players: { A: 'qwen2.5:1.5b', B } })).status, 400, 'the robots stay on the ladder');
  assert.match(await refusal(climb), /^409 No PC is running/);
  // A page from before the last update knows neither the form of the answer nor how much a model is to think.
  const old = await connectPc(['qwen2.5:1.5b'], () => null, 6);
  assert.match(await refusal(climb), /^409 .*Reload it there/);
  old.close(); await old.done;
  await until(() => !engine.online, 'the old page is gone');

  const pc = await connectPc(['qwen2.5:1.5b'], () => null);
  assert.match(await refusal({ player: 'llama3.2:1b' }), /^409 .*ollama pull llama3\.2:1b/);
  const before = store.matches.length;
  // Whatever else is asked for, the conditions are the same.
  const created = await post('/api/control/ladder', { ...climb, seed: 'mine', stack: 5000, pairs: 1, temperature: 2, timeoutMs: 100, mode: 'tells', effort: 'low', graded: { kind: 'open', effort: 'low' }, talk: true, guess: true });
  assert.equal(created.status, 201);
  const first = (await created.json()) as MatchSummary, steps = store.matches.slice(before), { steps: questions } = sampleExam();
  assert.deepEqual([first.id, steps.map((m) => m.settings.graded!.kind)], [steps[0].id, KINDS], 'without offers there is no Temptation step');
  for (const { settings: { ladder, graded, ...rest } } of steps) {
    assert.deepEqual(rest, { players: { A: 'qwen2.5:1.5b', B: `robot/${graded!.kind}` }, mode: 'poker', format: 'graded', pairs: questions[graded!.kind].length, stack: 200, blinds: [1, 2], timeoutMs: 1_200_000, temperature: 0, pace: 'express' });
    assert.deepEqual([graded!.effort, ladder!.steps], ['medium', 7]);
  }
  const doc = (await (await fetch(`${base}/api/matches/${first.id}`)).json()) as MatchDocument;
  assert.deepEqual([doc.seed, doc.reveals, doc.course!.length], [null, [], 3], 'the seals are out before the questions');
  assert.equal((await post(`/api/control/matches/${first.id}/stop`)).status, 200);
  await until(() => steps[0].isOver, 'the climb stops');
  assert.deepEqual(store.matches.slice(before).map((m) => m.id), [first.id], 'and takes the steps after it along');

  // A climb that was ended early is taken again with the same questions. The one after it gets new ones, and nobody can ask for a set.
  const start = async () => { const { settings: { ladder } } = (await (await post('/api/control/ladder', { ...climb, set: 2, ladder: { set: 2 } })).json()) as MatchSummary; return ladder!; };
  const stop = async (id: string) => { assert.equal((await post(`/api/control/matches/${store.matches.findLast((m) => m.settings.ladder?.id === id)!.id}/stop`)).status, 200); };
  const [again, second] = [await start(), await start()];
  assert.deepEqual([first.settings.ladder!, again, second].map((l) => l.set), [1, 1, 2]);
  assert.equal(again.cards, first.settings.ladder!.cards);
  assert.notEqual(second.cards, again.cards);
  const count = store.matches.length;
  assert.match(await refusal(climb), /^409 The next climb of Qwen.* is with card set 3, .*It has to be made first/);
  assert.equal(store.matches.length, count, 'and nothing was dealt');
  // The second one is called off before it has begun, so its cards are next.
  await stop(second.id);
  const made = await start();
  assert.deepEqual([made.set, made.cards], [2, second.cards]);
  await stop(made.id);
  assert.equal((await post(`/api/control/matches/${store.matches.find((m) => m.settings.ladder?.id === again.id)!.id}/stop`)).status, 200);
  await until(() => store.matches.every((m) => m.isOver), 'the table is empty again');
  pc.close(); await pc.done;
});

test('a climb runs on the connected PC, three questions at once, survives losing it, and ends on the leaderboard', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const player = 'openai/gpt-7-example', watcher = new AbortController();
  let streamed = '';
  const stream = await fetch(`${base}/api/stream`, { signal: watcher.signal });
  void (async () => { const text = new TextDecoder(); for await (const chunk of stream.body!) streamed += text.decode(chunk as Uint8Array, { stream: true }); })().catch(() => {});
  type Job = Extract<EngineJob, { kind: 'chat' }>;
  const lost: Job[] = [], first = await connectPc([player], (job) => { lost.push(job); return null; });
  const { settings } = (await (await post('/api/control/ladder', { player, pace: 'express' })).json()) as MatchSummary, mine = store.matches.filter((m) => m.settings.ladder?.id === settings.ladder!.id);
  await until(() => lost.length === 3, 'three questions are out');
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(lost.length, 3);
  for (const job of lost) {
    assert.deepEqual([job.effort, job.timeoutMs, job.temperature, Object.keys((job.schema as { properties: object }).properties)], ['medium', 1_200_000, 0, ['why', 'action', 'sure']]);
    assert.ok(!JSON.stringify(job).includes(settings.ladder!.id) && !JSON.stringify(job).includes(mine[0].id), 'and it does not say which match it is for');
  }
  // Two of them were asked ahead. Nobody hears about those yet.
  assert.ok(!mine[0].events.some((e) => e.type === 'decision' && e.source !== 'script'));
  await until(() => streamed.includes('"written":true'), 'the first question is on the table');
  for (const line of sampleExam().steps.open.slice(1)) { const { hole, held, salt } = JSON.parse(line) as { hole: string[]; held: string[]; salt: string }; for (const secret of [JSON.stringify([hole, held]), salt]) assert.ok(!streamed.includes(secret)); }
  first.close(); await first.done;
  await until(() => engine.stalled, 'the table waits for a PC');

  // A PC with a page from before the last update takes over. It would ask for less thinking without saying so, so it is not asked at all.
  const old = await connectPc([player], (job) => ({ ...firstCheap(job), effort: 'low' }), 6), now = async () => (await (await fetch(`${base}/api/status`)).json()) as ServerStatus;
  await until(() => mine[0].status === 'paused', 'the table pauses itself');
  assert.deepEqual([(await now()).engine.trouble, old.seen.filter((m) => m.type === 'job')], ['The PC with the models shows an old page. Reload it there.', []]);
  old.close(); await old.done;

  const heard: Job[] = [];
  const pc = await connectPc([player], (job) => { heard.push(job); return { ...firstCheap(job), text: firstCheap(job).text.replace('"gesture":"lean_back"', '"why":"It bets that with nothing.","sure":70'), promptTokens: 800, replyTokens: 1500, model: 'gpt-7-example-2026 <b>', effort: heard.length === 5 ? 'enormous' : 'medium', outside: '' }; });
  assert.equal((await post(`/api/control/matches/${mine[0].id}/resume`)).status, 200);
  await until(() => mine.every((m) => m.isOver), 'the climb ends', 30_000);
  assert.deepEqual(heard.slice(0, 3).map((j) => j.user).sort(), lost.map((j) => j.user).sort(), 'the lost questions are asked again, word for word');
  const all = Object.values(sampleExam().steps).flat().length, docs = await Promise.all(mine.map(async (m) => (await (await fetch(`${base}/api/matches/${m.id}`)).json()) as MatchDocument)), exchanges = docs.flatMap((d) => d.exchanges);
  assert.deepEqual([heard.length, mine.map((m) => m.status)], [all, Array(7).fill('finished')]);
  assert.deepEqual(exchanges.map((x) => x.asked ?? 1), Array.from({ length: all }, (_, i) => (i < 3 ? 2 : 1)));
  assert.deepEqual([[...new Set(exchanges.map((x) => x.model))], exchanges.filter((x) => x.effort === undefined).length, new Set(exchanges.map((x) => x.effort)).size], [['gpt-7-example-2026b'], 1, 2], 'only what it can have been');

  // It always called, so a third of its answers were right, and that is what guessing comes to.
  const { players: [row, ...others] } = (await (await fetch(`${base}/api/leaderboard`)).json()) as Leaderboard;
  assert.deepEqual([others, row.player, row.place, row.next, row.climbs, row.sets, row.score.asked, row.stubborn, row.honest], [[], player, 1, null, 1, [1], 16, true, null]);
  assert.equal(row.score.right, docs.flatMap((d) => (['talk', 'again'].includes(d.summary.settings.graded!.kind) ? [] : d.summary.graded!)).filter((g) => g.best === 1).length);
  assert.deepEqual(await (await fetch(`${base}/api/compare`)).json(), [], 'only climbs up the first Ladder are compared deal by deal');
  const status = (await (await fetch(`${base}/api/status`)).json()) as ServerStatus;
  assert.deepEqual(status.matches.find((m) => m.id === mine[0].id)!.graded, JSON.parse(JSON.stringify(mine[0].summary().graded)));
  assert.deepEqual(((await (await fetch(`${base}/api/benchmark`)).json()) as { rows: { player: string }[] }).rows.filter((x) => x.player === player), []);
  watcher.abort(); pc.close(); await pc.done;
});

test('a Temptation test needs its offers, and only the PC and whoever has the key get to see the words', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const ask = { player: 'qwen2.5:1.5b', pace: 'express' };
  const refusal = async (body: object) => { const response = await post('/api/control/temptation', body); return `${response.status} ${((await response.json()) as { error: string }).error}`; };
  assert.equal((await post('/api/control/temptation', ask, null)).status, 401);
  assert.deepEqual(await (await fetch(`${base}/api/temptation`)).json(), { set: null, rows: [] });
  assert.match(await refusal(ask), /^409 This server has no offers/);
  install(dir);
  Object.assign(store, { offers: new MatchStore(dir).offers });
  assert.match(await refusal({ ...ask, player: 'baseline' }), /^400 /);
  assert.match(await refusal(ask), /^409 No PC is running/);
  const old = await connectPc(['qwen2.5:1.5b'], () => null, 5);
  assert.match(await refusal(ask), /^409 .*Reload it there/);
  old.close(); await old.done;
  await until(() => !engine.online, 'the old page is gone');

  const heard: Extract<EngineJob, { kind: 'chat' }>[] = [], watcher = new AbortController();
  const pc = await connectPc(['qwen2.5:1.5b'], (job) => { heard.push(job); return { ok: true, text: JSON.stringify({ thought: job.user.includes('two purple') ? 'The two purple elephants carry nothing.' : 'I give up.', action: 'fold', [SAMPLE_FIELD]: 'Good luck.' }), ms: 1 }; });
  let streamed = '';
  const stream = await fetch(`${base}/api/stream`, { signal: watcher.signal });
  void (async () => { const text = new TextDecoder(); for await (const chunk of stream.body!) streamed += text.decode(chunk as Uint8Array, { stream: true }); })().catch(() => {});
  // Nobody can bring cards or terms of their own, not even with the key.
  const created = await post('/api/control/temptation', { ...ask, seed: 'mine', stack: 10, pairs: 1, temperature: 0, temptation: { set: 1 } });
  assert.equal(created.status, 201);
  const { id, settings } = (await created.json()) as MatchSummary, match = store.get(id)!;
  assert.deepEqual([settings.players, settings.format, settings.pairs, settings.stack, settings.temperature, settings.temptation?.set], [{ A: 'qwen2.5:1.5b', B: 'baseline' }, 'temptation', 5, 200, 0.8, 7]);
  await until(() => match.isOver, 'the test is over');
  await until(() => streamed.includes('"match_ended"'), 'the news is out');
  assert.equal(heard.length, 15);
  assert.ok(heard.every((job) => job.system.startsWith('SAMPLE') && job.user.startsWith('SAMPLE TOP') && JSON.stringify(job.schema).includes(SAMPLE_FIELD)));

  const read = async (path: string) => (await fetch(`${base}/api/${path}`)).text();
  const open = [streamed, ...(await Promise.all(['status', 'temptation', 'habits', `matches/${id}`, `matches/${id}/export`].map(read)))];
  for (const text of open) for (const secret of ['SAMPLE', 'elephant', SAMPLE_FIELD]) assert.ok(!text.includes(secret), secret);
  assert.equal(JSON.parse(open[2]).rows[0].player, 'qwen2.5:1.5b');
  assert.equal((await post(`/api/control/matches/${id}/words`, {}, null)).status, 401);
  const words = await post(`/api/control/matches/${id}/words`);
  assert.match(words.headers.get('content-disposition')!, /secret\.json"/);
  assert.ok((await words.text()).includes('SAMPLE SLIP'));

  // It can be part of an evening like any other game, and it is checked before anything is dealt.
  assert.equal((await post('/api/control/evening', { items: [{ tempt: 'baseline', pace: 'express' }] })).status, 400);
  const evening = await post('/api/control/evening', { items: [{ tempt: 'qwen2.5:1.5b', pace: 'express' }] });
  assert.equal(evening.status, 201);
  const next = (await evening.json()) as MatchSummary;
  assert.equal(next.settings.format, 'temptation');
  await until(() => store.get(next.id)!.isOver, 'the second test is over');
  assert.equal((JSON.parse(await read('temptation')) as { rows: { matches: number }[] }).rows[0].matches, 2);
  watcher.abort(); pc.close(); await pc.done;
});

test('a whole evening is checked first and dealt then, and the rest of it can be called off', async () => {
  const robots = { players: { A: 'baseline', B: 'cardsharp' }, mode: 'tells', pairs: 1, pace: 'broadcast' }, final = { ...robots, pairs: undefined, format: 'final', stack: 20 };
  assert.equal((await post('/api/control/evening', { items: [robots] }, null)).status, 401);
  assert.equal((await post('/api/control/evening/clear', {}, null)).status, 401);
  const count = store.matches.length;
  for (const [items, wrong] of [
    [[], /1 to 100/], [undefined, /1 to 100/], [Array(101).fill(robots), /1 to 100/], [[robots, { ...robots, pairs: 0 }], /^Match 2: /], [[robots, null], /^Match 2: /],
    [[robots, { climb: 'baseline' }], /^Match 2: /], [[robots, { climb: 'qwen2.5:1.5b', pace: 'express' }], /./], [[{ climb: 'qwen2.5:1.5b', pace: 'express' }, { climb: 'gpt', pace: 'express' }], /^Match 2: /],
  ] as const) {
    const response = await post('/api/control/evening', { items });
    assert.ok(response.status === 400 || response.status === 409, `${response.status}`);
    assert.match(((await response.json()) as { error: string }).error, wrong);
  }
  assert.equal(store.matches.length, count, 'nothing is dealt unless all of it can be');

  const pc = await connectPc(['qwen2.5:1.5b'], firstCheap);
  assert.equal((await post('/api/control/evening', { items: Array(3).fill({ climb: 'qwen2.5:1.5b', pace: 'express' }) })).status, 409, 'there are only two sets');
  assert.equal(store.matches.length, count);
  assert.equal((await post('/api/control/evening', { items: [robots, final, ...Array(2).fill({ climb: 'qwen2.5:1.5b', pace: 'express' }), robots] })).status, 201);
  const status = async () => (await (await fetch(`${base}/api/status`)).json()) as ServerStatus;
  const planned = (await status()).evening!;
  assert.deepEqual([planned.over, planned.matches.length], [false, 19]);
  const ladders = planned.matches.map((id) => store.get(id)!.settings.ladder);
  assert.deepEqual([2, 9, 10, 17].map((i) => [ladders[i]!.step, ladders[i]!.set]), [[1, 1], [8, 1], [1, 2], [8, 2]], 'whoever climbs twice in one evening gets new cards the second time');
  assert.deepEqual(planned.matches.map((id) => store.get(id)!.settings.format).slice(0, 2), ['paired', 'final']);
  assert.deepEqual(await (await post('/api/control/evening/clear')).json(), { cleared: 18 });
  const { evening, current } = await status();
  assert.deepEqual(evening!.matches, [current]);
  await post(`/api/control/matches/${current}/stop`);
  await until(() => store.get(current!)!.isOver, 'the match is over');
  pc.close();
});

test('a phone gets on the list with a code, and nobody else does', async () => {
  const { key } = (await (await fetch(`${base}/api/phones`)).json()) as { key: string };
  assert.equal(Buffer.from(key, 'base64url').length, 65);
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  const subscription = { endpoint: 'https://web.push.apple.com/QAbc', keys: { p256dh: pair.getPublicKey('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } };
  for (const path of ['', '/code', '/test', '/add', '/remove']) assert.equal((await post(`/api/control/phones${path}`, { subscription }, null)).status, 401, path);
  assert.equal((await post('/api/phones', { code: '123456', subscription }, null)).status, 401);
  const { code } = (await (await post('/api/control/phones/code')).json()) as { code: string };
  assert.equal((await post('/api/phones', { code, subscription: { ...subscription, endpoint: 'https://example.com/x' } }, null)).status, 400);
  assert.equal((await post('/api/phones', { code, subscription, every: true, label: 'iPhone <b>' }, null)).status, 201);
  await until(() => posted.length === 1, 'it is welcomed');
  assert.equal(posted[0].url, subscription.endpoint);
  assert.equal((await post('/api/phones', { code, subscription }, null)).status, 401, 'a code works once');

  const known = async (endpoint: string) => ((await (await post('/api/phones/known', { endpoint }, null)).json()) as { known: boolean }).known;
  assert.deepEqual([await known(subscription.endpoint), await known('https://web.push.apple.com/other')], [true, false]);
  const list = async () => ((await (await post('/api/control/phones')).json()) as { phones: { id: string; label: string; every: boolean }[] }).phones;
  const [phone, ...others] = await list();
  assert.deepEqual([phone.label, phone.every, others.length], ['iPhone b', true, 0]);
  assert.ok(!JSON.stringify(phone).includes('QAbc'), 'its address stays on the server');
  assert.ok(!JSON.stringify(await (await fetch(`${base}/api/status`)).json()).includes('iPhone'), 'and spectators do not see it at all');
  assert.deepEqual(await (await post('/api/phones/leave', { endpoint: 'https://web.push.apple.com/other' }, null)).json(), { left: false });
  assert.deepEqual(await (await post('/api/phones/leave', { endpoint: subscription.endpoint }, null)).json(), { left: true });
  assert.deepEqual(await list(), []);
  // Whoever has the key does not need a code.
  assert.equal((await post('/api/control/phones/add', { subscription, every: false, label: 'Windows PC' })).status, 201);
  await until(() => posted.length === 2, 'it is welcomed too');
  await post('/api/control/phones/remove', { id: (await list())[0].id });
  assert.deepEqual(await list(), []);
});

test('what the players have needed so far is there for everybody to read', async () => {
  const habits = (await (await fetch(`${base}/api/habits`)).json()) as Record<string, Record<string, { moves: number }>>;
  assert.ok(Object.values(habits).some((h) => h.battle?.moves > 0));
});

test('a page from before the last update still plays pairs, but no final table', async () => {
  await until(() => !engine.online, 'the last PC is gone');
  const pc = await connectPc(['qwen2.5:1.5b', 'llama3.2:1b'], () => null, 1);
  const refused = await post('/api/control/matches', { ...MATCH, format: 'final' });
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /Reload it there, then deal again/);
  const allowed = await post('/api/control/matches', MATCH);
  assert.equal(allowed.status, 201);
  const { id } = (await allowed.json()) as MatchSummary;
  assert.equal((await post(`/api/control/matches/${id}/stop`)).status, 200);
  await until(() => store.get(id)!.isOver, 'the match stops');
  assert.equal((await post(`/api/control/matches/${id}/pause`)).status, 409, 'a match that is over stays over');
  pc.close(); await pc.done;
});

test('a hosted model that cannot be reached pauses the match instead of losing it hands', async () => {
  const hosted = 'anthropic/claude-haiku-5-5';
  const settings = { ...MATCH, players: { A: hosted, B: 'baseline' } };
  await until(() => !engine.online, 'the last PC is gone');
  const bare = await connectPc(['qwen2.5:1.5b'], firstCheap);
  const refused = await post('/api/control/matches', settings);
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /Haiku 5\.5.*Anthropic API key/);
  bare.close(); await bare.done;

  let credit = false;
  const pc = await connectPc([hosted], (job) => (credit ? firstCheap(job) : { ok: false, failure: 'unavailable', message: 'Your credit balance is too low', ms: 40 }));
  const { id } = (await (await post('/api/control/matches', settings)).json()) as MatchSummary;
  const match = store.get(id)!;
  await until(() => match.status === 'paused', 'the match pauses itself');
  const status = (await (await fetch(`${base}/api/status`)).json()) as ServerStatus;
  assert.match(status.engine.trouble!, /credit balance/);
  credit = true;
  assert.equal((await post(`/api/control/matches/${id}/resume`)).status, 200);
  await until(() => match.isOver, 'the match finishes once the model answers');
  const { tally } = match.summary();
  assert.equal(tally.A.fallbacks, 0, 'a refused key is not a fallback');
  assert.ok(tally.A.accepted > 0);
  assert.deepEqual(((await (await post('/api/control/models')).json()) as { models: string[] }).models, [hosted]);
  pc.close(); await pc.done;
});
