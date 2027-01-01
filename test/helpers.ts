import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GESTURES, HANDS_PER_LEVEL, levelsFor, USUAL_STACK, type MatchSettings } from '../shared/protocol.ts';
import { MatchStore } from '../server/match/store.ts';
import { Table, type TableHooks } from '../server/match/table.ts';
import type { Engine, ModelReply, ModelRequest } from '../server/players/engine.ts';
import { SeededRandom } from '../server/poker/rng.ts';

export const settings = (over: Partial<MatchSettings> = {}): MatchSettings => ({
  players: { A: 'qwen2.5:1.5b', B: 'llama3.2:1b' }, mode: 'poker', format: 'paired', pairs: 4, stack: USUAL_STACK.paired, blinds: [1, 2],
  timeoutMs: 1000, temperature: 0.8, pace: 'express', ...over,
});
/** What a match needs on top of that to be a final table, with the usual chips or another number of them. */
export const finalWith = (stack: number): Partial<MatchSettings> => ({ format: 'final', pairs: 0, stack, rise: { hands: HANDS_PER_LEVEL, levels: levelsFor(stack) } });
export const FINAL = finalWith(USUAL_STACK.final);

export function tempDir(): { dir: string; clean: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'model-poker-test-'));
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) };
}

export const menuOf = (request: ModelRequest): string[] =>
  (request.schema as { properties: { action: { enum: string[] } } }).properties.action.enum;

export const reply = (text: string, ms = 5): ModelReply => ({ text, ms, promptTokens: 1, replyTokens: 1 });

/** Silence, a tease, a bluff, and something that the dealer keeps to himself. */
export const LINES = ['', 'You will not dare to call that.', 'I have a flush.', 'I am holding the ace of spades.'];

/** Stands in for a model: picks from the menu using only the request's seed, so runs are repeatable. */
export class FakeEngine implements Engine {
  readonly requests: ModelRequest[] = [];
  before: (n: number) => void | Promise<void> = () => {};
  answer: ((request: ModelRequest) => ModelReply) | null = null;

  async chat(request: ModelRequest): Promise<ModelReply> {
    this.requests.push(request);
    await this.before(this.requests.length);
    request.signal?.throwIfAborted();
    if (this.answer) return this.answer(request);
    const rng = new SeededRandom(String(request.seed));
    const { properties } = request.schema as { properties: object }, aloud = 'thought' in properties;
    if ('why' in properties) return reply(JSON.stringify({ why: 'It bets that with nothing.', action: rng.pick(menuOf(request)), sure: 60 }));
    if ('speech' in properties) return reply(JSON.stringify({ speech: 'I would like to thank the dealer.' }));
    // The move has to be the same whether or not there is a guess before it.
    const guess = 'win_chance' in properties && { win_chance: new SeededRandom(`guess ${request.seed}`).below(101) };
    return reply(JSON.stringify({ ...(aloud && { thought: 'I like where this is going.' }), ...guess, action: rng.pick(menuOf(request)), gesture: rng.pick(GESTURES), ...('say' in properties && { say: new SeededRandom(`say ${request.seed}`).pick(LINES) }) }));
  }
}

const quiet: TableHooks = { onEvent() {}, onExchange() {}, onReveal() {}, onStatus() {} };

export function open(dir: string, engine: Engine = new FakeEngine(), hooks: Partial<TableHooks> = {}) {
  const store = new MatchStore(dir);
  const table = new Table(store, engine, { ...quiet, ...hooks });
  return { store, table };
}

export async function until(condition: () => boolean, what: string, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}
