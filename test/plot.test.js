import test from 'node:test';
import assert from 'node:assert/strict';
import { thin } from '../src/ui/plot.js';

test('a long trace is thinned to one column per screen pixel, not per CSS pixel', () => {
  const xs = Array.from({ length: 4000 }, (_, k) => (k / 3999) * 300); // CSS pixels
  const ys = xs.map((x) => x / 3);
  const columns = new Set(thin(xs, ys, 2).map(([x]) => x));
  assert.equal(columns.size, 601); // every half pixel from 0 to 300 on a 2x screen
  assert.equal(new Set(thin(xs, ys, 1).map(([x]) => x)).size, 301);
});

test('thinning keeps the extremes and the ends of each column', () => {
  const points = thin([0, 0.1, 0.2, 0.3, 5], [1, 9, -4, 2, 3], 1);
  assert.deepEqual(points, [[0, 1], [0, -4], [0, 9], [0, 2], [5, 3], [5, 3], [5, 3], [5, 3]]);
});
