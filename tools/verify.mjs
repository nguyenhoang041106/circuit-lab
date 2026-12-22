// Prints hand-derived answers next to the solver's: node tools/verify.mjs
import { solveDC } from '../src/engine/dc.js';
import { solveTransient } from '../src/engine/tran.js';
import { solveAC } from '../src/engine/ac.js';

const two = (type, name, a, b, value, extra) => ({ type, name, nodes: [a, b], value, ...extra });
const R = (name, a, b, value) => two('R', name, a, b, value);
const C = (name, a, b, value, ic) => two('C', name, a, b, value, { ic });
const L = (name, a, b, value) => two('L', name, a, b, value);
const V = (name, a, b, value, extra) => ({ type: 'V', name, nodes: [a, b], wave: { type: 'dc', value }, ...extra });
const U = (name, plus, minus, out, extra) => ({ type: 'OPAMP', name, nodes: [plus, minus, out], ...extra });
const D = (name, a, b) => ({ type: 'D', name, nodes: [a, b] });

const rows = [];
const row = (label, hand, solver) => rows.push([label, hand, solver]);

const divider = solveDC([V('V1', 'in', '0', 10), R('R1', 'in', 'out', 1000), R('R2', 'out', '0', 3000)]);
row('Divider, v(out) [V]', 7.5, divider.v.out);

const bridge = solveDC([V('V1', 'in', '0', 10), R('R1', 'in', 'a', 1000), R('R2', 'a', '0', 2000),
  R('R3', 'in', 'b', 3000), R('R4', 'b', '0', 4000), R('R5', 'a', 'b', 5000)]);
row('Wheatstone bridge, v(a) [V]', 204 / 31, bridge.v.a);
row('Wheatstone bridge, v(b) [V]', 184 / 31, bridge.v.b);

const vt = (1.380649e-23 * 300.15) / 1.602176634e-19;
let lo = 0, hi = 5;
for (let k = 0; k < 100; k++) {
  const v = (lo + hi) / 2;
  if ((5 - v) / 1000 > 1e-14 * (Math.exp(v / vt) - 1) + 1e-12 * v) lo = v; else hi = v;
}
const diode = solveDC([V('V1', 'in', '0', 5), R('R1', 'in', 'a', 1000), D('D1', 'a', '0')]);
row('Diode and 1k from 5 V, v(diode) [V]', lo, diode.v.a);

const amp = solveDC([V('V1', 'in', '0', 0.1), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000), U('U1', '0', 'n', 'out')]);
row('Inverting amplifier, gain 100000, v(out) [V]', -1 / (1 + 11 / 1e5), amp.v.out);

const rc = solveTransient([V('V1', 'in', '0', 5), R('R1', 'in', 'out', 1000), C('C1', 'out', '0', 1e-6)], { tstop: 1e-3, start: 'zero' });
row('RC step, v(out) at t = RC [V]', 5 * (1 - Math.exp(-1)), rc.v.out.at(-1));

const rl = solveTransient([V('V1', 'in', '0', 10), R('R1', 'in', 'a', 100), L('L1', 'a', '0', 0.1)], { tstop: 1e-3, start: 'zero' });
row('RL step, i(L) at t = L/R [A]', 0.1 * (1 - Math.exp(-1)), rl.i.L1.at(-1));

const t = 3e-4, alpha = 1000, wd = Math.sqrt(1e8 - alpha * alpha);
const rlc = solveTransient([V('V1', 'in', '0', 1), R('R1', 'in', 'a', 20), L('L1', 'a', 'out', 0.01), C('C1', 'out', '0', 1e-6)], { tstop: t, start: 'zero' });
row('Series RLC step, v(C) at 0.3 ms [V]', 1 - Math.exp(-alpha * t) * (Math.cos(wd * t) + (alpha / wd) * Math.sin(wd * t)), rlc.v.out.at(-1));

const corner = 1 / (2 * Math.PI * 1e-3);
const low = solveAC([V('V1', 'in', '0', 0, { ac: { mag: 1 } }), R('R1', 'in', 'out', 1000), C('C1', 'out', '0', 1e-6)], { frequencies: [corner] });
row('RC low-pass, gain at 1/(2 pi RC)', Math.SQRT1_2, Math.hypot(low.v.out.re[0], low.v.out.im[0]));
row('RC low-pass, phase there [deg]', -45, (Math.atan2(low.v.out.im[0], low.v.out.re[0]) * 180) / Math.PI);

const f0 = 1 / (2 * Math.PI * 1e-4);
const peak = solveAC([V('V1', 'in', '0', 0, { ac: { mag: 1 } }), R('R1', 'in', 'a', 10), L('L1', 'a', 'out', 0.01), C('C1', 'out', '0', 1e-6)], { frequencies: [f0] });
row('Series RLC at resonance, gain (= Q)', 10, Math.hypot(peak.v.out.re[0], peak.v.out.im[0]));

console.log('| Case | By hand | Solver | Relative difference |\n|---|---|---|---|');
for (const [label, hand, solver] of rows) {
  console.log(`| ${label} | ${hand.toPrecision(8)} | ${solver.toPrecision(8)} | ${(Math.abs(solver - hand) / Math.abs(hand)).toExponential(1)} |`);
}
