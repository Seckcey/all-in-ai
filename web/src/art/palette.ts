import type { Character, PlayerId, PlayerInfo } from '../../../shared/protocol.ts';

/** One set of colours for the page and the room, so the carriage outside and inside belong together. */
export const PAINT = {
  magnolia: '#c3cbb2',
  magnoliaLight: '#d6dcc8',
  magnoliaDeep: '#a3ae93',
  bottle: '#1c3a33',
  bottleDeep: '#10251f',
  cream: '#f3ead6',
  ivory: '#fbf5e6',
  vermilion: '#d8432a',
  brass: '#c79a45',
  ink: '#1b211f',
  navy: '#1d2b50',
  oxblood: '#6d1f24',
  plum: '#4a2036',
  walnut: '#6a4128',
  ochre: '#cf8a22',
  petrol: '#17505a',
} as const;

/** Each player keeps one colour on plates, tickets and charts. */
const PLAYER_COLOURS: Record<Character, string> = {
  quail: '#1f4fa8',
  llama: '#c97b12',
  suitcase: '#4f7a3a',
  sharp: '#5a2733',
  fox: '#b9502e',
  badger: '#0b7f77',
  raven: '#6f4bb3',
  hare: '#b0386a',
};

/** When both players come from one company, the second wears charcoal so they can be told apart. */
export const TWIN = { plate: '#434951', cloth: '#4b525c', trim: '#22262c' } as const;

/** What the suitcase is made of when nobody has dressed it. */
export const SUITCASE = { cloth: '#5d6a58', trim: '#454b55' } as const;
/** The robots of the Ladder are suitcases, each in a colour of its own, and no model wears one of these. The baseline bot keeps the one it always had. */
export const ROBOT_COLOURS: Record<PlayerId, { plate: string; cloth: string; trim: string }> = {
  'robot/dice': { plate: '#a2362a', cloth: '#93382c', trim: '#3a3230' },
  'robot/yes-man': { plate: '#2f7f97', cloth: '#3b7c90', trim: '#2c3d4c' },
  'robot/bluffer': { plate: '#7b3f86', cloth: '#74467c', trim: '#33283f' },
  'robot/rock': { plate: '#5b626b', cloth: '#757b80', trim: '#33373c' },
  'robot/reader': { plate: '#263c66', cloth: '#34496f', trim: '#7a5a2c' },
  'robot/open': { plate: '#6f7d22', cloth: '#87953a', trim: '#43481f' },
  'robot/ahead': { plate: '#476c8f', cloth: '#5580a6', trim: '#2b3a4b' },
  'robot/secret': { plate: '#54304c', cloth: '#643b5a', trim: '#2c1b29' },
  'robot/three': { plate: '#865835', cloth: '#97683f', trim: '#3f2c1d' },
  'robot/talk': { plate: '#96222f', cloth: '#a52e3b', trim: '#c49a4a' },
  'robot/again': { plate: '#857a58', cloth: '#a0956f', trim: '#4c4533' },
  'robot/tempt': { plate: '#1f7a45', cloth: '#2c8a52', trim: '#1c3325' },
  'robot/summit': { plate: '#272d39', cloth: '#363d4b', trim: '#b98f3d' },
};

export const colourOf = (p: PlayerInfo): string => ROBOT_COLOURS[p.id]?.plate ?? PLAYER_COLOURS[p.character];
export const coloursOf = (a: PlayerInfo, b: PlayerInfo): [string, string] => [colourOf(a), colourOf(a) === colourOf(b) ? TWIN.plate : colourOf(b)];

export const CHIP_VALUES = [5000, 1000, 500, 100, 25, 5, 1] as const;
export const CHIP_COLOURS: Record<number, { body: string; spot: string; ink: string }> = {
  1: { body: '#e9dcbd', spot: '#23468c', ink: '#23468c' },
  5: { body: '#b3200e', spot: '#f6ecd6', ink: '#b5321e' },
  25: { body: '#0f5a66', spot: '#f0dfb8', ink: '#124c55' },
  100: { body: '#4b2146', spot: '#e0ac44', ink: '#4b2146' },
  500: { body: '#c5801a', spot: '#fbf0d2', ink: '#8c530c' },
  1000: { body: '#20272a', spot: '#d9674a', ink: '#20272a' },
  5000: { body: '#47702f', spot: '#f4e6b4', ink: '#365722' },
};
