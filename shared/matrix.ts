/** Solve M x = b for several b at once, with M symmetric and positive. */
export function solve(M: number[][], B: number[][]): number[][] {
  const n = M.length, L = M.map((row) => [...row]);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let sum = L[i][j];
    for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
    L[i][j] = i === j ? Math.sqrt(sum) : sum / L[j][j];
  }
  const X = B.map((row) => [...row]);
  for (let c = 0; c < (B[0]?.length ?? 0); c++) {
    for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) X[i][c] -= L[i][k] * X[k][c]; X[i][c] /= L[i][i]; }
    for (let i = n; i-- > 0;) { for (let k = i + 1; k < n; k++) X[i][c] -= L[k][i] * X[k][c]; X[i][c] /= L[i][i]; }
  }
  return X;
}
