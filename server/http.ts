import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import {
  BIG_BLIND, editionFor, FORMATS, HANDS_PER_LEVEL, levelsFor, MODES, SMALL_BLIND, STACK_LIMITS, USUAL_STACK,
  type Benchmark, type EngineHello, type EngineReply, type Game, type MatchSettings, type MatchSummary, type Pace, type PlayerId, type ServerStatus, type StreamMessage,
} from '../shared/protocol.ts';
import { ControllerAuth } from './auth.ts';
import type { Config } from './config.ts';
import { benchmark } from './match/benchmark.ts';
import { leaderboard } from './match/leaderboard.ts';
import type { Course } from './match/course.ts';
import type { MatchStore } from './match/store.ts';
import { ControlError, type Table } from './match/table.ts';
import type { EngineRoom } from './players/engine.ts';
import { HOSTED } from '../shared/players.ts';
import { isPlayer, playerById, PLAYERS } from './players/registry.ts';
import { newSeed } from './poker/rng.ts';

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.bin', '.webmanifest', '.txt']);

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    // The page may talk to Ollama on the PC it is open on and to the companies hosting models, because the
    // engine is a browser. Nothing else, so an API key kept there has nowhere else to go.
    "font-src 'self'; connect-src 'self' http://127.0.0.1:* http://localhost:* https://api.anthropic.com " +
    "https://api.openai.com https://api.x.ai https://generativelanguage.googleapis.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'",
};

const STREAM_HEADERS = {
  ...SECURITY_HEADERS,
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
  connection: 'keep-alive',
};

const MAX_STREAMS = 400;

/** Holds open event streams. Spectators can only listen, so there is nothing on this channel to abuse. */
export class Broadcast {
  private readonly clients = new Set<ServerResponse>();

  constructor() {
    // Proxies drop idle responses after about 100 seconds; a comment every 20 keeps them open.
    setInterval(() => this.raw(': still here\n\n'), 20_000).unref();
  }

  get size(): number {
    return this.clients.size;
  }

  add(response: ServerResponse, hello: StreamMessage): void {
    response.writeHead(200, STREAM_HEADERS);
    response.write(`retry: 2000\n\ndata: ${JSON.stringify(hello)}\n\n`);
    this.clients.add(response);
    response.on('close', () => this.clients.delete(response));
  }

  send(message: StreamMessage): void {
    this.raw(`data: ${JSON.stringify(message)}\n\n`);
  }

  private raw(text: string): void {
    for (const client of this.clients) {
      // A reader this far behind is gone or stuck; it will reconnect and catch up from a snapshot.
      if (client.writableLength > 1_000_000) client.destroy();
      else client.write(text);
    }
  }

  close(): void {
    for (const client of this.clients) client.end();
  }
}

export interface AppContext {
  config: Config;
  store: MatchStore;
  course: Course;
  table: Table;
  broadcast: Broadcast;
  engine: EngineRoom;
  status(): ServerStatus;
}

export function createApp(app: AppContext): Server {
  const auth = new ControllerAuth(app.config.controllerKey);
  const files = new StaticFiles(app.config.webDir);

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname.startsWith('/api/')) await api(request, response, url);
      else if (request.method === 'GET' || request.method === 'HEAD') files.serve(request, response, url.pathname);
      else throw new RequestError(405, 'Method not allowed');
    } catch (error) {
      const status = error instanceof RequestError ? error.status : error instanceof ControlError ? 409 : 500;
      if (status === 500) console.error(error);
      if (response.headersSent) return response.destroy();
      sendJson(request, response, status, { error: status === 500 ? 'Something went wrong on the server' : (error as Error).message });
    }
  });

  async function api(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const parts = url.pathname.slice(5).split('/').filter(Boolean);
    const json = (status: number, body: unknown) => sendJson(request, response, status, body);

    // Monitors like to ask for the headers alone. Node leaves out the body of the reply by itself.
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (parts[0] === 'health') return json(200, { ok: true, engine: app.engine.online, spectators: app.broadcast.size });
      if (parts[0] === 'status') return json(200, app.status());
      if (parts[0] === 'benchmark') return json(200, readBenchmark(app));
      if (parts[0] === 'leaderboard') return json(200, leaderboard(app.store.matches.map((m) => ({ settings: m.settings, results: m.results(), tally: m.summary().tally }))));
      if (parts[0] === 'stream') {
        if (request.method === 'HEAD') return json(200, null);
        if (app.broadcast.size >= MAX_STREAMS) throw new RequestError(503, 'The platform is full, try again shortly');
        return app.broadcast.add(response, { type: 'status', status: app.status() });
      }
      if (parts[0] === 'matches' && parts[1]) {
        const match = app.store.get(parts[1]);
        if (!match) throw new RequestError(404, 'No such match');
        if (parts.length === 2) return json(200, match.document());
        if (parts[2] === 'export') {
          response.setHeader('content-disposition', `attachment; filename="all-in-ai-match-${match.id}.json"`);
          return json(200, match.export());
        }
      }
      throw new RequestError(404, 'Not found');
    }

    if (request.method !== 'POST' || parts[0] !== 'control') throw new RequestError(405, 'Spectators can look but not touch');
    const verdict = auth.check(request);
    if (verdict === 'throttled') throw new RequestError(429, 'Too many wrong keys. Try again in a few minutes.');
    if (verdict === 'denied') throw new RequestError(401, 'That controller key is not right');

    if (parts[1] === 'key') return json(200, { ok: true });
    // Which models the connected PC can run, for a controller sitting somewhere else.
    if (parts[1] === 'models') return json(200, { models: app.engine.hello?.models.map((m) => m.name) ?? [] });
    if (parts[1] === 'engine' && parts.length === 2) {
      const hello = readHello(await readBody(request));
      response.writeHead(200, STREAM_HEADERS);
      return app.engine.attach(response, hello);
    }
    if (parts[1] === 'engine' && parts[2] && parts[3] === 'reply') {
      const accepted = app.engine.settle(parts[2], readReplyBody(await readBody(request)));
      return json(accepted ? 200 : 410, { accepted });
    }
    if (parts[1] === 'engine' && parts[2] && parts[3] === 'leave') return json(200, { left: app.engine.leave(parts[2]) });
    if (parts[1] === 'matches' && parts.length === 2) {
      const { settings, seed } = readSettings(await readBody(request), app.config.defaultTimeoutMs);
      requireModels(settings.format, Object.values(settings.players), settings.guess);
      return json(201, deal([{ settings, seed }]));
    }
    // A climb up the Ladder takes a match for every robot. The cards and the conditions are not up to anybody.
    if (parts[1] === 'ladder' && parts.length === 2) {
      const { player, pace } = readClimb(await readBody(request));
      requireModels('ladder', [player]);
      return json(201, deal(app.course.climb(player, pace, app.config.defaultTimeoutMs)));
    }
    if (parts[1] === 'matches' && parts[2] && parts[3]) {
      const id = parts[2], match = app.store.get(id);
      switch (parts[3]) {
        case 'pause': app.table.pause(id); break;
        case 'resume': app.table.resume(id); break;
        case 'step': app.table.step(id); break;
        case 'stop': app.table.stop(id); break;
        default: throw new RequestError(404, 'Not found');
      }
      return json(200, match!.summary());
    }
    throw new RequestError(404, 'Not found');
  }

  /** Make sure that the connected PC can play for everybody who has to think. */
  function requireModels(game: Game, players: PlayerId[], guess?: boolean): void {
    const models = players.map(playerById).filter((p) => p.kind === 'model');
    if (models.length && app.engine.online && app.engine.hello!.edition < editionFor(game, guess)) {
      throw new RequestError(409, 'The page on the PC that runs the models is from before the last update. Reload it there, then deal again.');
    }
    for (const { id, provider, name } of models) {
      if (app.engine.has(id)) continue;
      if (!app.engine.online) throw new RequestError(409, 'No PC is running the models yet. Connect one first.');
      throw new RequestError(409, provider && provider !== 'ollama'
        ? `The PC running the models cannot use ${name}. Check its ${HOSTED[provider].company} API key.`
        : `The PC running the models does not have ${id}. Run: ollama pull ${id}`);
    }
  }

  /** Put matches at the end of the queue. Returns the first of them. */
  function deal(matches: { settings: MatchSettings; seed: string }[]): MatchSummary {
    const [first] = matches.map(({ settings, seed }) => app.store.create(settings, seed));
    app.table.wake();
    app.broadcast.send({ type: 'status', status: app.status() });
    return first.summary();
  }
}

export function readClimb(body: unknown): { player: PlayerId; pace: Pace } {
  const { player, pace } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!isPlayer(player) || playerById(player).kind === 'baseline') throw new RequestError(400, 'player must be a model, such as qwen2.5:1.5b or anthropic/claude-haiku-5-5');
  return { player, pace: pace === 'express' ? 'express' : 'broadcast' };
}

function readBenchmark(app: AppContext): Benchmark {
  return benchmark(
    app.store.matches.map(({ settings: { mode, format, players, stack, guess, ladder }, events }) => ({ mode, format, players, stack, guess, ladder, events })),
  );
}

export function readSettings(body: unknown, defaultTimeoutMs: number): { settings: MatchSettings; seed: string } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const fail = (message: string): never => { throw new RequestError(400, message); };
  const within = (name: string, value: unknown, low: number, high: number, fallback: number): number => {
    if (value === undefined || value === null || value === '') return fallback;
    const n = Number(value);
    return Number.isFinite(n) && n >= low && n <= high ? n : fail(`${name} must be between ${low} and ${high}`);
  };
  const players = (input.players ?? {}) as Record<string, unknown>;
  for (const side of ['A', 'B']) {
    if (!isPlayer(players[side])) fail(`Player ${side} must be one of ${PLAYERS.map((p) => p.id).join(', ')}, or a hosted model such as anthropic/claude-haiku-5-5`);
  }
  if (players.A === players.B) fail('Choose two different players');
  const mode = MODES.find((m) => m === input.mode) ?? fail('mode must be "poker" or "tells"');
  const format = input.format === undefined ? 'paired' : FORMATS.find((f) => f === input.format) ?? fail('format must be "paired" or "final"');
  const stack = Math.round(within('stack', input.stack, STACK_LIMITS.least, STACK_LIMITS.most, USUAL_STACK[format]));
  const seed = input.seed === undefined || input.seed === '' ? newSeed() : input.seed;
  if (typeof seed !== 'string' || !/^[\w .:-]{1,64}$/.test(seed)) fail('seed must be 1 to 64 letters, digits, spaces or . : - _');
  return {
    seed: seed as string,
    settings: {
      players: { A: players.A as string, B: players.B as string },
      mode,
      format,
      pairs: format === 'final' ? 0 : Math.round(within('pairs', input.pairs, 1, 500, 10)),
      stack,
      blinds: [SMALL_BLIND, BIG_BLIND],
      ...(format === 'final' && { rise: { hands: HANDS_PER_LEVEL, levels: levelsFor(stack) } }),
      timeoutMs: Math.round(within('timeoutMs', input.timeoutMs, 100, 300_000, defaultTimeoutMs)),
      temperature: within('temperature', input.temperature, 0, 2, 0.8),
      pace: input.pace === 'express' ? 'express' : 'broadcast',
      // At a final table they say what they are thinking instead, and nothing about that game changes.
      ...(format === 'paired' && input.guess === true && { guess: true as const }),
    },
  };
}

/** A long answer is still evidence, so it is kept whole up to a size no move will ever need. */
const LONGEST_REPLY = 32_000;
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

function readHello(body: unknown): EngineHello {
  const input = (body ?? {}) as Record<string, unknown>;
  const models = Array.isArray(input.models) ? input.models.slice(0, 1000) : [];
  return {
    // A page from before editions were counted does not mention one.
    edition: count(input.edition) || 1,
    ollama: text(input.ollama, 40),
    platform: text(input.platform, 40),
    models: models.map((m: Record<string, unknown>) => ({
      name: text(m?.name, 120), digest: text(m?.digest, 80), quantization: text(m?.quantization, 40),
    })),
  };
}

function readReplyBody(body: unknown): EngineReply {
  const input = (body ?? {}) as Record<string, unknown>;
  const job = text(input.job, 64);
  const ms = count(input.ms);
  if (input.ok === true) {
    return {
      job, ok: true, text: text(input.text, LONGEST_REPLY), promptTokens: count(input.promptTokens), replyTokens: count(input.replyTokens), ms,
      ...(typeof input.outside === 'string' && { outside: text(input.outside, 200) }),
    };
  }
  const failure = input.failure === 'timeout' || input.failure === 'unavailable' ? input.failure : 'model_error';
  return { job, ok: false, failure, message: text(input.message, 300), ms };
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 262_144) throw new RequestError(413, 'That request is too large');
  }
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new RequestError(400, 'The request body is not valid JSON'); }
}

function sendJson(request: IncomingMessage, response: ServerResponse, status: number, body: unknown): void {
  let payload = Buffer.from(JSON.stringify(body));
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'accept-encoding',
  };
  if (payload.length > 1400 && String(request.headers['accept-encoding'] ?? '').includes('gzip')) {
    payload = gzipSync(payload, { level: 5 });
    headers['content-encoding'] = 'gzip';
  }
  response.writeHead(status, { ...headers, 'content-length': String(payload.length) }).end(payload);
}

/** Serves the built app. Fingerprinted assets are cached for good and compressed once. */
const shrink = (raw: Buffer, encoding: 'br' | 'gzip'): Buffer => encoding === 'br'
  ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
  : gzipSync(raw, { level: 9 });

/** The picture that chats and social networks show with a link. They want its whole address, which only the visitor's request can tell. */
function sharePicture(request: IncomingMessage): string {
  const host = request.headers.host ?? '', safe = request.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return '';
  return `<meta property="og:image" content="${safe}://${host}/brand/share.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Two animals in evening dress play poker by lamplight in a train at night">`;
}

class StaticFiles {
  private readonly root: string;
  private readonly compressed = new Map<string, Buffer>();

  constructor(root: string) {
    this.root = root;
  }

  serve(request: IncomingMessage, response: ServerResponse, pathname: string): void {
    let file = this.resolve(pathname);
    if (!file) {
      // Unknown paths without an extension are links into the app itself.
      if (extname(pathname)) throw new RequestError(404, 'Not found');
      file = this.resolve('/index.html');
      if (!file) throw new RequestError(503, 'The web app has not been built. Run "npm run build".');
    }
    const type = extname(file);
    const headers: Record<string, string> = {
      ...SECURITY_HEADERS,
      'content-type': TYPES[type] ?? 'application/octet-stream',
      // Proxies are asked not to add scripts of their own to a page that may be holding API keys.
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache, no-transform',
      vary: 'accept-encoding',
    };
    const encodings = String(request.headers['accept-encoding'] ?? '');
    const encoding = COMPRESSIBLE.has(type) ? (encodings.includes('br') ? 'br' : encodings.includes('gzip') ? 'gzip' : null) : null;
    if (type === '.html') {
      const page = readFileSync(file, 'utf8').replace('</head>', `${sharePicture(request)}</head>`), body = encoding ? shrink(Buffer.from(page), encoding) : Buffer.from(page);
      response.writeHead(200, { ...headers, ...(encoding && { 'content-encoding': encoding }), 'content-length': String(body.length) });
      response.end(request.method === 'HEAD' ? undefined : body);
      return;
    }
    if (encoding) {
      const stamp = statSync(file).mtimeMs;
      const key = `${encoding}:${stamp}:${file}`;
      let body = this.compressed.get(key);
      if (!body) {
        body = shrink(readFileSync(file), encoding);
        this.compressed.set(key, body);
      }
      response.writeHead(200, { ...headers, 'content-encoding': encoding, 'content-length': String(body.length) });
      response.end(request.method === 'HEAD' ? undefined : body);
      return;
    }
    response.writeHead(200, { ...headers, 'content-length': String(statSync(file).size) });
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).pipe(response);
  }

  private resolve(pathname: string): string | null {
    let decoded: string;
    try { decoded = decodeURIComponent(pathname); } catch { return null; }
    const file = normalize(join(this.root, decoded === '/' ? 'index.html' : decoded));
    if (!file.startsWith(this.root + sep) || !existsSync(file) || !statSync(file).isFile()) return null;
    return file;
  }
}
