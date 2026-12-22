/**
 * Solves A x = z by Gaussian elimination with partial pivoting.
 * A is a flat row-major Float64Array of size n*n. A and z are overwritten.
 * Returns x, or null when the matrix is singular.
 */
export function solveReal(A, z, n) {
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.abs(A[col * n + col]);
    for (let row = col + 1; row < n; row++) {
      const size = Math.abs(A[row * n + col]);
      if (size > best) { best = size; pivot = row; }
    }
    if (!(best > 1e-30)) return null;
    if (pivot !== col) {
      for (let k = col; k < n; k++) {
        const t = A[col * n + k]; A[col * n + k] = A[pivot * n + k]; A[pivot * n + k] = t;
      }
      const t = z[col]; z[col] = z[pivot]; z[pivot] = t;
    }
    const inv = 1 / A[col * n + col];
    for (let row = col + 1; row < n; row++) {
      const factor = A[row * n + col] * inv;
      if (factor === 0) continue;
      for (let k = col; k < n; k++) A[row * n + k] -= factor * A[col * n + k];
      z[row] -= factor * z[col];
    }
  }
  const x = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) {
    let sum = z[row];
    for (let k = row + 1; k < n; k++) sum -= A[row * n + k] * x[k];
    x[row] = sum / A[row * n + row];
    if (!Number.isFinite(x[row])) return null;
  }
  return x;
}

/** The same elimination for complex numbers held as separate real and imaginary arrays. */
export function solveComplex(Ar, Ai, zr, zi, n) {
  const swap = (arr, a, b) => { const t = arr[a]; arr[a] = arr[b]; arr[b] = t; };
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.hypot(Ar[col * n + col], Ai[col * n + col]);
    for (let row = col + 1; row < n; row++) {
      const size = Math.hypot(Ar[row * n + col], Ai[row * n + col]);
      if (size > best) { best = size; pivot = row; }
    }
    if (!(best > 1e-30)) return null;
    if (pivot !== col) {
      for (let k = col; k < n; k++) { swap(Ar, col * n + k, pivot * n + k); swap(Ai, col * n + k, pivot * n + k); }
      swap(zr, col, pivot); swap(zi, col, pivot);
    }
    const pr = Ar[col * n + col], pi = Ai[col * n + col];
    const d = pr * pr + pi * pi;
    for (let row = col + 1; row < n; row++) {
      const ar = Ar[row * n + col], ai = Ai[row * n + col];
      if (ar === 0 && ai === 0) continue;
      const fr = (ar * pr + ai * pi) / d, fi = (ai * pr - ar * pi) / d;
      for (let k = col; k < n; k++) {
        const br = Ar[col * n + k], bi = Ai[col * n + k];
        Ar[row * n + k] -= fr * br - fi * bi;
        Ai[row * n + k] -= fr * bi + fi * br;
      }
      const br = zr[col], bi = zi[col];
      zr[row] -= fr * br - fi * bi;
      zi[row] -= fr * bi + fi * br;
    }
  }
  const xr = new Float64Array(n), xi = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) {
    let sr = zr[row], si = zi[row];
    for (let k = row + 1; k < n; k++) {
      sr -= Ar[row * n + k] * xr[k] - Ai[row * n + k] * xi[k];
      si -= Ar[row * n + k] * xi[k] + Ai[row * n + k] * xr[k];
    }
    const pr = Ar[row * n + row], pi = Ai[row * n + row];
    const d = pr * pr + pi * pi;
    xr[row] = (sr * pr + si * pi) / d;
    xi[row] = (si * pr - sr * pi) / d;
    if (!Number.isFinite(xr[row]) || !Number.isFinite(xi[row])) return null;
  }
  return { re: xr, im: xi };
}
