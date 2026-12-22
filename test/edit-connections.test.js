/** Editing a wired drawing must not change which pins are connected. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { moveParts, rotatePart, mirrorPart, transformPart, insertPart, connectionsChanged } from '../src/schematic/edit.js';
import { extractNetlist } from '../src/schematic/netlist.js';
import { EXAMPLES } from '../src/schematic/examples.js';

const part = (type, name, x, y, rot = 0, props = {}) => ({ type, name, x, y, rot, mirror: false, props });
const wire = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });

/** Which part pins share a node, independent of what the nodes are called. */
function groups(schematic) {
  const byNode = new Map();
  for (const el of extractNetlist(schematic).elements) {
    el.nodes.forEach((node, k) => {
      if (!byNode.has(node)) byNode.set(node, []);
      byNode.get(node).push(`${el.name}.${k}`);
    });
  }
  return [...byNode].map(([node, pins]) => `${node === '0' ? 'ground:' : ''}${pins.sort()}`).sort();
}
const probed = (schematic, name) => {
  const { elements, nodeAt } = extractNetlist(schematic);
  const probe = schematic.parts.find((p) => p.name === name);
  const node = nodeAt(probe.x, probe.y);
  return elements.flatMap((el) => el.nodes.flatMap((n, k) => (n === node ? [`${el.name}.${k}`] : []))).sort().join();
};

// V1 on the left, R1 along the top, R2 down to ground on the right.
const divider = () => ({
  parts: [part('V', 'V1', 0, 4, 1), part('R', 'R1', 5, 0), part('R', 'R2', 10, 4, 1), part('GND', 'G1', 5, 8), part('P', 'out', 10, 0)],
  wires: [wire(0, 0, 0, 2), wire(0, 6, 0, 8), wire(0, 0, 3, 0), wire(7, 0, 10, 0), wire(10, 0, 10, 2), wire(10, 6, 10, 8), wire(0, 8, 10, 8)],
});

test('rotating a series resistor does not short it, and four rotations keep it wired', () => {
  let drawing = divider();
  for (let k = 0; k < 4; k++) {
    drawing = rotatePart(drawing, 1);
    assert.deepEqual(groups(drawing), groups(divider()), `after ${k + 1} rotations`);
  }
});

test('nudging a ground that sits in the middle of a wire keeps it attached', () => {
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 3]]) {
    assert.deepEqual(groups(moveParts(divider(), [3], dx, dy)), groups(divider()), `moved by ${dx},${dy}`);
  }
});

test('nudging a probe that sits in the middle of a wire keeps it attached', () => {
  const before = { ...divider(), parts: [...divider().parts.slice(0, 4), part('P', 'out', 9, 0)] };
  for (const [dx, dy] of [[0, -1], [0, 2], [-1, 0]]) {
    assert.equal(probed(moveParts(before, [4], dx, dy), 'out'), probed(before, 'out'), `moved by ${dx},${dy}`);
  }
});

test('dragging a probe onto another node measures that node without joining the two', () => {
  const before = { ...divider(), parts: [...divider().parts.slice(0, 4), part('P', 'out', 9, 0)] };
  const after = moveParts(before, [4], -8, 0); // onto the wire between V1 and R1
  assert.deepEqual(groups(after), groups(before));
  assert.equal(probed(after, 'out'), 'R1.0,V1.0');
});

test('rotating, flipping and nudging any part of any example leaves the connections alone', () => {
  const broken = [];
  for (const { id, schematic } of EXAMPLES) {
    const expected = groups(schematic).join(' | ');
    schematic.parts.forEach((p, i) => {
      const edits = {
        rotate: () => rotatePart(schematic, i),
        flip: () => mirrorPart(schematic, i),
        'half turn': () => transformPart(schematic, i, { turns: 2 }),
        'three quarter turns': () => transformPart(schematic, i, { turns: 3 }),
      };
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) edits[`nudge ${dx},${dy}`] = () => moveParts(schematic, [i], dx, dy);
      for (const [what, edit] of Object.entries(edits)) {
        const after = edit();
        if (groups(after).join(' | ') !== expected) broken.push(`${id} ${p.name} ${what}${connectionsChanged(schematic, after) ? ' (reported)' : ''}`);
        assert.ok(after.wires.every((w) => w.x1 === w.x2 || w.y1 === w.y2), `${id} ${p.name} ${what}: diagonal wire`);
      }
    });
  }
  assert.deepEqual(broken, []);
});

test('a move that has to join two nodes is reported', () => {
  const before = divider();
  const after = moveParts(before, [2], -10, 0); // R2 dropped on top of V1
  assert.equal(connectionsChanged(before, after), true);
  assert.equal(connectionsChanged(before, moveParts(before, [2], 1, 0)), false);
});

test('a two-pin part dropped on a wire is inserted in series', () => {
  const before = divider();
  const after = insertPart(before, part('R', 'R3', 5, 8));
  const nodes = (name) => extractNetlist(after).elements.find((e) => e.name === name).nodes;
  assert.notEqual(nodes('R3')[0], nodes('R3')[1]);
});

test('a part placed away from any wire changes nothing else', () => {
  const before = divider();
  assert.deepEqual(insertPart(before, part('R', 'R3', 20, 20)).wires, before.wires);
});

test('a part whose two pins are joined is called out', () => {
  const drawing = { parts: [part('R', 'R1', 4, 0), part('GND', 'G1', 0, 0)], wires: [wire(0, 0, 8, 0)] };
  assert.ok(extractNetlist(drawing).warnings.some((w) => /R1 is shorted/.test(w)));
  assert.ok(!extractNetlist(divider()).warnings.some((w) => /shorted/.test(w)));
});

test('a run of edits to one part is worked out from where it started', () => {
  const before = divider();
  assert.deepEqual(transformPart(before, 1, { turns: 4 }).wires, before.wires);
  assert.deepEqual(transformPart(before, 1, { dx: 0, dy: 0, flip: false }).wires, before.wires);
});
