import { createHash, createHmac, randomBytes } from 'node:crypto';

/**
 * A deterministic stream of random numbers: SHA-256 over (seed, counter).
 * Slower than a PRNG and completely unremarkable, which is the point: the same seed deals the
 * same cards on any machine, and no seed tells you anything about another.
 */
export class SeededRandom {
  private readonly seed: string;
  private counter = 0;
  private block = Buffer.alloc(0);
  private offset = 0;

  constructor(seed: string) {
    this.seed = seed;
  }

  uint32(): number {
    if (this.offset + 4 > this.block.length) {
      this.block = createHash('sha256').update(`${this.seed}:${this.counter++}`).digest();
      this.offset = 0;
    }
    const value = this.block.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  /** Uniform integer in [0, bound), without modulo bias. */
  below(bound: number): number {
    const limit = Math.floor(0x1_0000_0000 / bound) * bound;
    let value = this.uint32();
    while (value >= limit) value = this.uint32();
    return value % bound;
  }

  /** Uniform float in [0, 1). */
  float(): number {
    return this.uint32() / 0x1_0000_0000;
  }

  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.below(i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)];
  }
}

export const newSeed = (): string => randomBytes(16).toString('hex');

/** Derive an independent seed. Publishing a derived seed reveals nothing about its siblings. */
export const deriveSeed = (seed: string, label: string): string =>
  createHmac('sha256', seed).update(label).digest('hex');

export const commitTo = (seed: string): string => createHash('sha256').update(seed).digest('hex');
