import test from 'node:test';
import assert from 'node:assert/strict';
import { solveDC } from '../src/engine/dc.js';
import { close, R, C, L, V, I, D, U } from './helpers.js';

// Every expected value below is derived by hand; see docs/verification.md.

test('voltage divider: 10 V over 1k and 3k gives 7.5 V and 2.5 mA', () => {
  const r = solveDC([V('V1', 'in', '0', 10), R('R1', 'in', 'out', 1000), R('R2', 'out', '0', 3000)]);
  close(r.v.out, 7.5, 1e-6);
  close(r.i.R1, 0.0025, 1e-9);
  close(r.i.V1, -0.0025, 1e-9, 'a delivering source has negative current');
});

test('current source pushes current from its first node to its second', () => {
  const r = solveDC([I('I1', '0', 'a', 0.002), R('R1', 'a', '0', 500)]);
  close(r.v.a, 1.0, 1e-6);
  close(r.i.R1, 0.002, 1e-9);
});

test('unbalanced Wheatstone bridge matches the Thevenin solution', () => {
  const r = solveDC([V('V1', 'in', '0', 10), R('R1', 'in', 'a', 1000), R('R2', 'a', '0', 2000),
    R('R3', 'in', 'b', 3000), R('R4', 'b', '0', 4000), R('R5', 'a', 'b', 5000)]);
  const rTh = 2000 / 3 + 12000 / 7;
  const i5 = (20 / 3 - 40 / 7) / (rTh + 5000);
  close(r.i.R5, i5, 1e-10);
  close(r.v.a, 20 / 3 - i5 * (2000 / 3), 1e-6);
  close(r.v.b, 40 / 7 + i5 * (12000 / 7), 1e-6);
});

test('two sources on one node obey superposition (Millman)', () => {
  const r = solveDC([V('V1', 'a', '0', 12), R('R1', 'a', 'm', 2000), V('V2', 'b', '0', -5),
    R('R2', 'b', 'm', 1000), R('R3', 'm', '0', 4000)]);
  close(r.v.m, (12 / 2000 - 5 / 1000) / (1 / 2000 + 1 / 1000 + 1 / 4000), 1e-6);
});

test('at DC an inductor is a short and a capacitor is open', () => {
  const r = solveDC([V('V1', 'in', '0', 5), R('R1', 'in', 'a', 100), L('L1', 'a', 'b', 1e-3),
    R('R2', 'b', '0', 400), C('C1', 'b', '0', 1e-6)]);
  close(r.v.a, 4, 1e-6);
  close(r.v.b, 4, 1e-6);
  close(r.i.L1, 0.01, 1e-9);
  close(r.i.C1, 0, 1e-12);
});

test('a node between two capacitors is solved and reported as floating', () => {
  const r = solveDC([V('V1', 'in', '0', 5), C('C1', 'in', 'mid', 1e-6), C('C2', 'mid', '0', 1e-6)]);
  assert.ok(Number.isFinite(r.v.mid));
  assert.match(r.warnings.join(' '), /mid/);
});

test('a circuit without ground is refused with a plain message', () => {
  assert.throws(() => solveDC([V('V1', 'a', 'b', 5), R('R1', 'a', 'b', 10)]), /ground/i);
});

test('two voltage sources in parallel are refused and named', () => {
  assert.throws(() => solveDC([V('V1', 'a', '0', 5), V('V2', 'a', '0', 6), R('R1', 'a', '0', 10)]), /V1|V2/);
});

test('an inductor across a voltage source is refused at DC', () => {
  assert.throws(() => solveDC([V('V1', 'a', '0', 5), L('L1', 'a', '0', 1e-3)]), /loop/i);
});

test('zero or negative resistance, capacitance and inductance are refused', () => {
  assert.throws(() => solveDC([V('V1', 'a', '0', 5), R('R1', 'a', '0', 0)]), /R1/);
  assert.throws(() => solveDC([V('V1', 'a', '0', 5), C('C1', 'a', '0', -1)]), /C1/);
});

// Diode: reference found by bisection on the circuit equation, independently of the solver.
const VT = 1.380649e-23 * 300.15 / 1.602176634e-19;
function diodeByBisection(vs, r, is = 1e-14, n = 1) {
  let lo = Math.min(vs, 0), hi = Math.max(vs, 0);
  for (let k = 0; k < 200; k++) {
    const v = (lo + hi) / 2;
    const mismatch = (vs - v) / r - (is * (Math.exp(v / (n * VT)) - 1) + 1e-12 * v);
    if (mismatch > 0) lo = v; else hi = v;
  }
  return (lo + hi) / 2;
}

for (const [vs, res] of [[5, 1000], [0.3, 1000], [100, 10], [-5, 1000]]) {
  test(`diode with ${vs} V through ${res} ohm matches bisection`, () => {
    const r = solveDC([V('V1', 'in', '0', vs), R('R1', 'in', 'a', res), D('D1', 'a', '0')]);
    close(r.v.a, diodeByBisection(vs, res), 1e-6);
  });
}

test('bridge rectifier conducts through two diodes for either polarity', () => {
  for (const vs of [10, -10]) {
    const r = solveDC([V('V1', 'p', 'q', vs), D('D1', 'p', 'out'), D('D2', 'q', 'out'),
      D('D3', '0', 'p'), D('D4', '0', 'q'), R('RL', 'out', '0', 1000)]);
    assert.ok(r.v.out > 8.4 && r.v.out < 8.9, `out=${r.v.out}`);
    close(r.i.RL, r.v.out / 1000, 1e-9);
  }
});

test('inverting amplifier matches the finite-gain formula', () => {
  const r = solveDC([V('V1', 'in', '0', 0.1), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000),
    U('U1', '0', 'n', 'out')]);
  close(r.v.out, -1 / (1 + 11 / 1e5), 1e-6);
  close(r.v.n, 0, 2e-5);
});

test('non-inverting amplifier has gain 1 + Rf/Rg', () => {
  const r = solveDC([V('V1', 'in', '0', 1), R('Rg', 'n', '0', 1000), R('Rf', 'n', 'out', 4000),
    U('U1', 'in', 'n', 'out')]);
  close(r.v.out, 5 / (1 + 5 / 1e5), 1e-5);
});

test('an overdriven amplifier stops at the supply rail', () => {
  const r = solveDC([V('V1', 'in', '0', 2), R('R1', 'in', 'n', 1000), R('R2', 'n', 'out', 10000),
    U('U1', '0', 'n', 'out')]);
  close(r.v.out, -15, 1e-6);
  close(r.v.n, 5 / 11, 1e-5);
});

test('open-loop comparator goes to the rail matching the input sign, including asymmetric rails', () => {
  const hi = solveDC([V('V1', 'a', '0', 1), U('U1', 'a', '0', 'o', { vpos: 5, vneg: 0 }), R('RL', 'o', '0', 1000)]);
  close(hi.v.o, 5, 1e-6);
  const lo = solveDC([V('V1', 'a', '0', 1), U('U1', '0', 'a', 'o', { vpos: 5, vneg: 0 }), R('RL', 'o', '0', 1000)]);
  close(lo.v.o, 0, 1e-6);
});

test('difference amplifier with two op-amp stages converges', () => {
  const r = solveDC([V('V1', 'a', '0', 1.5), V('V2', 'b', '0', 1.2),
    U('U1', 'a', 'f1', 'f1'), U('U2', 'b', 'f2', 'f2'),
    R('R1', 'f1', 'p', 1000), R('R2', 'p', '0', 10000),
    R('R3', 'f2', 'm', 1000), R('R4', 'm', 'out', 10000), U('U3', 'p', 'm', 'out')]);
  close(r.v.out, 3.0, 1e-3);
});

test('every node satisfies Kirchhoff current law in a mixed circuit', () => {
  const els = [V('V1', 'in', '0', 9), R('R1', 'in', 'a', 470), D('D1', 'a', 'b'), R('R2', 'b', '0', 1000),
    R('R3', 'b', 'c', 2200), I('I1', 'c', '0', 1e-3), R('R4', 'c', 'in', 3300)];
  const r = solveDC(els);
  const sum = {};
  for (const e of els) {
    sum[e.nodes[0]] = (sum[e.nodes[0]] || 0) + r.i[e.name];
    sum[e.nodes[1]] = (sum[e.nodes[1]] || 0) - r.i[e.name];
  }
  for (const [node, total] of Object.entries(sum)) if (node !== '0') close(total, 0, 1e-9, node);
});

test('a node or part may have any allowed name, including ones JavaScript treats specially', () => {
  for (const name of ['__proto__', 'constructor', 'toString']) {
    const r = solveDC([V('V1', name, '0', 5), R(name, name, '0', 1000)]);
    close(r.v[name], 5, 1e-9, name);
    close(r.i[name], 0.005, 1e-9, name);
  }
});
