import test from 'node:test';
import assert from 'node:assert/strict';
import { solveDC } from '../src/engine/dc.js';
import { solveAC } from '../src/engine/ac.js';
import { solveTransient } from '../src/engine/tran.js';
import { extractNetlist } from '../src/schematic/netlist.js';
import { deserialize, serialize } from '../src/schematic/model.js';
import { close, R, C, V } from './helpers.js';

// Expected values are worked out here from the transistor's own equations,
// without the solver; see docs/verification.md.
const VT = (1.380649e-23 * 300.15) / 1.602176634e-19;
const IS = 1e-14;
const Q = (name, c, b, e, extra = {}) => ({ type: 'Q', name, nodes: [c, b, e], polarity: 'npn', is: IS, bf: 100, br: 1, ...extra });

/** Base resistor bias in the active region: Ib = (Vcc - Vbe)/Rb and Vbe = Vt ln(Ib bf / Is + 1). */
function fixedBias(vcc, rb, bf = 100) {
  let vbe = 0.6;
  for (let k = 0; k < 100; k++) vbe = VT * Math.log(((vcc - vbe) / rb) * bf / IS + 1);
  const ib = (vcc - vbe) / rb;
  return { vbe, ib, ic: bf * ib };
}
const stage = (vcc = 12, extra = []) => [V('VCC', 'vcc', '0', vcc), R('RB', 'vcc', 'b', 1e6), R('RC', 'vcc', 'c', 4700),
  Q('Q1', 'c', 'b', '0'), ...extra];

test('a transistor in its active region carries beta times the base current', () => {
  const expected = fixedBias(12, 1e6);
  const r = solveDC(stage());
  close(r.v.b, expected.vbe, 1e-6);
  close(r.i.Q1, expected.ic, 1e-9, 'collector current');
  close(r.v.c, 12 - expected.ic * 4700, 1e-4);
});

test('with far more base current than needed the transistor saturates', () => {
  const r = solveDC([V('VCC', 'vcc', '0', 12), R('RB', 'vcc', 'b', 1e4), R('RC', 'vcc', 'c', 4700), Q('Q1', 'c', 'b', '0')]);
  assert.ok(r.v.c > 0 && r.v.c < 0.25, `collector at ${r.v.c} V`);
});

test('with the base grounded no current flows', () => {
  const r = solveDC([V('VCC', 'vcc', '0', 12), R('RC', 'vcc', 'c', 4700), R('RB', 'b', '0', 1e4), Q('Q1', 'c', 'b', '0')]);
  close(r.v.c, 12, 1e-6);
});

test('a PNP circuit is the NPN circuit with every sign flipped', () => {
  const npn = solveDC(stage());
  const pnp = solveDC(stage(-12).map((e) => (e.type === 'Q' ? { ...e, polarity: 'pnp' } : e)));
  close(pnp.v.b, -npn.v.b, 1e-6);
  close(pnp.v.c, -npn.v.c, 1e-6);
  close(pnp.i.Q1, -npn.i.Q1, 1e-10);
});

test('common-emitter small-signal gain is -Ic Rc / Vt', () => {
  const expected = fixedBias(12, 1e6);
  const r = solveAC([...stage(), V('VIN', 'in', '0', 0, { ac: { mag: 1, phase: 0 } }), C('CIN', 'in', 'b', 1)],
    { frequencies: [1000] });
  const gain = (expected.ic * 4700) / VT;
  close(r.v.c.re[0], -gain, gain * 1e-4);
  close(r.v.c.im[0], 0, gain * 1e-4);
});

test('an overdriven stage clips between cutoff and saturation', () => {
  const r = solveTransient([...stage(), { type: 'V', name: 'VIN', nodes: ['in', '0'], wave: { type: 'sine', amplitude: 1, freq: 1000 } },
    R('RS', 'in', 'x', 1000), C('CIN', 'x', 'b', 1e-6)], { tstop: 3e-3 });
  assert.ok(Math.max(...r.v.c) > 11.9 && Math.max(...r.v.c) <= 12.001, `top ${Math.max(...r.v.c)}`);
  assert.ok(Math.min(...r.v.c) < 0.3 && Math.min(...r.v.c) > -0.5, `bottom ${Math.min(...r.v.c)}`);
});

test('a transistor on the drawing becomes collector, base and emitter nodes', () => {
  const schematic = {
    parts: [{ type: 'Q', name: 'Q1', x: 0, y: 0, rot: 0, props: { polarity: 'pnp', bf: '250' } },
      { type: 'P', name: 'c', x: 1, y: -2, props: {} }, { type: 'P', name: 'b', x: -2, y: 0, props: {} },
      { type: 'GND', name: 'G1', x: 1, y: 2, props: {} }],
    wires: [],
  };
  const [q] = extractNetlist(deserialize(serialize(schematic))).elements;
  assert.deepEqual(q.nodes, ['c', 'b', '0']);
  assert.equal(q.polarity, 'pnp');
  assert.equal(q.bf, 250);
  assert.equal(q.br, 1);
  schematic.parts[0].props.bf = '0';
  assert.throws(() => extractNetlist(schematic), /Q1/);
});
