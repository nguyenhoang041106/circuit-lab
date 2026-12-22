/** Circuits that switch abruptly, and the other faults a review found in the time and DC solvers. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveTransient } from '../src/engine/tran.js';
import { solveDC } from '../src/engine/dc.js';
import { toSpice } from '../src/engine/spice.js';

const R = (name, a, b, value) => ({ type: 'R', name, nodes: [a, b], value });
const C = (name, a, b, value, ic) => ({ type: 'C', name, nodes: [a, b], value, ic });
const L = (name, a, b, value) => ({ type: 'L', name, nodes: [a, b], value });
const V = (name, a, b, wave) => ({ type: 'V', name, nodes: [a, b], wave: typeof wave === 'number' ? { type: 'dc', value: wave } : wave });
const I = (name, a, b, value) => ({ type: 'I', name, nodes: [a, b], wave: { type: 'dc', value } });
const D = (name, a, b, extra = {}) => ({ type: 'D', name, nodes: [a, b], ...extra });
const Q = (name, c, b, e) => ({ type: 'Q', name, nodes: [c, b, e] });
const U = (name, p, m, o, extra = {}) => ({ type: 'OPAMP', name, nodes: [p, m, o], ...extra });
const sine = (amplitude, freq) => ({ type: 'sine', amplitude, freq });

const largest = (values) => values.reduce((a, v) => Math.max(a, v), -Infinity);
const smallest = (values) => values.reduce((a, v) => Math.min(a, v), Infinity);

test('a diode cutting off an inductor leaves no spikes behind', () => {
  const { v, i, t } = solveTransient([V('V1', 'in', '0', sine(12, 50)), D('D1', 'in', 'x'), L('L1', 'x', 'o', 10e-3),
    C('C1', 'o', '0', 1000e-6), R('R1', 'o', '0', 100)], { tstop: 0.06, start: 'zero' });
  assert.ok(largest(v.x) < 17.5, `v(x) reaches ${largest(v.x)} V`);
  // While the diode is off no current flows in L1, so both its ends are at one voltage.
  const off = t.map((_, k) => k).filter((k) => t[k] > 0.045 && Math.abs(i.L1[k]) < 1e-6);
  assert.ok(off.length > 10);
  const stray = largest(off.slice(3).map((k) => Math.abs(v.x[k] - v.o[k])));
  assert.ok(stray < 0.5, `v(x) strays ${stray} V from v(o) while the diode is off`);
});

test('the switch node of a buck stage stays between ground and the supply', () => {
  const clock = { type: 'pulse', v1: 0, v2: 12, delay: 0, rise: 1e-7, fall: 1e-7, width: 5e-6, period: 10e-6 };
  const { v } = solveTransient([V('V1', 'in', '0', clock), D('D0', 'in', 'sw'), D('D1', '0', 'sw'), L('L1', 'sw', 'o', 100e-6),
    C('C1', 'o', '0', 100e-6), R('R1', 'o', '0', 100)], { tstop: 1e-3, start: 'zero' });
  assert.ok(largest(v.sw) < 12.6, `v(sw) reaches ${largest(v.sw)} V`);
  assert.ok(smallest(v.sw) > -1.5, `v(sw) falls to ${smallest(v.sw)} V`);
});

const astable = () => [V('VCC', 'vcc', '0', 5), R('Rc1', 'vcc', 'c1', 1000), R('Rc2', 'vcc', 'c2', 1000),
  R('Rb1', 'vcc', 'b1', 47000), R('Rb2', 'vcc', 'b2', 47000), C('C1', 'c1', 'b2', 100e-9), C('C2', 'c2', 'b1', 100e-9, 0.5),
  Q('Q1', 'c1', 'b1', '0'), Q('Q2', 'c2', 'b2', '0')];

/** Times at which a signal climbs through a level. */
function risings(t, values, level) {
  const times = [];
  for (let k = 1; k < values.length; k++) {
    if (values[k - 1] < level && values[k] >= level) times.push(t[k - 1] + ((t[k] - t[k - 1]) * (level - values[k - 1])) / (values[k] - values[k - 1]));
  }
  return times;
}

test('a two-transistor astable multivibrator keeps oscillating', () => {
  const { t, v } = solveTransient(astable(), { tstop: 40e-3, start: 'zero' });
  const edges = risings(t, v.c1, 2.5);
  assert.ok(edges.length >= 5, `${edges.length} cycles seen`);
  // Each half period is close to RB C ln 2 = 3.26 ms; together about 6.3 to 6.7 ms.
  const period = (edges.at(-1) - edges[1]) / (edges.length - 2);
  assert.ok(period > 5.8e-3 && period < 7.0e-3, `period ${period}`);
});

test('a transistor Schmitt trigger switches both ways', () => {
  const { v } = solveTransient([V('VCC', 'v', '0', 12), V('V1', 'in', '0', { type: 'sine', offset: 3, amplitude: 3, freq: 100 }),
    R('Rin', 'in', 'b1', 1000), R('Rc1', 'v', 'c1', 4700), R('Rc2', 'v', 'c2', 2200), R('Re', 'e', '0', 470),
    Q('Q1', 'c1', 'b1', 'e'), Q('Q2', 'c2', 'b2', 'e'), R('R1', 'c1', 'b2', 10000), R('R2', 'b2', '0', 22000)], { tstop: 30e-3, start: 'zero' });
  assert.ok(largest(v.c2) - smallest(v.c2) > 5);
});

test('an ideal op-amp Schmitt trigger snaps over at its threshold', () => {
  const { t, v } = solveTransient([V('V1', 'in', '0', sine(10, 100)), U('U1', 'p', 'in', 'o', { gbw: 0 }),
    R('R1', 'o', 'p', 10000), R('R2', 'p', '0', 10000)], { tstop: 30e-3, start: 'zero' });
  assert.ok(largest(v.o) > 14.9 && smallest(v.o) < -14.9);
  // The output is high at first and drops when the input passes +7.5 V.
  const settled = t.findIndex((time) => time > 1e-4);
  assert.ok(v.o[settled] > 14.9);
  const flip = t[v.o.findIndex((value, k) => k > settled && value < 0)];
  const expected = Math.asin(0.75) / (2 * Math.PI * 100);
  assert.ok(Math.abs(flip - expected) < 5e-5, `switched at ${flip}, expected ${expected}`);
});

test('a node with no path to ground is warned about in a power-on run too', () => {
  const run = solveTransient([I('I1', '0', 'x', 1e-3), R('R1', 'x', 'y', 1000), V('V1', 'a', '0', 5), R('R2', 'a', '0', 1000)], { tstop: 1e-3, start: 'zero' });
  assert.ok(run.warnings.some((w) => /No DC path to ground/.test(w)), JSON.stringify(run.warnings));
});

test('a capacitor straight across a supply does not show an impulse of current', () => {
  const { i } = solveTransient([V('V1', 'a', '0', 5), C('C1', 'a', '0', 100e-6), R('R1', 'a', '0', 1000)], { tstop: 10e-3, start: 'zero' });
  assert.ok(largest(i.C1.map(Math.abs)) < 1e-6, `i(C1) reaches ${largest(i.C1.map(Math.abs))}`);
  assert.ok(Math.abs(i.V1[0] + 5e-3) < 1e-6, `i(V1) starts at ${i.V1[0]}`);
});

test('the current at the first instant is the finite one', () => {
  const rc = solveTransient([V('V1', 'a', '0', 5), R('R1', 'a', 'b', 1000), C('C1', 'b', '0', 1e-6)], { tstop: 5e-3, start: 'zero' });
  assert.ok(Math.abs(rc.i.C1[0] - 5e-3) < 1e-6, `${rc.i.C1[0]}`);
  const driven = solveTransient([V('V1', 'a', '0', sine(1, 1000)), C('C1', 'a', '0', 1e-6)], { tstop: 2e-3, start: 'zero' });
  assert.ok(Math.abs(driven.i.C1[0] - 2 * Math.PI * 1000 * 1e-6) < 1e-4, `${driven.i.C1[0]}`);
});

test('capacitor current while charging follows C dv/dt', () => {
  const { t, i } = solveTransient([V('V1', 'a', '0', 5), R('R1', 'a', 'b', 1000), C('C1', 'b', '0', 1e-6)], { tstop: 5e-3, start: 'zero' });
  for (const time of [0.5e-3, 1e-3, 3e-3]) {
    const k = t.findIndex((x) => x >= time);
    assert.ok(Math.abs(i.C1[k] - 5e-3 * Math.exp(-t[k] / 1e-3)) < 2e-5, `at ${time}`);
  }
});

test('a diode with a very small saturation current still conducts where it should', () => {
  const { v, i } = solveDC([V('V1', 'a', '0', 5), R('R1', 'a', 'b', 100), D('D1', 'b', '0', { is: 1e-45 })]);
  assert.ok(v.b > 2.4 && v.b < 2.8, `v(b) = ${v.b}`);
  assert.ok(Math.abs(i.D1 - (5 - v.b) / 100) < 1e-9);
});

test('a node called gnd is not mistaken for ground by the netlist', () => {
  const s = toSpice([V('V1', 'a', '0', 10), R('R1', 'a', 'gnd', 1000), R('R2', 'gnd', '0', 1000)]);
  assert.ok(!['0', 'gnd'].includes(s.node('gnd').toLowerCase()), s.node('gnd'));
});
