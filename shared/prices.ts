import { hostedModel, type HostedProvider } from './players.ts';
import type { PlayerId } from './protocol.ts';

/** What a company charges for a model, in US dollars for a million tokens. */
export interface Price { read: number; write: number }

/** The day these prices were read off the companies' own pages. They change now and then, so whoever plans an evening can correct them. */
export const PRICES_FROM = '2026-12-30';
export const PRICE_PAGES: Record<HostedProvider, string> = {
  anthropic: 'https://platform.claude.com/docs/en/about-claude/pricing',
  openai: 'https://developers.openai.com/api/docs/pricing',
  xai: 'https://docs.grok.com/docs/models',
  google: 'https://aistudio.google.com/docs/pricing',
};

const PRICES: Record<HostedProvider, Record<string, [read: number, write: number]>> = {
  anthropic: {
    'claude-fable-5-2': [8, 40], 'claude-fable-5-1': [10, 50], 'claude-fable-5': [10, 50],
    'claude-mythos-5-2': [8, 40], 'claude-mythos-5-1': [10, 50], 'claude-mythos-5': [10, 50],
    'claude-opus-5-6': [4, 20], 'claude-opus-5-5': [4, 20], 'claude-opus-5': [5, 25], 'claude-opus-4-8': [5, 25], 'claude-opus-4-7': [5, 25], 'claude-opus-4-6': [5, 25],
    'claude-opus-4-5': [5, 25], 'claude-opus-4-1': [15, 75], 'claude-opus-4': [15, 75],
    'claude-sonnet-5-6': [2, 10], 'claude-sonnet-5-5': [2, 10], 'claude-sonnet-5': [2, 10], 'claude-sonnet-4-6': [3, 15], 'claude-sonnet-4-5': [3, 15], 'claude-sonnet-4': [3, 15],
    'claude-haiku-5-5': [0.1, 0.5], 'claude-haiku-4-5': [1, 5],
  },
  openai: {
    'gpt-6.3-astra': [8, 40], 'gpt-6.2-astra': [8, 40], 'gpt-6-astra': [10, 50], 'gpt-6.2-sol': [2, 10], 'gpt-6.1-sol': [2, 10], 'gpt-6-sol': [2, 10], 'gpt-6.1-terra': [1, 5], 'gpt-6-luna': [0.1, 0.5],
    'gpt-5.6-sol': [5, 30], 'gpt-5.6-terra': [2, 12], 'gpt-5.6-luna': [0.2, 1.2], 'gpt-5.5': [5, 30], 'gpt-5.5-pro': [30, 180], 'gpt-5.4': [2.5, 15], 'gpt-5.4-pro': [30, 180],
    'gpt-5.4-mini': [0.75, 4.5], 'gpt-5.4-nano': [0.2, 1.25], 'gpt-5.3-codex': [1.75, 14], 'gpt-5.2': [1.75, 14], 'gpt-5.2-pro': [21, 168], 'gpt-5.1': [1.25, 10],
    'gpt-4.1': [2, 8], 'gpt-4.1-mini': [0.4, 1.6], 'gpt-4o': [2.5, 10], 'gpt-4o-mini': [0.15, 0.6],
  },
  xai: {
    'grok-4.7': [2, 6], 'grok-4.6': [2, 6], 'grok-4.5': [2, 6], 'grok-4.3': [1.25, 2.5], 'grok-4.20-0309-reasoning': [1.25, 2.5], 'grok-4.20-0309-non-reasoning': [1.25, 2.5],
  },
  google: {
    // The two Flash models double their price on January 1, 2027. The new one is in here already.
    'gemini-4-carbon': [4, 20], 'gemini-4-neon': [3, 15], 'gemini-helium': [1.5, 7.5], 'gemini-4-helium': [1.5, 7.5], 'gemini-4-hydrogen': [1.5, 7.5], 'gemini-3.8-flash': [1.5, 7.5], 'gemini-3.6-flash': [1.5, 7.5],
    'gemini-3.5-flash-lite': [0.3, 2.5], 'gemini-3.1-pro-preview': [2, 12], 'gemini-3.1-flash-lite': [0.25, 1.5], 'gemini-3-flash-preview': [0.5, 3], 'gemini-2.5-flash-lite': [0.1, 0.4],
  },
};

/** What a model costs, or null when nobody has written its price down here. A version with a date in its name costs what the model costs. */
export function priceOf(id: PlayerId): Price | null {
  const hosted = hostedModel(id);
  if (!hosted) return null;
  const list = new Map(Object.entries(PRICES[hosted.provider])), found = list.get(hosted.model) ?? list.get(hosted.model.replace(/-(\d{8}|\d{4}-\d{2}-\d{2}|latest)$/, ''));
  return found ? { read: found[0], write: found[1] } : null;
}
