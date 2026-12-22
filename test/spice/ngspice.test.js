import test from 'node:test';
import assert from 'node:assert/strict';
import { solveDC } from '../../src/engine/dc.js';
import { solveAC, logSpace } from '../../src/engine/ac.js';
import { solveTransient } from '../../src/engine/tran.js';
import { ngspice, hasNgspice } from './ngspice.js';
import { randomCircuit } from './random.js';
import { R, C, L, V, D, U } from '../helpers.js';

const Q = (name, c, b, e) => ({ type: 'Q', name, nodes: [c, b, e] });
const skip = !hasNgspice() && 'ngspice is not installed';
const count = (name, fallback) => Number(process.env[name] ?? fallback);

/** Every node voltage from both simulators; returns the worst difference. */
function compareDC(elements) {
  const mine = solveDC(elements);
  const ref = ngspice(elements, 'op');
  let worst = 0;
  for (const [node, value] of Object.entries(mine.v)) {
    if (node === '0') continue;
    const other = ref[`v(${ref.deck.node(node)})`][0];
    const difference = Math.abs(value - other) / (1 + Math.abs(other));
    worst = Math.max(worst, difference);
  }
  return worst;
}

function compareAC(elements, start, stop) {
  const frequencies = logSpace(start, stop, 10);
  const mine = solveAC(elements, { frequencies });
  const ref = ngspice(elements, `ac dec 10 ${start} ${stop}`);
  assert.ok(ref.frequency.length >= frequencies.length - 1, 'ngspice returned too few frequencies');
  const scale = 1 + Math.max(...Object.values(mine.v).flatMap((s) => s.re.map((re, k) => Math.hypot(re, s.im[k]))));
  let worst = 0;
  for (const [node, series] of Object.entries(mine.v)) {
    if (node === '0') continue;
    const other = ref[`v(${ref.deck.node(node)})`];
    other.forEach(([re, im], k) => {
      worst = Math.max(worst, Math.hypot(series.re[k] - re, series.im[k] - im) / scale);
    });
  }
  return worst;
}

const interpolate = (t, values, time) => {
  let lo = 0, hi = t.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (t[mid] <= time) lo = mid; else hi = mid; }
  const span = t[hi] - t[lo];
  return span > 0 ? values[lo] + ((values[hi] - values[lo]) * (time - t[lo])) / span : values[hi];
};

/** Worst difference over time, relative to the largest swing in the circuit. */
function compareTran(elements, tstop, { zero = false, nodes, fineness = 5000, options } = {}) {
  const step = tstop / fineness;
  const mine = solveTransient(elements, { tstop, start: zero ? 'zero' : 'op', maxStep: tstop / 2000 });
  const ref = ngspice(elements, `tran ${step} ${tstop} 0 ${step}${zero ? ' uic' : ''}`, options);
  const names = nodes ?? Object.keys(mine.v).filter((n) => n !== '0');
  let scale = 1e-3;
  for (const node of names) for (const value of mine.v[node]) scale = Math.max(scale, Math.abs(value));
  assert.ok(ref.time.length > 500, `ngspice returned only ${ref.time.length} points`);
  let worst = 0;
  for (const node of names) {
    const other = ref[`v(${ref.deck.node(node)})`];
    ref.time.forEach((time, k) => {
      if (zero && time < tstop * 1e-3) return; // the two start-up conventions differ for one instant
      worst = Math.max(worst, Math.abs(interpolate(mine.t, mine.v[node], time) - other[k]) / scale);
    });
  }
  return worst;
}

const sine = (amplitude, freq, offset = 0) => ({ type: 'sine', amplitude, freq, offset });
const drive = (wave, extra = {}) => ({ type: 'V', name: 'V1', nodes: ['in', '0'], wave, ...extra });
const acIn = (dc = 0) => V('V1', 'in', '0', dc, { ac: { mag: 1, phase: 0 } });
const within = (value, limit) => assert.ok(value < limit, `difference ${value} is over ${limit}`);
/** The same check, with the measured figure shown in the test output. */
const report = (t, value, limit) => {
  t.diagnostic(`worst difference ${value.toExponential(2)} (limit ${limit})`);
  within(value, limit);
};

test('DC: bridge rectifier', { skip }, (t) => {
  report(t, compareDC([V('V1', 'p', 'q', 10), D('D1', 'p', 'out'), D('D2', 'q', 'out'), D('D3', '0', 'p'), D('D4', '0', 'q'), R('RL', 'out', '0', 1000)]), 1e-5);
});

test('DC: inverting amplifier with the pole model', { skip }, (t) => {
  report(t, compareDC([V('V1', 'in', '0', 0.5), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000), U('U1', '0', 'n', 'out')]), 1e-5);
});

test('DC: saturated amplifier', { skip }, (t) => {
  report(t, compareDC([V('V1', 'in', '0', 3), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000), U('U1', '0', 'n', 'out', { gbw: 0 })]), 1e-5);
});

test('AC: series RLC', { skip }, (t) => {
  report(t, compareAC([acIn(), R('R1', 'in', 'a', 50), L('L1', 'a', 'out', 0.01), C('C1', 'out', '0', 1e-6)], 100, 1e5), 1e-5);
});

test('AC: Sallen-Key with a finite gain-bandwidth op-amp', { skip }, (t) => {
  report(t, compareAC([acIn(), R('R1', 'in', 'a', 1e4), R('R2', 'a', 'b', 1e4), C('C1', 'a', 'out', 2e-9), C('C2', 'b', '0', 1e-9), U('U1', 'b', 'out', 'out')], 10, 1e7), 1e-5);
});

test('AC: diode biased by a DC source', { skip }, (t) => {
  report(t, compareAC([acIn(3), R('R1', 'in', 'a', 1000), D('D1', 'a', '0'), C('C1', 'a', '0', 1e-7)], 100, 1e7), 1e-5);
});

test('transient: RLC step from rest', { skip }, (t) => {
  report(t, compareTran([V('V1', 'in', '0', 5), R('R1', 'in', 'a', 40), L('L1', 'a', 'out', 0.01), C('C1', 'out', '0', 1e-6)], 4e-3, { zero: true }), 5e-3);
});

test('transient: half-wave rectifier with smoothing', { skip }, (t) => {
  report(t, compareTran([drive(sine(10, 50)), D('D1', 'in', 'out'), C('C1', 'out', '0', 1e-4), R('RL', 'out', '0', 1000)], 0.06), 5e-3);
});

test('transient: bridge rectifier with smoothing', { skip }, (t) => {
  report(t, compareTran([{ type: 'V', name: 'V1', nodes: ['p', 'q'], wave: sine(12, 50) }, D('D1', 'p', 'out'), D('D2', 'q', 'out'),
    D('D3', '0', 'p'), D('D4', '0', 'q'), C('C1', 'out', '0', 2.2e-4), R('RL', 'out', '0', 470)], 0.05, { nodes: ['out'] }), 5e-3);
});

test('transient: two-diode clipper', { skip }, (t) => {
  report(t, compareTran([drive(sine(5, 1000)), R('R1', 'in', 'out', 1000), D('D1', 'out', '0'), D('D2', '0', 'out')], 3e-3), 5e-3);
});

test('transient: amplifier driven into both rails', { skip }, (t) => {
  report(t, compareTran([drive(sine(3, 1000)), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000), U('U1', '0', 'n', 'out')], 3e-3), 2e-2);
});

test('transient: relaxation oscillator period', { skip }, (t) => {
  const circuit = [U('U1', 'p', 'n', 'o', { vpos: 12, vneg: -12 }), R('R1', 'o', 'p', 1e4), R('R2', 'p', '0', 1e4),
    R('Rt', 'o', 'n', 1e4), C('C1', 'n', '0', 1e-7, -1)];
  const mine = solveTransient(circuit, { tstop: 12e-3, start: 'zero' });
  const ref = ngspice(circuit, 'tran 1e-6 12e-3 0 1e-6 uic');
  const period = (t, values) => {
    const rises = [];
    for (let k = 1; k < t.length; k++) if (values[k - 1] < 0 && values[k] >= 0) rises.push(t[k]);
    return rises.at(-1) - rises.at(-2);
  };
  const a = period(mine.t, mine.v.o), b = period(ref.time, ref[`v(${ref.deck.node('o')})`]);
  report(t, Math.abs(a - b) / b, 5e-3);
});

test('transient: RC network driven by pulses and a step', { skip }, (t) => {
  const worst = compareTran([V('V1', 'in', '0', 0, { wave: { type: 'pulse', v1: 0, v2: 5, delay: 2e-4, rise: 1e-6, fall: 1e-6, width: 4e-4, period: 1e-3 } }),
    R('R1', 'in', 'a', 1000), C('C1', 'a', '0', 100e-9), R('R2', 'a', 'b', 2200),
    V('V2', 'c', '0', 0, { wave: { type: 'step', v1: 0, v2: 3, time: 1.5e-3, rise: 1e-6 } }), R('R3', 'c', 'b', 4700), C('C2', 'b', '0', 220e-9)], 3e-3, { zero: true });
  t.diagnostic(`worst difference ${worst.toExponential(2)} (limit 0.002)`);
  assert.ok(worst < 0.002, `${worst}`);
});

// Where a diode cuts off an inductor, ngspice's default trapezoidal rule rings,
// so this is compared against its Gear method. At the harness's usual very tight
// tolerances ngspice gives up on this circuit and the next, so both are loosened.
test('transient: diode, inductor and capacitor supply filter', { skip }, (t) => {
  const worst = compareTran([V('V1', 'in', '0', 0, { wave: { type: 'sine', amplitude: 12, freq: 50 } }), D('D1', 'in', 'x'), L('L1', 'x', 'o', 10e-3),
    C('C1', 'o', '0', 1000e-6), R('R1', 'o', '0', 100)], 0.06, { zero: true, nodes: ['o'], options: 'method=gear maxord=2 reltol=1e-5 vntol=1e-6 abstol=1e-12' });
  t.diagnostic(`worst difference ${worst.toExponential(2)} (limit 0.005)`);
  assert.ok(worst < 0.005, `${worst}`);
});

test('transient: astable multivibrator period', { skip }, (t) => {
  const elements = [V('VCC', 'vcc', '0', 5), R('Rc1', 'vcc', 'c1', 1000), R('Rc2', 'vcc', 'c2', 1000),
    R('Rb1', 'vcc', 'b1', 47000), R('Rb2', 'vcc', 'b2', 47000), C('C1', 'c1', 'b2', 100e-9), C('C2', 'c2', 'b1', 100e-9, 0.5),
    Q('Q1', 'c1', 'b1', '0'), Q('Q2', 'c2', 'b2', '0')];
  const period = (time, values) => {
    const edges = [];
    for (let k = 1; k < values.length; k++) if (values[k - 1] < 2.5 && values[k] >= 2.5) edges.push(time[k]);
    assert.ok(edges.length >= 5, `${edges.length} cycles`);
    return (edges.at(-1) - edges[1]) / (edges.length - 2);
  };
  const mine = solveTransient(elements, { tstop: 40e-3, start: 'zero' });
  const ref = ngspice(elements, 'tran 2e-6 40e-3 0 2e-6 uic', 'reltol=1e-3 vntol=1e-6 abstol=1e-12');
  const difference = Math.abs(period(mine.t, mine.v.c1) / period(ref.time, ref[`v(${ref.deck.node('c1')})`]) - 1);
  t.diagnostic(`worst difference ${difference.toExponential(2)} (limit 0.01)`);
  assert.ok(difference < 0.01, `${difference}`);
});

test('transient: a transistor switching an inductor from 100 V', { skip }, (t) => {
  const period = 8.9e-6;
  const elements = [V('VCC', 'v', '0', 100),
    V('V1', 'in', '0', 0, { wave: { type: 'pulse', v1: 0, v2: 5, delay: 0, rise: period / 100, fall: period / 100, width: period * 0.4, period } }),
    R('RB', 'in', 'b', 1000), Q('Q1', 'c', 'b', '0'), L('L1', 'v', 'c', 1.034e-3), D('D1', 'c', 'k'),
    C('C1', 'k', 'v', 1e-5), R('R1', 'k', 'v', 22)];
  // The collector edges are all but instantaneous, so compare when they happen
  // and the smooth snubber voltage, not the collector point by point.
  const tstop = 5 * period;
  const mine = solveTransient(elements, { tstop, start: 'zero', maxStep: tstop / 2000 });
  const ref = ngspice(elements, `tran ${tstop / 5000} ${tstop} 0 ${tstop / 5000} uic`, 'method=gear reltol=1e-4 vntol=1e-6 abstol=1e-12');
  const rises = (time, values) => time.filter((_, k) => k && values[k - 1] < 50 && values[k] >= 50);
  const theirs = rises(ref.time, ref[`v(${ref.deck.node('c')})`]);
  const ours = rises(mine.t, mine.v.c);
  assert.equal(ours.length, theirs.length);
  assert.ok(ours.length >= 5);
  ours.forEach((time, k) => assert.ok(Math.abs(time - theirs[k]) < period / 200, `edge ${k}: ${time} and ${theirs[k]}`));
  const snubber = mine.t.map((_, k) => mine.v.k[k] - mine.v.v[k]);
  const k = ref[`v(${ref.deck.node('k')})`], v = ref[`v(${ref.deck.node('v')})`];
  const scale = snubber.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  let worst = 0;
  ref.time.forEach((time, j) => {
    if (time < tstop * 1e-3) return;
    worst = Math.max(worst, Math.abs(interpolate(mine.t, snubber, time) - (k[j] - v[j])) / scale);
  });
  t.diagnostic(`worst difference ${worst.toExponential(2)} (limit 0.02)`);
  within(worst, 0.02);
});

test('DC: random resistor, source, diode and op-amp networks', { skip }, (t) => {
  const total = count('DC_CASES', 150);
  let worst = 0;
  for (let seed = 1; seed <= total; seed++) {
    const difference = compareDC(randomCircuit(seed));
    assert.ok(difference < 1e-4, `seed ${seed}: difference ${difference}`);
    worst = Math.max(worst, difference);
  }
  report(t, worst, 1e-4);
});

test('AC: random RLC and diode networks', { skip }, (t) => {
  const total = count('AC_CASES', 60);
  let worst = 0;
  for (let seed = 1000; seed < 1000 + total; seed++) {
    const difference = compareAC(randomCircuit(seed, { reactive: true }), 10, 1e5);
    assert.ok(difference < 1e-4, `seed ${seed}: difference ${difference}`);
    worst = Math.max(worst, difference);
  }
  report(t, worst, 1e-4);
});

test('transient: random RLC and diode networks', { skip }, (t) => {
  const total = count('TRAN_CASES', 30);
  let worst = 0;
  for (let seed = 2000; seed < 2000 + total; seed++) {
    const circuit = randomCircuit(seed, { reactive: true, opamps: false, wave: (rnd) => sine(2 + 8 * rnd(), 200 + 800 * rnd()) });
    const difference = compareTran(circuit, 5e-3);
    assert.ok(difference < 1e-2, `seed ${seed}: difference ${difference}`);
    worst = Math.max(worst, difference);
  }
  report(t, worst, 1e-2);
});

const npn = (name, c, b, e, extra = {}) => ({ type: 'Q', name, nodes: [c, b, e], polarity: 'npn', bf: 150, br: 2, ...extra });
/** A common-emitter stage with divider bias. */
const commonEmitter = (input) => [V('VCC', 'vcc', '0', 12), input, C('C1', 'in', 'b', 1e-5), R('R1', 'vcc', 'b', 47e3), R('R2', 'b', '0', 1e4),
  R('RC', 'vcc', 'c', 2200), npn('Q1', 'c', 'b', 'e'), R('RE', 'e', '0', 1000), C('CE', 'e', '0', 1e-4)];

test('DC: common-emitter bias point, NPN and PNP', { skip }, (t) => {
  const stage = commonEmitter(acIn());
  const flipped = stage.map((el) => (el.type === 'Q' ? { ...el, polarity: 'pnp' } : el.name === 'VCC' ? V('VCC', 'vcc', '0', -12) : el));
  report(t, Math.max(compareDC(stage), compareDC(flipped)), 1e-5);
});

test('DC: saturated transistor switch', { skip }, (t) => {
  report(t, compareDC([V('V1', 'in', '0', 5), R('RB', 'in', 'b', 1000), V('VCC', 'vcc', '0', 12), R('RC', 'vcc', 'c', 470), npn('Q1', 'c', 'b', '0')]), 1e-5);
});

test('AC: common-emitter amplifier', { skip }, (t) => {
  report(t, compareAC(commonEmitter(acIn()), 1, 1e6), 1e-5);
});

test('transient: common-emitter amplifier driven into clipping', { skip }, (t) => {
  report(t, compareTran(commonEmitter(drive(sine(0.2, 1000))), 5e-3), 5e-3);
});

test('DC: random networks with transistors', { skip }, (t) => {
  const total = count('DC_CASES', 150);
  let worst = 0;
  for (let seed = 5000; seed < 5000 + total; seed++) {
    let difference;
    try { difference = compareDC(randomCircuit(seed, { transistors: true })); } catch (error) { throw new Error(`seed ${seed}: ${error.message}`); }
    assert.ok(difference < 1e-4, `seed ${seed}: difference ${difference}`);
    worst = Math.max(worst, difference);
  }
  report(t, worst, 1e-4);
});

test('AC: random networks with transistors', { skip }, (t) => {
  const total = count('AC_CASES', 60);
  let worst = 0;
  for (let seed = 6000; seed < 6000 + total; seed++) {
    const difference = compareAC(randomCircuit(seed, { reactive: true, transistors: true }), 10, 1e5);
    assert.ok(difference < 1e-4, `seed ${seed}: difference ${difference}`);
    worst = Math.max(worst, difference);
  }
  report(t, worst, 1e-4);
});

test('transient: random networks with transistors', { skip }, (t) => {
  const total = count('TRAN_CASES', 30);
  let worst = 0;
  for (let seed = 7000; seed < 7000 + total; seed++) {
    const circuit = randomCircuit(seed, { reactive: true, opamps: false, transistors: true, wave: (rnd) => sine(2 + 8 * rnd(), 200 + 800 * rnd()) });
    let difference;
    try { difference = compareTran(circuit, 5e-3); } catch (error) { throw new Error(`seed ${seed}: ${error.message}`); }
    assert.ok(difference < 1e-2, `seed ${seed}: difference ${difference}`);
    worst = Math.max(worst, difference);
  }
  report(t, worst, 1e-2);
});
