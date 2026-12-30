import {
  isGesture, type DecisionSource, type FallbackCause, type Gesture, type MenuItem, type PlayerInfo,
} from '../../shared/protocol.ts';
import { baselineDecision } from './baseline.ts';
import { PlayerFailure, type Engine } from './engine.ts';
import { replySchema, systemPrompt, tableReport, type Situation } from './prompt.ts';

export interface Decision {
  item: MenuItem;
  gesture: Gesture;
  source: DecisionSource;
  cause?: FallbackCause;
  detail?: string;
  gestureDefaulted?: boolean;
  latencyMs: number;
  /** Kept for the export, and private until the deal has been played from both seats. */
  trace: { prompt: string | null; reply: string | null; promptTokens?: number; replyTokens?: number };
}

export interface DecideOptions {
  engine: Engine;
  timeoutMs: number;
  temperature: number;
  /** Seeds sampling, so a match can be replayed on the same hardware. */
  seed: string;
  signal?: AbortSignal;
}

const DEFAULT_GESTURE: Gesture = 'hold_still';

/** Check when it is free, otherwise fold. */
export function fallbackItem(menu: MenuItem[]): MenuItem {
  const item = menu.find((m) => m.action.kind === 'check') ?? menu.find((m) => m.action.kind === 'fold');
  if (!item) throw new Error('Every menu has a check or a fold');
  return item;
}

/**
 * Match a raw reply to the menu. The schema sent to Ollama should already guarantee a legal answer,
 * but the reply is still untrusted text: nothing reaches the table without passing through here and
 * then through the engine.
 */
export function readReply(text: string, menu: MenuItem[]): { item: MenuItem; gesture: Gesture; gestureDefaulted?: boolean } {
  const trimmed = text.trim();
  if (!trimmed) throw new PlayerFailure('empty_reply', 'The reply was empty');
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    throw new PlayerFailure('not_json', `Received ${JSON.stringify(trimmed.slice(0, 80))}`);
  }
  const { action, gesture } = (value && typeof value === 'object' ? value : {}) as { action?: unknown; gesture?: unknown };
  if (typeof action !== 'string') throw new PlayerFailure('no_action', `Received ${JSON.stringify(trimmed.slice(0, 80))}`);
  const item = menu.find((m) => m.id === action);
  if (!item) throw new PlayerFailure('illegal_action', `"${action.slice(0, 40)}" is not on the menu`);
  return isGesture(gesture) ? { item, gesture } : { item, gesture: DEFAULT_GESTURE, gestureDefaulted: true };
}

export async function decide(player: PlayerInfo, situation: Situation, options: DecideOptions): Promise<Decision> {
  if (player.kind === 'baseline') {
    const started = performance.now();
    const { item, gesture, equity } = baselineDecision(situation, options.seed);
    return { item, gesture, source: 'baseline', latencyMs: Math.round(performance.now() - started), trace: { prompt: null, reply: `estimated equity ${equity.toFixed(3)}` } };
  }

  const prompt = tableReport(situation);
  let reply: string | null = null;
  let latencyMs = 0;
  try {
    const answer = await options.engine.chat({
      model: player.id,
      system: systemPrompt(situation.mode),
      user: prompt,
      schema: replySchema(situation.menu),
      temperature: options.temperature,
      seed: Number.parseInt(options.seed.slice(0, 8), 16) & 0x7fffffff,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    reply = answer.text;
    latencyMs = answer.ms;
    const chosen = readReply(reply, situation.menu);
    return {
      ...chosen, source: 'model', latencyMs,
      trace: { prompt, reply, promptTokens: answer.promptTokens, replyTokens: answer.replyTokens },
    };
  } catch (error) {
    if (!(error instanceof PlayerFailure)) throw error;
    return {
      item: fallbackItem(situation.menu), gesture: DEFAULT_GESTURE,
      source: 'fallback', cause: error.failure, detail: error.message, latencyMs: error.ms ?? latencyMs,
      trace: { prompt, reply },
    };
  }
}
