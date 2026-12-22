import test from 'node:test';
import assert from 'node:assert/strict';
import { solveTransient } from '../src/engine/tran.js';
import { close, R, C, L, V, I, D, U } from './helpers.js';

/** Largest difference between a simulated signal and its closed form. */
function worst(t, values, exact) {
  let max = 0;
  for (let k = 0; k < t.length; k++) max = Math.max(max, Math.abs(values[k] - exact(t[k])));
  return max;
}

test('RC charging follows 1 - exp(-t/RC)', () => {
  const r = solveTransient([V('V1', 'in', '0', 5), R('R1', 'in', 'out', 1000), C('C1', 'out', '0', 1e-6)],
    { tstop: 5e-3, start: 'zero' });
  assert.ok(worst(r.t, r.v.out, (t) => 5 * (1 - Math.exp(-t / 1e-3))) < 5e-3);
  close(r.t.at(-1), 5e-3, 1e-12);
});

test('capacitor initial condition discharges through a resistor', () => {
  const r = solveTransient([R('R1', 'a', '0', 2000), C('C1', 'a', '0', 1e-6, 3)], { tstop: 8e-3, start: 'zero' });
  assert.ok(worst(r.t, r.v.a, (t) => 3 * Math.exp(-t / 2e-3)) < 3e-3);
});

test('RL current rises with time constant L/R', () => {
  const r = solveTransient([V('V1', 'in', '0', 10), R('R1', 'in', 'a', 100), L('L1', 'a', '0', 0.1)],
    { tstop: 5e-3, start: 'zero' });
  assert.ok(worst(r.t, r.i.L1, (t) => 0.1 * (1 - Math.exp(-t / 1e-3))) < 1e-4);
});

// Series RLC step: L = 10 mH, C = 1 uF, so w0 = 10^4 rad/s and R = 200 is critical damping.
function rlc(resistance) {
  return solveTransient([V('V1', 'in', '0', 1), R('R1', 'in', 'a', resistance), L('L1', 'a', 'out', 0.01),
    C('C1', 'out', '0', 1e-6)], { tstop: 3e-3, start: 'zero' });
}
function rlcExact(resistance) {
  const w0 = 1e4, alpha = resistance / 0.02;
  if (Math.abs(alpha - w0) < 1e-6) return (t) => 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  if (alpha < w0) {
    const wd = Math.sqrt(w0 * w0 - alpha * alpha);
    return (t) => 1 - Math.exp(-alpha * t) * (Math.cos(wd * t) + (alpha / wd) * Math.sin(wd * t));
  }
  const s = Math.sqrt(alpha * alpha - w0 * w0), s1 = -alpha + s, s2 = -alpha - s;
  return (t) => 1 + (s2 * Math.exp(s1 * t) - s1 * Math.exp(s2 * t)) / (s1 - s2);
}
for (const [label, res] of [['underdamped', 20], ['critically damped', 200], ['overdamped', 1000]]) {
  test(`${label} series RLC matches the closed form`, () => {
    const r = rlc(res);
    const error = worst(r.t, r.v.out, rlcExact(res));
    assert.ok(error < 5e-3, `error ${error}`);
  });
}

test('lossless LC tank keeps its amplitude and frequency over 50 cycles', () => {
  const period = 2 * Math.PI * Math.sqrt(1e-3 * 1e-6);
  const r = solveTransient([C('C1', 'a', '0', 1e-6, 1), L('L1', 'a', '0', 1e-3)], { tstop: 50 * period, start: 'zero' });
  const error = worst(r.t, r.v.a, (t) => Math.cos((2 * Math.PI * t) / period));
  assert.ok(error < 0.05, `error ${error}`);
});

test('sine drive through an RC low-pass settles to the phasor solution', () => {
  const f = 1000, rc = 1e-4, wrc = 2 * Math.PI * f * rc;
  const r = solveTransient([{ type: 'V', name: 'V1', nodes: ['in', '0'], wave: { type: 'sine', amplitude: 1, freq: f } },
    R('R1', 'in', 'out', 1000), C('C1', 'out', '0', 1e-7)], { tstop: 5e-3 });
  const mag = 1 / Math.hypot(1, wrc), phase = -Math.atan(wrc);
  let max = 0;
  r.t.forEach((t, k) => { if (t > 2e-3) max = Math.max(max, Math.abs(r.v.out[k] - mag * Math.sin(2 * Math.PI * f * t + phase))); });
  assert.ok(max < 3e-3, `error ${max}`);
});

test('a pulse source has sharp edges at the requested times', () => {
  const r = solveTransient([{ type: 'V', name: 'V1', nodes: ['a', '0'], wave: { type: 'pulse', v1: 0, v2: 5, delay: 1e-3, width: 1e-3, period: 4e-3 } },
    R('R1', 'a', '0', 1000)], { tstop: 8e-3 });
  const at = (time) => r.v.a[r.t.findIndex((t) => t >= time)];
  close(at(0.5e-3), 0, 1e-9);
  close(at(1.5e-3), 5, 1e-9);
  close(at(3e-3), 0, 1e-9);
  close(at(5.5e-3), 5, 1e-9);
});

test('starting from the DC operating point stays still when nothing changes', () => {
  const r = solveTransient([V('V1', 'in', '0', 5), R('R1', 'in', 'out', 1000), C('C1', 'out', '0', 1e-6)],
    { tstop: 2e-3 });
  assert.ok(worst(r.t, r.v.out, () => 5) < 1e-6);
});

test('half-wave rectifier with a smoothing capacitor holds near the peak', () => {
  const r = solveTransient([{ type: 'V', name: 'V1', nodes: ['in', '0'], wave: { type: 'sine', amplitude: 10, freq: 50 } },
    D('D1', 'in', 'out'), C('C1', 'out', '0', 1e-4), R('RL', 'out', '0', 1000)], { tstop: 0.1 });
  const tail = r.v.out.filter((_, k) => r.t[k] > 0.04);
  const peak = Math.max(...tail), trough = Math.min(...tail);
  assert.ok(peak > 9.0 && peak < 9.5, `peak ${peak}`);
  // Ripple is close to the exponential droop over one period: V(1 - exp(-T/RC)) is an upper bound.
  assert.ok(peak - trough > 1.0 && peak - trough < peak * (1 - Math.exp(-0.02 / 0.1)), `ripple ${peak - trough}`);
});

test('op-amp integrator ramps at -Vin/RC', () => {
  const r = solveTransient([V('V1', 'in', '0', 1), R('R1', 'in', 'n', 1e4), C('C1', 'n', 'out', 1e-7),
    U('U1', '0', 'n', 'out')], { tstop: 5e-3, start: 'zero' });
  assert.ok(worst(r.t, r.v.out, (t) => -1000 * t) < 0.01);
});

test('op-amp relaxation oscillator has the textbook period 2 R C ln 3', () => {
  const r = solveTransient([U('U1', 'p', 'n', 'o', { vpos: 12, vneg: -12, gbw: 1e6 }),
    R('R1', 'o', 'p', 1e4), R('R2', 'p', '0', 1e4), R('Rt', 'o', 'n', 1e4), C('C1', 'n', '0', 1e-7, -1)],
    { tstop: 12e-3, start: 'zero' });
  const rises = [];
  for (let k = 1; k < r.t.length; k++) if (r.v.o[k - 1] < 0 && r.v.o[k] >= 0) rises.push(r.t[k]);
  assert.ok(rises.length >= 3, `only ${rises.length} cycles`);
  close(rises.at(-1) - rises.at(-2), 2 * 1e-3 * Math.log(3), 2e-5, 'period');
});

test('energy from the source equals energy stored plus energy burned', () => {
  const r = solveTransient([V('V1', 'in', '0', 2), R('R1', 'in', 'a', 50), L('L1', 'a', 'out', 0.01),
    C('C1', 'out', '0', 1e-6)], { tstop: 1e-3, start: 'zero' });
  let fromSource = 0, burned = 0;
  for (let k = 1; k < r.t.length; k++) {
    const h = r.t[k] - r.t[k - 1];
    fromSource += (h * 2 * (-r.i.V1[k] - r.i.V1[k - 1])) / 2;
    burned += (h * 50 * (r.i.R1[k] ** 2 + r.i.R1[k - 1] ** 2)) / 2;
  }
  const stored = 0.5 * 0.01 * r.i.L1.at(-1) ** 2 + 0.5 * 1e-6 * r.v.out.at(-1) ** 2;
  close(fromSource, burned + stored, 0.005 * fromSource);
});

test('a run that would need too many points is refused', () => {
  assert.throws(() => solveTransient([{ type: 'V', name: 'V1', nodes: ['a', '0'], wave: { type: 'sine', freq: 1e9 } },
    R('R1', 'a', '0', 1)], { tstop: 1, maxPoints: 5000 }), /shorter|points/i);
});

test('the step shortens at sharp clipping knees, so straight lines between points stay close', () => {
  // A common-emitter stage driven hard: the collector has no capacitor of its
  // own, so only its own shape can tell the solver to take shorter steps there.
  const circuit = [V('VCC', 'vcc', '0', 12), { type: 'V', name: 'V1', nodes: ['in', '0'], wave: { type: 'sine', amplitude: 0.2, freq: 1000 } },
    C('C1', 'in', 'b', 1e-5), R('R1', 'vcc', 'b', 47e3), R('R2', 'b', '0', 1e4), R('RC', 'vcc', 'c', 2200),
    { type: 'Q', name: 'Q1', nodes: ['c', 'b', 'e'], polarity: 'npn', bf: 150, br: 2 }, R('RE', 'e', '0', 1000), C('CE', 'e', '0', 1e-4)];
  const normal = solveTransient(circuit, { tstop: 3e-3 });
  const fine = solveTransient(circuit, { tstop: 3e-3, maxStep: 1e-7 });
  let j = 1, worstGap = 0;
  fine.t.forEach((time, k) => {
    while (j < normal.t.length - 1 && normal.t[j] < time) j++;
    const share = (time - normal.t[j - 1]) / (normal.t[j] - normal.t[j - 1]);
    const chord = normal.v.c[j - 1] + share * (normal.v.c[j] - normal.v.c[j - 1]);
    worstGap = Math.max(worstGap, Math.abs(chord - fine.v.c[k]));
  });
  assert.ok(worstGap < 0.04, `straight lines are ${worstGap} V from the curve`);
  assert.ok(normal.t.length < 6000, `${normal.t.length} points is wasteful`);
});
