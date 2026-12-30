import type { DecisionSource, Exchange, FallbackCause, Gesture, MenuItem, PlayerInfo } from '../../shared/protocol.ts';
import { replySchema, systemPrompt, tableReport } from '../../shared/prompt.ts';
import { DEFAULT_GESTURE, readReply } from '../../shared/reply.ts';
import { baselineDecision, type Turn } from './baseline.ts';
import { PlayerFailure, type Engine } from './engine.ts';
import { sharpReply } from './sharp.ts';

export interface Decision {
  item: MenuItem;
  gesture: Gesture;
  source: DecisionSource;
  cause?: FallbackCause;
  detail?: string;
  gestureDefaulted?: true;
  latencyMs: number;
  /** What came back, word for word. `questionFor` has what was asked. */
  answer: Omit<Exchange, 'seq' | 'hand' | 'player' | 'prompt'>;
}

export interface DecideOptions {
  engine: Engine;
  timeoutMs: number;
  temperature: number;
  /** Seeds sampling, so a match can be replayed on the same hardware. */
  seed: string;
  signal?: AbortSignal;
}

/** Everything a player is told about this decision. The baseline bot works from the numbers instead. */
export const questionFor = (player: PlayerInfo, turn: Turn): string | null => (player.kind === 'baseline' ? null : tableReport(turn));

/** Check when it is free, otherwise fold. */
export function fallbackItem(menu: MenuItem[]): MenuItem {
  const item = menu.find((m) => m.action.kind === 'check') ?? menu.find((m) => m.action.kind === 'fold');
  if (!item) throw new Error('Every menu has a check or a fold');
  return item;
}

export async function decide(player: PlayerInfo, turn: Turn, options: DecideOptions): Promise<Decision> {
  const started = performance.now();
  if (player.kind === 'baseline') {
    const { item, gesture, equity } = baselineDecision(turn, options.seed);
    return { item, gesture, source: 'baseline', latencyMs: Math.round(performance.now() - started), answer: { reply: `estimated equity ${equity.toFixed(3)}` } };
  }

  const answer: Decision['answer'] = { reply: null };
  const fallBack = (cause: FallbackCause, detail: string, latencyMs: number): Decision => ({
    item: fallbackItem(turn.menu), gesture: DEFAULT_GESTURE, source: 'fallback', cause, detail, latencyMs, answer,
  });

  let latencyMs = 0;
  if (player.kind === 'test') {
    answer.reply = sharpReply(turn, options.seed);
    latencyMs = Math.round(performance.now() - started);
  } else {
    let asked = 0;
    try {
      const { text, ms, promptTokens, replyTokens, digest } = await options.engine.chat({
        model: player.id,
        system: systemPrompt(turn.mode),
        user: questionFor(player, turn)!,
        schema: replySchema(turn.menu),
        temperature: options.temperature,
        seed: Number.parseInt(options.seed.slice(0, 8), 16) & 0x7fffffff,
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        onAsk: () => { asked++; },
      });
      latencyMs = ms;
      Object.assign(answer, { reply: text, promptTokens, replyTokens, ...(digest && { digest }), ...(asked > 1 && { asked }) });
    } catch (error) {
      if (!(error instanceof PlayerFailure)) throw error;
      if (asked > 1) answer.asked = asked;
      return fallBack(error.failure, error.message, error.ms ?? 0);
    }
  }

  // The schema sent to Ollama should already guarantee a legal answer, but a reply is still untrusted text.
  const reading = readReply(answer.reply!, turn.menu.map((m) => m.id));
  if (!reading.ok) return fallBack(reading.cause, reading.detail, latencyMs);
  const { ok: _, id, ...gesture } = reading;
  return { item: turn.menu.find((m) => m.id === id)!, ...gesture, source: player.kind === 'test' ? 'baseline' : 'model', latencyMs, answer };
}
