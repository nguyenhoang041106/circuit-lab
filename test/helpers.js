import assert from 'node:assert/strict';

export function close(actual, expected, tol, message = '') {
  assert.ok(Number.isFinite(actual), `${message} not finite: ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tol,
    `${message} expected ${expected} ± ${tol}, got ${actual} (off by ${Math.abs(actual - expected)})`);
}

export const R = (name, a, b, value) => ({ type: 'R', name, nodes: [a, b], value });
export const C = (name, a, b, value, ic) => ({ type: 'C', name, nodes: [a, b], value, ic });
export const L = (name, a, b, value, ic) => ({ type: 'L', name, nodes: [a, b], value, ic });
export const V = (name, a, b, dc, extra = {}) => ({ type: 'V', name, nodes: [a, b], wave: { type: 'dc', value: dc }, ...extra });
export const I = (name, a, b, dc, extra = {}) => ({ type: 'I', name, nodes: [a, b], wave: { type: 'dc', value: dc }, ...extra });
export const D = (name, a, b, extra = {}) => ({ type: 'D', name, nodes: [a, b], ...extra });
export const U = (name, plus, minus, out, extra = {}) => ({ type: 'OPAMP', name, nodes: [plus, minus, out], ...extra });
