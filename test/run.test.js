import test from 'node:test';
import assert from 'node:assert/strict';
import { runAnalysis, suggestStopTime, halfPowerPoints, describeSystem } from '../src/analysis/run.js';
import { EXAMPLES } from '../src/schematic/examples.js';
import { extractNetlist } from '../src/schematic/netlist.js';
import { close } from './helpers.js';

const example = (id) => {
  const found = EXAMPLES.find((e) => e.id === id);
  assert.ok(found, `no example ${id}`);
  return structuredClone(found);
};
const run = (id, override) => {
  const e = example(id);
  return runAnalysis(e.schematic, override ?? e.analysis);
};
const series = (result, name) => result.series.find((s) => s.name === name).values;

for (const e of EXAMPLES) {
  test(`example "${e.id}" has no loose pins and runs its own analysis`, () => {
    assert.deepEqual(extractNetlist(e.schematic).warnings, []);
    const result = runAnalysis(structuredClone(e.schematic), e.analysis);
    assert.ok(result.series.length > 0);
    for (const s of result.series) assert.ok(s.values.every(Number.isFinite), s.name);
  });
}

test('divider example reads 7.5 V', () => close(series(run('divider'), 'v(out)')[0], 7.5, 1e-6));

test('bridge example: the balance current follows Thevenin', () => {
  const r = run('wheatstone');
  const va = series(r, 'v(a)')[0], vb = series(r, 'v(b)')[0];
  const i5 = (20 / 3 - 40 / 7) / (2000 / 3 + 12000 / 7 + 5000);
  close(va - vb, i5 * 5000, 1e-6);
});

test('RC low-pass example has its -3 dB point at 1/(2 pi RC)', () => {
  const r = run('rc-lowpass');
  const magnitude = r.series.find((s) => s.name === 'v(out)' && s.unit === 'dB').values;
  const points = halfPowerPoints(r.x, magnitude);
  assert.equal(points.length, 1);
  close(points[0], 1 / (2 * Math.PI * 1e-3), 0.5);
});

test('inverting amplifier example has a gain of -10', () => {
  const r = run('inverting');
  close(Math.max(...series(r, 'v(out)')), 10 * Math.max(...series(r, 'v(in)')), 0.02);
});

test('rectifier example stays near the peak', () => {
  const r = run('rectifier');
  const out = series(r, 'v(out)').slice(-100);
  assert.ok(Math.min(...out) > 7.5 && Math.max(...out) < 9.6);
});

test('oscillator example oscillates between the rails', () => {
  const r = run('oscillator');
  const out = series(r, 'v(out)');
  assert.ok(Math.max(...out) > 11.9 && Math.min(...out) < -11.9);
});

test('a DC sweep traces the diode curve', () => {
  const e = example('clipper');
  const r = runAnalysis(e.schematic, { type: 'sweep', source: 'V1', from: -5, to: 5, points: 101 });
  const out = series(r, 'v(out)');
  assert.equal(r.x.length, 101);
  close(out[50], 0, 1e-9);
  assert.ok(out[100] > 0.6 && out[100] < 0.8, 'clamped by one diode');
  close(out[0], -out[100], 1e-6, 'symmetric');
});

test('without an AC source the frequency analysis drives the first voltage source and says so', () => {
  const e = example('clipper');
  const r = runAnalysis(e.schematic, { type: 'ac', start: 10, stop: 1000, perDecade: 5 });
  assert.match(r.notes.join(' '), /V1/);
});

test('a suggested stop time shows a few periods, or several time constants', () => {
  close(suggestStopTime(example('clipper').schematic), 5e-3, 1e-9);
  const step = suggestStopTime(example('rc-step').schematic);
  assert.ok(step >= 5e-3 && step <= 20e-3, `${step}`);
});

test('the matrix view multiplies out to the right-hand side', () => {
  const s = describeSystem(extractNetlist(example('clipper').schematic).elements);
  assert.equal(s.A.length, s.unknowns.length);
  s.A.forEach((row, i) => {
    const sum = row.reduce((total, a, j) => total + a * s.x[j], 0);
    close(sum, s.z[i], 1e-6, s.rows[i]);
  });
  assert.ok(s.unknowns.includes('v(out)') && s.unknowns.includes('i(V1)'));
});
