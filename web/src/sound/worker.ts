import { SOUNDS, type SoundName } from './synth.ts';

/** Works the sounds out away from the page, so the picture does not stop for them. The train comes first. */
export interface Made { name: SoundName; takes: Float32Array<ArrayBuffer>[] }

const names = Object.keys(SOUNDS) as SoundName[];
for (const name of names.sort((a, b) => Number(b === 'train') - Number(a === 'train'))) {
  const takes = SOUNDS[name].map((make) => make());
  postMessage({ name, takes } satisfies Made, { transfer: takes.map((t) => t.buffer) });
}
close();
