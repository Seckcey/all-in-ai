type Range = readonly [fill: string, rim: string];
type Disc = readonly [x: number, y: number, r: number];

/** An evening on the mountain of the Ladder. */
export interface Sky {
  /** From high up down to the horizon. */
  air: readonly [string, string, string];
  /** How bright the stars are, next to the darkest evening. */
  stars: number;
  /** The moon, or the sun on its way up, in the wide picture and in the tall one. */
  light: { colour: string; glow: string; reach: number; wide: Disc; tall: Disc };
  /** The ranges from the farthest to the nearest, each with the light along its ridge. The tall picture has one more instead of the slope. */
  wide: readonly [Range, Range, Range];
  tall: readonly [Range, Range, Range, Range];
  slope: string;
  trees: Range;
  /** What only this evening has: curtains of light in the sky, or mist between the hills. */
  northern?: readonly [string, string];
  mist?: string;
}

/** Every card set has an evening of its own, so climbs with the same cards look alike. With more sets than evenings it starts over. */
const SKIES: readonly Sky[] = [
  { // Dusk
    air: ['#2d2450', '#6b3f6b', '#b0607a'], stars: 1,
    light: { colour: '#fbf0d4', glow: '#fff3d0', reach: 3.4, wide: [262, 84, 36], tall: [318, 28, 17] },
    wide: [['#6a4a78', '#a5789a'], ['#473d6b', '#7c6b98'], ['#27325a', '#55689a']],
    tall: [['#54426f', '#8a6a92'], ['#363861', '#6a6795'], ['#1f2e53', '#4c628f'], ['#122744', '#36587c']],
    slope: '#152a48', trees: ['#123244', '#3e6f8c'],
  },
  { // A clear winter night with northern lights
    air: ['#050f22', '#0b2f42', '#1f6a66'], stars: 1.25,
    light: { colour: '#e9f5ee', glow: '#bff5dd', reach: 3, wide: [610, 62, 15], tall: [326, 24, 9] },
    wide: [['#235a66', '#8fd3cb'], ['#194456', '#5fa5ab'], ['#123246', '#3f7f90']],
    tall: [['#1f515f', '#7cc4be'], ['#174152', '#5397a0'], ['#113143', '#3b7687'], ['#0c2436', '#2f6176']],
    slope: '#0d2438', trees: ['#0f3340', '#a9dcd6'],
    northern: ['#4ff0a0', '#46d3e8'],
  },
  { // Just before sunrise
    air: ['#27406e', '#a06f92', '#f6ab72'], stars: 0.35,
    light: { colour: '#ffe6a8', glow: '#ffd28a', reach: 4.6, wide: [420, 246, 46], tall: [16, 246, 32] },
    wide: [['#a06d85', '#f3b28e'], ['#6f587f', '#c493a0'], ['#3f4a78', '#8791b8']],
    tall: [['#94677f', '#efae90'], ['#675379', '#b78a9c'], ['#3d4672', '#7d88b0'], ['#223358', '#5a709c']],
    slope: '#1c3053', trees: ['#1c3a50', '#c98f7c'],
  },
  { // A full moon above the mist
    air: ['#0f1433', '#2c3b76', '#7f97cf'], stars: 0.7,
    light: { colour: '#f7f4e4', glow: '#dfe8ff', reach: 2.7, wide: [470, 128, 62], tall: [312, 25, 20] },
    wide: [['#3f5190', '#a9bbea'], ['#2c3b74', '#8093ce'], ['#1c2a58', '#5d72b0']],
    tall: [['#3a4b88', '#9fb2e4'], ['#29386e', '#788cc8'], ['#1b2954', '#566ba8'], ['#121e42', '#42578f']],
    slope: '#132144', trees: ['#15284c', '#8ba0d6'],
    mist: '#b9c8f0',
  },
];
export const skyOf = (set: number): Sky => SKIES[(set - 1) % SKIES.length];

/** The backs of the decks. The first set has the red one that also lies on the table. */
const DECKS = ['#b8341f', '#1f4a8f', '#2c6a4a', '#94600f', '#6a3470', '#17606c'];
export const deckOf = (set: number): string => DECKS[(set - 1) % DECKS.length];
