import test from 'node:test';
import assert from 'node:assert/strict';
import { extractNetlist } from '../src/schematic/netlist.js';
import { pinsOf, deserialize, serialize, nextName } from '../src/schematic/model.js';
import { solveDC } from '../src/engine/dc.js';
import { close } from './helpers.js';

const part = (type, name, x, y, rot = 0, props = {}) => ({ type, name, x, y, rot, mirror: false, props });
const wire = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });

test('pins rotate a quarter turn at a time about the part centre', () => {
  assert.deepEqual(pinsOf(part('R', 'R1', 10, 10)), [[8, 10], [12, 10]]);
  assert.deepEqual(pinsOf(part('R', 'R1', 10, 10, 1)), [[10, 8], [10, 12]]);
  assert.deepEqual(pinsOf(part('R', 'R1', 10, 10, 2)), [[12, 10], [8, 10]]);
});

test('an op-amp has pins in the order plus, minus, out and mirroring swaps the inputs', () => {
  assert.deepEqual(pinsOf(part('OPAMP', 'U1', 0, 0)), [[-3, 1], [-3, -1], [3, 0]]);
  assert.deepEqual(pinsOf({ ...part('OPAMP', 'U1', 0, 0), mirror: true }), [[-3, -1], [-3, 1], [3, 0]]);
});

// A divider: V1 upright on the left, R1 across the top, R2 upright on the right.
const divider = () => ({
  parts: [part('V', 'V1', 0, 2, 1, { dc: '10' }), part('R', 'R1', 4, 0, 0, { value: '1k' }),
    part('R', 'R2', 8, 2, 1, { value: '3k' }), part('GND', 'G1', 0, 4), part('P', 'out', 8, 0)],
  wires: [wire(0, 0, 2, 0), wire(6, 0, 8, 0), wire(0, 4, 8, 4)],
});

test('a drawn divider becomes a netlist that solves to 7.5 V', () => {
  const net = extractNetlist(divider());
  assert.deepEqual(net.warnings, []);
  assert.deepEqual(net.probes, ['out']);
  close(solveDC(net.elements).v.out, 7.5, 1e-6);
});

test('a pin touching the middle of a wire is connected; crossing wires are not', () => {
  const schematic = {
    parts: [part('R', 'R1', 4, 4, 1, { value: '1k' }), part('GND', 'G1', 4, 6), part('V', 'V1', 0, 2, 1, { dc: '1' }),
      part('GND', 'G2', 0, 4)],
    wires: [wire(0, 0, 4, 0), wire(4, 0, 4, 2), wire(4, 2, 8, 2), wire(6, 0, 6, 4)],
  };
  const net = extractNetlist(schematic);
  const [r1] = net.elements.filter((e) => e.name === 'R1');
  const [v1] = net.elements.filter((e) => e.name === 'V1');
  assert.equal(r1.nodes[0], v1.nodes[0], 'R1 top pin joins V1 through the wires');
  assert.notEqual(net.nodeAt(6, 0), r1.nodes[0], 'the wire that only crosses stays separate');
});

test('labels with the same name join separate nets', () => {
  const schematic = {
    parts: [part('V', 'V1', 0, 2, 1, { dc: '2' }), part('GND', 'G1', 0, 4), part('P', 'a', 0, 0),
      part('R', 'R1', 12, 2, 1, { value: '1k' }), part('GND', 'G2', 12, 4), part('P', 'a', 12, 0)],
    wires: [],
  };
  close(solveDC(extractNetlist(schematic).elements).v.a, 2, 1e-6);
});

test('an unconnected pin is reported by part name', () => {
  const schematic = { parts: [part('R', 'R1', 4, 0, 0, { value: '1k' }), part('GND', 'G1', 2, 0)], wires: [] };
  assert.match(extractNetlist(schematic).warnings.join(' '), /R1/);
});

test('a value that cannot be read names the part', () => {
  const bad = divider();
  bad.parts[1].props.value = 'banana';
  assert.throws(() => extractNetlist(bad), /R1.*banana/);
});

test('source settings become waveforms and AC phasors', () => {
  const schematic = divider();
  schematic.parts[0].props = { wave: 'sine', offset: '1', amplitude: '2', freq: '1k', acMag: '1', acPhase: '90' };
  const v1 = extractNetlist(schematic).elements.find((e) => e.name === 'V1');
  assert.deepEqual(v1.wave, { type: 'sine', offset: 1, amplitude: 2, freq: 1000, delay: 0, phase: 0 });
  assert.deepEqual(v1.ac, { mag: 1, phase: 90 });
});

test('saving and loading keeps the drawing', () => {
  const schematic = divider();
  assert.deepEqual(deserialize(serialize(schematic)), schematic);
});

test('loading refuses damaged or hostile data', () => {
  for (const text of ['', '{', '[]', '{"parts":1,"wires":[]}',
    '{"parts":[{"type":"X","name":"a","x":0,"y":0}],"wires":[]}',
    '{"parts":[{"type":"R","name":"a","x":"0","y":0}],"wires":[]}',
    '{"parts":[{"type":"R","name":"<img src=x>","x":0,"y":0}],"wires":[]}',
    '{"parts":[],"wires":[{"x1":0,"y1":0,"x2":1e99,"y2":0}]}',
    '{"parts":[],"wires":[{"x1":0,"y1":0,"x2":0.5,"y2":0}]}']) {
    assert.throws(() => deserialize(text), undefined, text);
  }
});

test('new parts get the next free name', () => {
  const schematic = divider();
  assert.equal(nextName(schematic, 'R'), 'R3');
  assert.equal(nextName(schematic, 'C'), 'C1');
  assert.equal(nextName(schematic, 'OPAMP'), 'U1');
});
