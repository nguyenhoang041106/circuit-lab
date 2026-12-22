/** Editing operations. Each returns a new drawing and leaves the old one untouched, so undo is just keeping it. */
import { pinsOf } from './model.js';

const same = (ax, ay, bx, by) => ax === bx && ay === by;

export function routeWire([ax, ay], [bx, by], horizontalFirst = true) {
  const corner = horizontalFirst ? [bx, ay] : [ax, by];
  const runs = [
    { x1: ax, y1: ay, x2: corner[0], y2: corner[1] },
    { x1: corner[0], y1: corner[1], x2: bx, y2: by },
  ];
  return runs.filter((w) => !same(w.x1, w.y1, w.x2, w.y2));
}

export function tidyWires(wires) {
  const seen = new Set();
  return wires.filter((w) => {
    if (same(w.x1, w.y1, w.x2, w.y2)) return false;
    const a = `${w.x1},${w.y1}`, b = `${w.x2},${w.y2}`;
    const id = a < b ? `${a};${b}` : `${b};${a}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Applies a change to some parts and keeps their connections: a wire end that
 * sat on a moved pin follows it, and pins that touched another part directly
 * get a wire.
 */
function changeParts(schematic, indices, change) {
  const chosen = new Set(indices);
  const parts = schematic.parts.map((p, i) => (chosen.has(i) ? change(p) : p));
  const moves = new Map(); // old pin position -> new pin position
  const added = [];
  const fixedPins = new Set(schematic.parts.flatMap((p, i) => (chosen.has(i) ? [] : pinsOf(p).map(String))));
  for (const i of chosen) {
    const from = pinsOf(schematic.parts[i]);
    pinsOf(parts[i]).forEach((to, k) => {
      if (String(to) === String(from[k])) return;
      if (fixedPins.has(String(from[k]))) added.push(...routeWire(from[k], to));
      else moves.set(String(from[k]), to);
    });
  }
  const wires = schematic.wires.flatMap((w) => {
    const a = moves.get(String([w.x1, w.y1]));
    const b = moves.get(String([w.x2, w.y2]));
    if (!a && !b) return [w];
    const start = a ?? [w.x1, w.y1];
    const end = b ?? [w.x2, w.y2];
    // Leave each wire running the way it did where it meets the end that stayed put.
    const horizontal = w.y1 === w.y2;
    return routeWire(start, end, b ? horizontal : !horizontal);
  });
  return { parts, wires: tidyWires([...wires, ...added]) };
}

export const moveParts = (schematic, indices, dx, dy) =>
  changeParts(schematic, indices, (p) => ({ ...p, x: p.x + dx, y: p.y + dy }));

export const rotatePart = (schematic, index) =>
  changeParts(schematic, [index], (p) => ({ ...p, rot: (p.rot + 1) % 4 }));

export const mirrorPart = (schematic, index) =>
  changeParts(schematic, [index], (p) => ({ ...p, mirror: !p.mirror }));

export function removeAt(schematic, { kind, index }) {
  return {
    parts: kind === 'part' ? schematic.parts.filter((_, i) => i !== index) : schematic.parts,
    wires: kind === 'wire' ? schematic.wires.filter((_, i) => i !== index) : schematic.wires,
  };
}
