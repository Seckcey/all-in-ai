/** The same row of chances on every visit, so a landscape made from them never changes. */
export function chanceFrom(seed: number): () => number {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** The outline of a range of hills across a picture of width `W`, from one height on the left to another on the right. */
export function ridge(chance: () => number, W: number, left: number, right: number, rough: number, step: number): string {
  const n = Math.ceil(W / step), p = Array.from({ length: n + 1 }, (_, i) => [i * step, left + ((right - left) * i) / n + Math.sin(i * 1.7) * rough + (chance() - 0.5) * rough] as const);
  return `M${p[0]}${p.slice(1).map((q, i) => ` Q${p[i]} ${[(p[i][0] + q[0]) / 2, (p[i][1] + q[1]) / 2]}`).join('')} L${p.at(-1)}`;
}
