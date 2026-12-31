import { solve } from './matrix.ts';

/**
 * Players who are too close to call share a place. This works out what it would take to tell them apart: how likely it is that
 * one of them is clearly ahead of all the others after so many more climbs each.
 */

/** The most climbs worth talking about. Beyond that they are as good as equal for anybody who watches. */
export const MOST_CLIMBS = 20;
/** Half of the time is what "about so many climbs" means. */
const EVEN = 0.5;
const DRAWS = 1500;

/** Numbers that spread like luck does, and are the same every time, so that the answer never flickers. */
const draws = (() => {
  let seed = 20261231;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const normal = () => Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next());
  const found: number[][] = Array.from({ length: DRAWS }, () => []);
  // One player at a time, so that everybody gets the same numbers whoever was asked about before.
  return (players: number) => { while (found[0].length < players) for (const row of found) row.push(normal()); return found; };
})();

/** Worked out pair by pair, what players share can come out a little more than there is. Then they share a little less. */
function sound(M: number[][]): number[][] {
  for (let share = 1; ; share *= 0.95) {
    const less = M.map((row, i) => row.map((v, j) => (i === j ? v : v * share)));
    if (solve(less, less.map(() => [1])).every(([x]) => Number.isFinite(x))) return less;
  }
}

/** The root of a symmetric matrix that is not negative: L with L Lᵀ = M. */
function root(M: number[][]): number[][] {
  const L = M.map((row) => row.map(() => 0));
  M.forEach((row, i) => {
    for (let j = 0; j <= i; j++) {
      const rest = row[j] - L[i].slice(0, j).reduce((sum, x, k) => sum + x * L[j][k], 0);
      L[i][j] = i === j ? Math.sqrt(Math.max(0, rest)) : L[j][j] > 1e-9 ? rest / L[j][j] : 0;
    }
  });
  return L;
}

/**
 * How likely it is, after 1, 2, 3 … more climbs each, that one of them is clearly ahead of all the others.
 * `ratings` and `cov` say what is known today, and `climb` how much one more climb each would be off, all in the same order.
 */
export function chancesToSettle(ratings: readonly number[], cov: number[][], climb: number[][], sure: number, most = MOST_CLIMBS): number[] {
  const n = ratings.length, one = ratings.map((_, i) => ratings.map((_, j) => (i === j ? 1 : 0)));
  const now = sound(cov), known = solve(now, one), adds = solve(sound(climb), one), spread = draws(n);
  return Array.from({ length: most }, (_, k) => {
    // What will be known then, and how far the ratings may move until then.
    const then = solve(known.map((row, i) => row.map((v, j) => v + (k + 1) * adds[i][j])), one);
    const L = root(now.map((row, i) => row.map((v, j) => v - then[i][j])));
    const reach = then.map((row, i) => row.map((_, j) => sure * Math.sqrt(Math.max(0, then[i][i] + then[j][j] - 2 * then[i][j]))));
    let settled = 0;
    for (const z of spread) {
      const r = ratings.map((x, i) => { let sum = x; for (let j = 0; j <= i; j++) sum += L[i][j] * z[j]; return sum; });
      let top = 0;
      for (let i = 1; i < n; i++) if (r[i] > r[top]) top = i;
      if (r.every((x, i) => i === top || r[top] - x > reach[top][i])) settled++;
    }
    return settled / DRAWS;
  });
}

/** About how many more climbs each it takes: the first number that settles it half of the time. Nothing if that is too many to be worth it. */
export const climbsToSettle = (chances: readonly number[]): number | null => { const at = chances.findIndex((c) => c >= EVEN); return at < 0 ? null : at + 1; };
