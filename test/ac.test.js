import test from 'node:test';
import assert from 'node:assert/strict';
import { solveAC, logSpace } from '../src/engine/ac.js';
import { close, R, C, L, V, D, U } from './helpers.js';

const source = (dc = 0, mag = 1, phase = 0) => V('V1', 'in', '0', dc, { ac: { mag, phase } });
const deg = (radians) => (radians * 180) / Math.PI;
const gain = (r, node, k) => Math.hypot(r.v[node].re[k], r.v[node].im[k]);
const phase = (r, node, k) => deg(Math.atan2(r.v[node].im[k], r.v[node].re[k]));

test('logSpace spans whole decades inclusively', () => {
  const f = logSpace(10, 1000, 10);
  assert.equal(f.length, 21);
  close(f[0], 10, 1e-9);
  close(f[20], 1000, 1e-6);
});

test('RC low-pass is 1/(1 + jwRC) at every frequency', () => {
  const r = solveAC([source(), R('R1', 'in', 'out', 1000), C('C1', 'out', '0', 1e-6)], { frequencies: logSpace(1, 1e5, 20) });
  r.f.forEach((f, k) => {
    const w = 2 * Math.PI * f * 1e-3;
    close(gain(r, 'out', k), 1 / Math.hypot(1, w), 1e-8, `gain at ${f}`);
    close(phase(r, 'out', k), -deg(Math.atan(w)), 1e-6, `phase at ${f}`);
  });
});

test('at the corner frequency the gain is -3.01 dB and the phase -45 degrees', () => {
  const r = solveAC([source(), R('R1', 'in', 'out', 1000), C('C1', 'out', '0', 1e-6)], { frequencies: [1 / (2 * Math.PI * 1e-3)] });
  close(20 * Math.log10(gain(r, 'out', 0)), -3.0103, 1e-4);
  close(phase(r, 'out', 0), -45, 1e-6);
});

test('series RLC peaks at resonance with a voltage gain of Q', () => {
  const f0 = 1 / (2 * Math.PI * Math.sqrt(0.01 * 1e-6));
  const r = solveAC([source(), R('R1', 'in', 'a', 10), L('L1', 'a', 'out', 0.01), C('C1', 'out', '0', 1e-6)], { frequencies: [f0] });
  close(gain(r, 'out', 0), Math.sqrt(0.01 / 1e-6) / 10, 1e-6);
  close(phase(r, 'out', 0), -90, 1e-5);
});

test('source magnitude and phase carry through', () => {
  const r = solveAC([source(0, 2, 30), R('R1', 'in', 'out', 100), R('R2', 'out', '0', 100)], { frequencies: [50] });
  close(gain(r, 'out', 0), 1, 1e-9);
  close(phase(r, 'out', 0), 30, 1e-7);
});

test('a diode is replaced by its small-signal resistance nVt/I', () => {
  const r = solveAC([source(5), R('R1', 'in', 'a', 1000), D('D1', 'a', '0')], { frequencies: [1000] });
  const vt = 1.380649e-23 * 300.15 / 1.602176634e-19;
  const rd = vt / r.op.i.D1;
  close(gain(r, 'a', 0), rd / (rd + 1000), 1e-7);
});

test('inverting amplifier bandwidth is set by the gain-bandwidth product', () => {
  // Closed-loop corner = GBW / noise gain = 1 MHz / 11.
  const corner = 1e6 / 11;
  const r = solveAC([source(), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000), U('U1', '0', 'n', 'out')],
    { frequencies: [10, corner] });
  close(gain(r, 'out', 0), 10, 2e-3);
  close(gain(r, 'out', 1), 10 / Math.SQRT2, 0.01);
});

test('unity-gain Sallen-Key low-pass has the Butterworth response', () => {
  // R = 10k twice, C1 = 2C2 gives Q = 1/sqrt(2).
  const c2 = 10e-9, f0 = 1 / (2 * Math.PI * 1e4 * Math.sqrt(2) * c2);
  const r = solveAC([source(), R('R1', 'in', 'a', 1e4), R('R2', 'a', 'b', 1e4), C('C1', 'a', 'out', 2 * c2),
    C('C2', 'b', '0', c2), U('U1', 'b', 'out', 'out', { gbw: 0 })], { frequencies: [f0 / 10, f0, f0 * 10] });
  close(gain(r, 'out', 0), 1 / Math.sqrt(1 + 1e-4), 1e-4);
  close(gain(r, 'out', 1), Math.SQRT1_2, 1e-4);
  close(gain(r, 'out', 2), 1 / Math.sqrt(1 + 1e4), 1e-5);
});

test('a saturated op-amp passes no small signal', () => {
  const r = solveAC([source(2), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000), U('U1', '0', 'n', 'out')], { frequencies: [100] });
  close(gain(r, 'out', 0), 0, 1e-12);
});

test('without any AC source the analysis says what to do', () => {
  assert.throws(() => solveAC([V('V1', 'in', '0', 1), R('R1', 'in', '0', 1)], { frequencies: [1] }), /AC/);
});
