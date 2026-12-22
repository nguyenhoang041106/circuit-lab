import test from 'node:test';
import assert from 'node:assert/strict';
import { routeWire, moveParts, rotatePart, removeAt, tidyWires } from '../src/schematic/edit.js';
import { extractNetlist } from '../src/schematic/netlist.js';

const part = (type, name, x, y, rot = 0, props = {}) => ({ type, name, x, y, rot, mirror: false, props });
const wire = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
const connections = (s) => extractNetlist(s).elements.map((e) => `${e.name}:${e.nodes.join(',')}`).sort();

const circuit = () => ({
  parts: [part('V', 'V1', 0, 2, 1), part('R', 'R1', 6, 0), part('R', 'R2', 10, 2, 1), part('GND', 'G1', 0, 4)],
  wires: [wire(0, 0, 4, 0), wire(8, 0, 10, 0), wire(0, 4, 10, 4)],
});

test('a wire between two points is at most one horizontal and one vertical run', () => {
  assert.deepEqual(routeWire([0, 0], [4, 0]), [wire(0, 0, 4, 0)]);
  assert.deepEqual(routeWire([0, 0], [4, 3]), [wire(0, 0, 4, 0), wire(4, 0, 4, 3)]);
  assert.deepEqual(routeWire([0, 0], [4, 3], false), [wire(0, 0, 0, 3), wire(0, 3, 4, 3)]);
  assert.deepEqual(routeWire([2, 2], [2, 2]), []);
});

test('moving a part drags its wires, keeps them square and keeps every connection', () => {
  const before = circuit();
  const after = moveParts(before, [1], 1, -3);
  assert.deepEqual(connections(after), connections(before));
  assert.ok(after.wires.every((w) => w.x1 === w.x2 || w.y1 === w.y2), 'no diagonal wires');
  assert.equal(after.parts[1].y, -3);
  assert.equal(before.parts[1].y, 0, 'the input is not modified');
});

test('parts that touched pin to pin stay joined by a new wire when one moves', () => {
  const before = { parts: [part('R', 'R1', 2, 0), part('R', 'R2', 6, 0), part('GND', 'G1', 8, 0), part('GND', 'G2', 0, 0)], wires: [] };
  const after = moveParts(before, [0], 0, 3);
  assert.deepEqual(connections(after), connections(before));
});

test('rotating a part carries its wires round with it', () => {
  const before = circuit();
  const after = rotatePart(before, 2);
  assert.equal(after.parts[2].rot, 2);
  assert.ok(after.wires.every((w) => w.x1 === w.x2 || w.y1 === w.y2));
  const names = (s) => extractNetlist(s).elements.find((e) => e.name === 'R2').nodes;
  assert.deepEqual(names(after), names(before));
});

test('removing a part or a wire leaves the rest alone', () => {
  const s = circuit();
  assert.equal(removeAt(s, { kind: 'part', index: 1 }).parts.length, 3);
  assert.equal(removeAt(s, { kind: 'wire', index: 0 }).wires.length, 2);
  assert.equal(s.parts.length, 4);
});

test('empty and repeated wires are dropped', () => {
  assert.equal(tidyWires([wire(0, 0, 0, 0), wire(0, 0, 2, 0), wire(2, 0, 0, 0)]).length, 1);
});
