/** Circuits that switch abruptly, and the other faults a review found in the time and DC solvers. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveTransient } from '../src/engine/tran.js';
import { solveDC } from '../src/engine/dc.js';
import { toSpice } from '../src/engine/spice.js';
import { compile } from '../src/engine/circuit.js';
import { operatingPoint } from '../src/engine/dc.js';
import { runAnalysis } from '../src/analysis/run.js';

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

// The next few guard parts of the solver that other tests would not miss.

test('a lossless LC tank keeps its amplitude and timing over thirty cycles', () => {
  const { t, v } = solveTransient([C('C1', 'a', '0', 1e-6, 1), L('L1', 'a', '0', 10e-3)], { tstop: 20e-3, start: 'zero' });
  const omega = 1 / Math.sqrt(10e-3 * 1e-6);
  const worst = largest(t.map((time, k) => Math.abs(v.a[k] - Math.cos(omega * time))));
  assert.ok(worst < 0.03, `${worst} V`);
});

test('current through a capacitor across a pulse source does not ring at or after the edges', () => {
  const clock = { type: 'pulse', v1: 0, v2: 5, delay: 1e-4, rise: 1e-5, fall: 1e-5, width: 3e-4, period: 1e-3 };
  const { t, i } = solveTransient([V('V1', 'a', '0', clock), C('C1', 'a', '0', 1e-6)], { tstop: 1e-3, start: 'zero' });
  const flat = t.map((time, k) => ((time > 1.2e-4 && time < 4e-4) || (time > 4.3e-4 && time < 9e-4) ? Math.abs(i.C1[k]) : 0));
  assert.ok(largest(flat) < 1e-6, `${largest(flat)} A while the source is level`);
  // During the 10 us rise the current is C dv/dt = 0.5 A, at every point.
  const rising = t.map((time, k) => (time > 1.001e-4 && time < 1.099e-4 ? Math.abs(i.C1[k] - 0.5) : 0));
  assert.ok(largest(rising) < 1e-3, `${largest(rising)} A off while the source is rising`);
});

test('each fallback for a hard operating point finds the same answer as plain Newton', () => {
  const circuit = compile([V('V1', 'a', '0', 5), R('R1', 'a', 'b', 1000), D('D1', 'b', '0'), R('R2', 'b', 'm', 1000),
    U('U1', '0', 'm', 'o'), R('R3', 'm', 'o', 10000), Q('Q1', 'a', 'b', 'e'), R('R4', 'e', '0', 2200)]);
  const reference = operatingPoint(circuit).x;
  for (const method of ['gmin stepping', 'source stepping', 'gain stepping']) {
    const solved = operatingPoint(circuit, {}, undefined, { only: method });
    assert.equal(solved.method, method);
    solved.x.forEach((value, k) => assert.ok(Math.abs(value - reference[k]) < 1e-5, `${method}: unknown ${k}`));
  }
});

test('the phase plot of a filter chain runs on past -180 degrees without a jump', () => {
  const part = (type, name, x, y, rot = 0, props = {}) => ({ type, name, x, y, rot, mirror: false, props });
  const parts = [part('V', 'V1', 0, 2, 1, { acMag: '1' }), part('GND', 'G1', 0, 4), part('P', 'out', 16, 0)];
  for (let k = 0; k < 4; k++) parts.push(part('R', `R${k + 1}`, 4 * k + 2, 0, 0, { value: '1k' }), part('C', `C${k + 1}`, 4 * k + 4, 2, 1, { value: '1u' }));
  const result = runAnalysis({ parts, wires: [{ x1: 0, y1: 4, x2: 16, y2: 4 }] }, { type: 'ac', start: 1, stop: 1e5, perDecade: 40 });
  const phase = result.series.find((s) => s.unit === '°' && /out/.test(s.name ?? s.label ?? '')).values;
  assert.ok(smallest(phase) < -300, `${smallest(phase)}`);
  assert.ok(phase.every((value, k) => !k || Math.abs(value - phase[k - 1]) < 90));
});

test('a transistor switching an inductor from a 100 V supply runs to the end', () => {
  // Large node voltages over tiny steps make rounding noise in the source
  // currents, which must not be mistaken for Newton failing to converge.
  const tstop = 0.00017801047789207122;
  const period = tstop / 20;
  const drive = { type: 'pulse', v1: 0, v2: 5, delay: 0, rise: period / 100, fall: period / 100, width: period * 0.4, period };
  const { t, v, i, strayed } = solveTransient([V('VCC', 'v', '0', 100), V('V1', 'in', '0', drive), R('RB', 'in', 'b', 1000),
    Q('Q1', 'c', 'b', '0'), L('L1', 'v', 'c', 0.0010339109085886497), D('D1', 'c', 'k'), C('C1', 'k', 'v', 1e-5), R('R1', 'k', 'v', 21.88426335606097)],
  { tstop, start: 'zero' });
  assert.ok(Math.abs(t.at(-1) - tstop) < 1e-12);
  // While the transistor conducts the current climbs at V / L.
  const onTime = drive.width + drive.rise;
  const peak = largest(t.map((time, k) => (time < period ? i.L1[k] : 0)));
  assert.ok(Math.abs(peak - (100 * onTime) / 0.0010339) < 0.02 * peak, `first peak ${peak} A`);
  // The diode never lets the collector rise far above the snubber capacitor.
  assert.ok(largest(v.c.map((value, k) => value - v.k[k])) < 1);
  // Nothing here has positive feedback, so no stray capacitance is called for.
  assert.equal(strayed, 0);
});

test('an astable with a large supply current gets through every flip', () => {
  // A high transconductance makes the jump so quick that the stray capacitance
  // has to be raised before any step the solver can take resolves it.
  const vcc = 18.658919050227688, rc = 563.7773104676927, rb = 32738.730792364233;
  const c1 = 0.000003894801266354817, c2 = 0.000003840145217606585;
  const { t, v, strayed } = solveTransient([V('VCC', 'v', '0', vcc), R('Rc1', 'v', 'c1', rc), R('Rc2', 'v', 'c2', rc),
    R('Rb1', 'v', 'b1', rb), R('Rb2', 'v', 'b2', rb), C('C1', 'c1', 'b2', c1), C('C2', 'c2', 'b1', c2, 0.5),
    Q('Q1', 'c1', 'b1', '0'), Q('Q2', 'c2', 'b2', '0')], { tstop: 1.0200868011915971, start: 'zero' });
  const rises = [];
  for (let k = 1; k < t.length; k++) if (v.c1[k - 1] < vcc / 2 && v.c1[k] >= vcc / 2) rises.push(t[k]);
  assert.ok(rises.length >= 4, `${rises.length} cycles`);
  const measured = (rises.at(-1) - rises[1]) / (rises.length - 2);
  // Each base swings from about -(Vcc - Vbe - Vce) back up to Vbe on its own RC.
  const expected = Math.log((2 * vcc - 0.85) / (vcc - 0.75)) * rb * (c1 + c2);
  assert.ok(Math.abs(measured - expected) < 0.02 * expected, `period ${measured}, expected ${expected}`);
  // It is in the circuit for the jumps only.
  assert.ok(strayed > 0 && strayed < t.length / 2, `${strayed} of ${t.length} steps`);
});

const pulseAt = (delay) => ({ type: 'pulse', v1: 0, v2: 10, delay, rise: 1e-5, fall: 1e-5, width: 1e-3, period: 1 });
/** Ideal relaxation oscillator: its period is 2 R C ln 3. */
const relaxation = (n, c) => [U(`U${n}`, `p${n}`, `m${n}`, `o${n}`, { gbw: 0 }), R(`R${n}`, `o${n}`, `m${n}`, 1e4),
  C(`C${n}`, `m${n}`, '0', c, 0.1), R(`Ra${n}`, `o${n}`, `p${n}`, 1e4), R(`Rb${n}`, `p${n}`, '0', 1e4)];
const periodOf = (t, values) => {
  const edges = [];
  for (let k = 1; k < values.length; k++) if (values[k - 1] < 0 && values[k] >= 0) edges.push(t[k]);
  return (edges.at(-1) - edges[1]) / (edges.length - 2);
};

test('a switching op-amp leaves a latched one elsewhere alone', () => {
  // UA is pushed low by one pulse and its hysteresis holds it there, while UB
  // keeps switching with a sine in a separate circuit.
  const { t, v } = solveTransient([V('VA', 'ina', '0', pulseAt(1e-3)), U('UA', 'pa', 'ina', 'oa', { gbw: 0 }),
    R('A1', 'oa', 'pa', 1e4), R('A2', 'pa', '0', 1e4), V('VB', 'inb', '0', sine(10, 100)), U('UB', 'pb', 'inb', 'ob', { gbw: 0 }),
    R('B1', 'ob', 'pb', 1e4), R('B2', 'pb', '0', 1e4)], { tstop: 30e-3, start: 'zero' });
  const after = v.oa.filter((_, k) => t[k] > 2.5e-3);
  assert.ok(largest(after) < -14, `the latched output reaches ${largest(after)} V`);
});

test('several unrelated ideal oscillators each keep their own period', () => {
  const capacitors = [100e-9, 137e-9, 174e-9, 211e-9, 248e-9];
  const started = Date.now();
  const { t, v } = solveTransient(capacitors.flatMap((c, k) => relaxation(k + 1, c)), { tstop: 20e-3, start: 'zero' });
  capacitors.forEach((c, k) => {
    const expected = 2 * 1e4 * c * Math.log(3);
    const measured = periodOf(t, v[`o${k + 1}`]);
    assert.ok(Math.abs(measured - expected) < 0.01 * expected, `oscillator ${k + 1}: ${measured} s, expected ${expected} s`);
  });
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

test('a step source starts from its first level however long the run is', () => {
  const step = { type: 'pulse', v1: 0, v2: 5, delay: 0, rise: 1e-9, fall: 1e-9, width: 100, period: 0 };
  const { v, i } = solveTransient([V('V1', 'a', '0', step), C('C1', 'a', '0', 1e-6), R('R1', 'a', '0', 1000)], { tstop: 10, start: 'zero' });
  assert.ok(Math.abs(v.a[0]) < 1e-4, `v(a) starts at ${v.a[0]} V`);
  assert.ok(Math.abs(v.a.at(-1) - 5) < 1e-9);
});

test('stray capacitance does not show in a circuit with picofarad capacitors', () => {
  const c = 22e-12, rb = 470e3;
  const { t, v } = solveTransient([V('VCC', 'vcc', '0', 5), R('Rc1', 'vcc', 'c1', 1e4), R('Rc2', 'vcc', 'c2', 1e4),
    R('Rb1', 'vcc', 'b1', rb), R('Rb2', 'vcc', 'b2', rb), C('C1', 'c1', 'b2', c), C('C2', 'c2', 'b1', c, 0.5),
    Q('Q1', 'c1', 'b1', '0'), Q('Q2', 'c2', 'b2', '0')], { tstop: 8 * 1.38 * rb * c, start: 'zero' });
  const period = periodOf(t, v.c1.map((value) => value - 2.5));
  // 14.778 us is what ngspice 42 gives for this circuit.
  assert.ok(Math.abs(period - 14.778e-6) < 0.005 * 14.778e-6, `period ${period}`);
});
