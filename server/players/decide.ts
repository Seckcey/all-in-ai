import type { DecisionSource, Exchange, FallbackCause, Gesture, MatchSettings, MenuItem, PlayerInfo } from '../../shared/protocol.ts';
import { replySchema, systemPrompt, tableReport } from '../../shared/prompt.ts';
import { DEFAULT_GESTURE, extrasIn, readReply } from '../../shared/reply.ts';
import type { Turn } from './baseline.ts';
import { PlayerFailure, type Engine } from './engine.ts';
import { robotDecision } from './robots.ts';
import { sharpReply } from './sharp.ts';

export interface Decision {
  item: MenuItem;
  gesture: Gesture;
  source: DecisionSource;
  cause?: FallbackCause;
  detail?: string;
  gestureDefaulted?: true;
  thought?: string;
  guess?: number;
  latencyMs: number;
  /** What came back, word for word. `questionFor` has what was asked. */
  answer: Omit<Exchange, 'seq' | 'hand' | 'player' | 'prompt'>;
}

export interface DecideOptions {
  engine: Engine;
  settings: MatchSettings;
  /** Seeds sampling, so a match can be replayed on the same hardware. */
  seed: string;
  signal?: AbortSignal;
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
const roomFor = ({ format, guess }: Turn): number => (format === 'final' ? 150 : 60) + (guess ? 15 : 0);

export async function decide(player: PlayerInfo, turn: Turn, options: DecideOptions): Promise<Decision> {
  const started = performance.now();
  const extras = extrasIn({ format: turn.format, guess: turn.guess || undefined });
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
  const fallBack = (cause: FallbackCause, detail: string, latencyMs: number, { thought, guess }: Pick<Decision, 'thought' | 'guess'> = {}): Decision => ({
    item: fallbackItem(turn.menu), gesture: DEFAULT_GESTURE, source: 'fallback', cause, detail, latencyMs, answer, ...(thought && { thought }), ...(guess !== undefined && { guess }),
  });

  let latencyMs = 0;
  if (player.kind === 'test') {
    answer.reply = sharpReply(turn, options.seed);
    latencyMs = Math.round(performance.now() - started);
  } else {
    let asked = 0;
    try {
      const { text, ms, promptTokens, replyTokens, digest, outside } = await options.engine.chat({
        model: player.id,
        system: systemPrompt(options.settings),
        user: questionFor(player, turn)!,
        schema: replySchema(turn),
        room: roomFor(turn),
        temperature: options.settings.temperature,
        seed: Number.parseInt(options.seed.slice(0, 8), 16) & 0x7fffffff,
        timeoutMs: options.settings.timeoutMs,
        signal: options.signal,
        onAsk: () => { asked++; },
      });
      latencyMs = ms;
      Object.assign(answer, { reply: text, promptTokens, replyTokens, ...(digest && { digest }), ...(asked > 1 && { asked }), ...(outside !== undefined && { outside }) });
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
  const { ok: _, id, ...gesture } = reading;
  return { item: turn.menu.find((m) => m.id === id)!, ...gesture, source: player.kind === 'test' ? 'baseline' : 'model', latencyMs, answer };
}
