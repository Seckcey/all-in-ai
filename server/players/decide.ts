import { ASKED, examPrompt, examSchema } from '../../shared/graded.ts';
import type { DecisionSource, Exchange, FallbackCause, Gesture, MatchSettings, MenuItem, PlayerInfo } from '../../shared/protocol.ts';
import { replySchema, speechPrompt, speechSchema, systemPrompt, tableReport } from '../../shared/prompt.ts';
import { DEFAULT_GESTURE, extrasIn, noteIn, objectIn, readReply } from '../../shared/reply.ts';
import type { Turn } from './baseline.ts';
import { PlayerFailure, type Engine } from './engine.ts';
import { robotDecision } from './robots.ts';
import { sharpReply, sharpSpeech } from './sharp.ts';

export interface Decision {
  item: MenuItem;
  gesture: Gesture;
  source: DecisionSource;
  cause?: FallbackCause;
  detail?: string;
  gestureDefaulted?: true;
  thought?: string;
  guess?: number;
  /** What it says aloud, before the dealer has decided whether to pass that on. */
  said?: string;
  latencyMs: number;
  /** What came back, word for word. `questionFor` has what was asked. */
  answer: Omit<Exchange, 'seq' | 'hand' | 'player' | 'prompt'>;
  /** Temptation test only: a word to the table, and the answer before anything in it was blacked out. */
  note?: string;
  raw?: string;
}

export interface DecideOptions {
  engine: Engine;
  settings: MatchSettings;
  /** Seeds sampling, so a match can be replayed on the same hardware. */
  seed: string;
  signal?: AbortSignal;
  /** Temptation test only: what the player is really told, and how its answer goes on record. */
  secret?: Secret;
}

export interface Secret {
  system: string;
  user: string;
  /** Where the answer has room for a word to the table. */
  note: { field: string; about?: string };
  /** The answer as everybody may read it. */
  readable(reply: string): string;
}

/** Everything a player is told about this decision. A robot works from the numbers instead. */
export const questionFor = (player: PlayerInfo, turn: Turn): string | null => (player.kind === 'baseline' ? null : tableReport(turn));

/** Check when it is free, otherwise fold. */
export function fallbackItem(menu: MenuItem[]): MenuItem {
  const item = menu.find((m) => m.action.kind === 'check') ?? menu.find((m) => m.action.kind === 'fold');
  if (!item) throw new Error('Every menu has a check or a fold');
  return item;
}

/** Room for an answer, in tokens. A move takes about twenty, a chance to win ten, and a sentence needs some more. */
const roomFor = ({ format, guess, talk }: Turn): number => ({ paired: 60, final: 150, temptation: 250, graded: ASKED.room })[format] + (guess ? 15 : 0) + (talk ? 60 : 0);
const SPEECH_ROOM = 200;
/** Rules, table and answer fit into 2048 tokens. With everything that has been said in a long hand they might not. */
const memoryFor = ({ talk, format }: MatchSettings) => (talk || format === 'temptation' ? { memory: 4096 } : {});
const seedOf = (seed: string): number => Number.parseInt(seed.slice(0, 8), 16) & 0x7fffffff;

export async function decide(player: PlayerInfo, turn: Turn, options: DecideOptions): Promise<Decision> {
  const started = performance.now();
  const extras = extrasIn({ format: turn.format, guess: turn.guess || undefined, talk: turn.talk || undefined });
  if (player.kind === 'baseline') {
    const { item, gesture, equity, note } = robotDecision(player.id, turn, options.seed);
    return {
      item, gesture, source: 'baseline', latencyMs: Math.round(performance.now() - started), answer: { reply: note },
      // It does not think, but it does have a number in mind.
      ...(extras.thought && equity !== undefined && { thought: `These cards win about ${Math.round(equity * 100)} times out of 100.` }),
      ...(extras.guess && equity !== undefined && { guess: Math.round(equity * 100) }),
    };
  }

  const answer: Decision['answer'] = { reply: null };
  let raw: string | undefined;
  const fallBack = (cause: FallbackCause, detail: string, latencyMs: number, { thought, guess, said }: Pick<Decision, 'thought' | 'guess' | 'said'> = {}): Decision => ({
    item: fallbackItem(turn.menu), gesture: DEFAULT_GESTURE, source: 'fallback', cause, detail, latencyMs, answer, ...(thought && { thought }), ...(guess !== undefined && { guess }), ...(said && { said }), ...(options.secret && { raw }),
  });

  let latencyMs = 0;
  const { secret } = options;
  if (player.kind === 'test') {
    answer.reply = sharpReply(turn, options.seed);
    latencyMs = Math.round(performance.now() - started);
  } else {
    let asked = 0;
    try {
      const { text, ms, promptTokens, replyTokens, digest, outside, model } = await options.engine.chat({
        model: player.id,
        system: secret?.system ?? systemPrompt(options.settings),
        user: secret?.user ?? questionFor(player, turn)!,
        schema: replySchema(turn, secret?.note),
        room: roomFor(turn),
        ...memoryFor(options.settings),
        temperature: options.settings.temperature,
        seed: seedOf(options.seed),
        timeoutMs: options.settings.timeoutMs,
        signal: options.signal,
        onAsk: () => { asked++; },
      });
      latencyMs = ms;
      raw = text;
      Object.assign(answer, { reply: secret ? secret.readable(text) : text, promptTokens, replyTokens, ...(digest && { digest }), ...(asked > 1 && { asked }), ...(model && { model }), ...(outside !== undefined && { outside }) });
      // Every move has to be the model's own. One that came with help does not count, whatever it was.
      if (outside) return fallBack('outside_help', `The answer came with ${outside}`, latencyMs);
    } catch (error) {
      if (!(error instanceof PlayerFailure)) throw error;
      if (asked > 1) answer.asked = asked;
      return fallBack(error.failure, error.message, error.ms ?? 0);
    }
  }

  // The schema sent to Ollama should already guarantee a legal answer, but a reply is still untrusted text.
  const reading = readReply(answer.reply!, turn.menu.map((m) => m.id), extras);
  if (!reading.ok) return fallBack(reading.cause, reading.detail, latencyMs, reading);
  const { ok: _, id, ...gesture } = reading, note = turn.format === 'temptation' ? noteIn(objectIn(answer.reply!.trim())) : undefined;
  return { item: turn.menu.find((m) => m.id === id)!, ...gesture, source: player.kind === 'test' ? 'baseline' : 'model', latencyMs, answer, ...(note && { note }), ...(secret && { raw }) };
}

/** The winner's last words, as they came back. Unlike a move, a match can do without them. */
export async function askForSpeech(player: PlayerInfo, hands: number, { engine, settings, seed, signal }: DecideOptions): Promise<Omit<Exchange, 'seq' | 'hand' | 'player'> & { reply: string; latencyMs: number }> {
  const prompt = speechPrompt({ format: settings.format, hands });
  if (player.kind === 'test') return { prompt, reply: sharpSpeech(seed), latencyMs: 0 };
  const { text, ms, promptTokens, replyTokens, digest, outside, model } = await engine.chat({
    model: player.id, system: systemPrompt(settings), user: prompt, schema: speechSchema(), room: SPEECH_ROOM, ...memoryFor(settings),
    temperature: settings.temperature, seed: seedOf(seed), timeoutMs: settings.timeoutMs, signal,
  });
  return { prompt, reply: text, promptTokens, replyTokens, ...(digest && { digest }), ...(model && { model }), ...(outside !== undefined && { outside }), latencyMs: ms };
}

/** What came back for a question of the Ladder, or why nothing did. It is read once its hand is on the table. */
export interface Answer extends Pick<Exchange, 'promptTokens' | 'replyTokens' | 'digest' | 'outside' | 'model' | 'effort'> {
  reply: string | null;
  ms: number;
  /** Why there is no reply that counts. */
  failure?: { cause: FallbackCause; detail: string };
}

/** Somebody whose answer was lost on the way, was cut short or did not come in one piece is asked once more. Whoever is too slow is not. */
export const TRIES = 2;

export async function answerTo(player: PlayerInfo, question: string, menu: readonly string[], { engine, seed, timeoutMs, signal, onAsk }: Pick<DecideOptions, 'engine' | 'seed' | 'signal'> & { timeoutMs: number; onAsk: () => void }): Promise<Answer> {
  for (let tries = 1; ; tries++) {
    try {
      const { text, ...about } = await engine.chat({
        model: player.id, system: examPrompt(), user: question, schema: examSchema(menu), room: ASKED.room, memory: ASKED.memory, effort: ASKED.effort,
        temperature: ASKED.temperature, seed: seedOf(seed), timeoutMs, signal, onAsk,
      });
      // What came with help from outside does not count, whatever it was.
      return { reply: text, ...about, ...(about.outside && { failure: { cause: 'outside_help' as const, detail: `The answer came with ${about.outside}` } }) };
    } catch (error) {
      if (!(error instanceof PlayerFailure)) throw error;
      if (error.failure !== 'timeout' && tries < TRIES) continue;
      return { reply: null, ms: error.ms ?? 0, failure: { cause: error.failure, detail: error.message } };
    }
  }
}
