import { PART_TYPES, pinsOf } from './model.js';
import { parseValue } from './units.js';
import { SimulationError } from '../engine/errors.js';

const key = (x, y) => `${x},${y}`;

/** True when point p lies on the segment between its ends, ends excluded. */
export function onSegment([px, py], { x1, y1, x2, y2 }) {
  if ((x2 - x1) * (py - y1) !== (y2 - y1) * (px - x1)) return false;
  const dot = (px - x1) * (x2 - x1) + (py - y1) * (y2 - y1);
  return dot > 0 && dot < (x2 - x1) ** 2 + (y2 - y1) ** 2;
}

/**
 * The purely electrical part of a drawing: which pin and wire-end points are
 * joined, by wires, by touching, or by sharing ground or a probe name.
 */
export function joinNets({ parts, wires }) {
  const parent = new Map();
  const find = (a) => {
    if (!parent.has(a)) parent.set(a, a);
    while (parent.get(a) !== a) {
      parent.set(a, parent.get(parent.get(a)));
      a = parent.get(a);
    }
    return a;
  };
  const join = (a, b) => parent.set(find(a), find(b));

  const points = new Map();
  const addPoint = (x, y) => { points.set(key(x, y), [x, y]); find(key(x, y)); };
  const pinCount = new Map();
  for (const part of parts) {
    for (const [x, y] of pinsOf(part)) {
      addPoint(x, y);
      pinCount.set(key(x, y), (pinCount.get(key(x, y)) ?? 0) + 1);
    }
  }
  const wireEnds = new Set();
  for (const w of wires) {
    addPoint(w.x1, w.y1);
    addPoint(w.x2, w.y2);
    wireEnds.add(key(w.x1, w.y1)).add(key(w.x2, w.y2));
    join(key(w.x1, w.y1), key(w.x2, w.y2));
  }
  // A pin or wire end resting on the middle of a wire is a connection.
  const touched = new Set();
  for (const [k, point] of points) {
    for (const w of wires) {
      if (onSegment(point, w)) {
        join(k, key(w.x1, w.y1));
        touched.add(k);
      }
    }
  }

  const grounds = parts.filter((p) => p.type === 'GND');
  for (const g of grounds) join(key(...pinsOf(g)[0]), key(...pinsOf(grounds[0])[0]));
  const firstOfName = new Map();
  for (const probe of parts) {
    if (probe.type !== 'P') continue;
    const k = key(...pinsOf(probe)[0]);
    if (firstOfName.has(probe.name)) join(k, firstOfName.get(probe.name));
    else firstOfName.set(probe.name, k);
  }
  return { find, points, pinCount, wireEnds, touched, grounds, firstOfName };
}

/**
 * Works out which pins are electrically the same point.
 * Returns { elements, probes, warnings, nodeAt(x, y) }.
 */
export function extractNetlist({ parts, wires }) {
  const { find, points, pinCount, wireEnds, touched, grounds, firstOfName } = joinNets({ parts, wires });

  const names = new Map(); // net root -> node name
  if (grounds.length) names.set(find(key(...pinsOf(grounds[0])[0])), '0');
  const probeNames = [];
  for (const [name, k] of firstOfName) {
    const root = find(k);
    if (!names.has(root)) names.set(root, name);
    if (names.get(root) !== '0') probeNames.push(names.get(root));
  }
  // Remaining nets are numbered in reading order.
  let next = 1;
  const used = new Set(names.values());
  const ordered = [...points.entries()].sort(([, a], [, b]) => a[1] - b[1] || a[0] - b[0]);
  for (const [k] of ordered) {
    const root = find(k);
    if (names.has(root)) continue;
    while (used.has(`n${next}`)) next++;
    names.set(root, `n${next}`);
    used.add(`n${next}`);
  }
  const nodeAt = (x, y) => (points.has(key(x, y)) ? names.get(find(key(x, y))) : undefined);

  const warnings = [];
  const elements = [];
  const netPins = new Map();
  for (const part of parts) {
    for (const pin of pinsOf(part)) netPins.set(nodeAt(...pin), (netPins.get(nodeAt(...pin)) ?? 0) + 1);
  }
  for (const part of parts) {
    if (part.type === 'GND' || part.type === 'P') continue;
    const pins = pinsOf(part);
    const loose = pins.some((pin) => {
      const k = key(...pin);
      return !wireEnds.has(k) && !touched.has(k) && pinCount.get(k) === 1 && netPins.get(nodeAt(...pin)) === 1;
    });
    if (loose) warnings.push(`${part.name} has a pin that is not connected to anything.`);
    else if (pins.every((pin) => nodeAt(...pin) === nodeAt(...pins[0]))) {
      warnings.push(`${part.name} is shorted: all its pins are connected to the same point.`);
    }
    elements.push(toElement(part, pins.map((pin) => nodeAt(...pin))));
  }
  return { elements, probes: [...new Set(probeNames)], warnings, nodeAt };
}

function toElement(part, nodes) {
  const props = { ...PART_TYPES[part.type].defaults, ...part.props };
  const number = (name, fallback) => {
    const text = props[name];
    if (text === undefined || text === '') return fallback;
    const value = parseValue(text);
    if (Number.isNaN(value)) throw new SimulationError(`${part.name}: "${text}" is not a number I can read.`, [part.name]);
    return value;
  };
  const element = { type: part.type, name: part.name, nodes };
  switch (part.type) {
    case 'R':
      element.value = number('value');
      break;
    case 'C':
    case 'L':
      element.value = number('value');
      element.ic = number('ic', undefined);
      break;
    case 'V':
    case 'I': {
      if (props.wave === 'sine') {
        element.wave = { type: 'sine', offset: number('offset', 0), amplitude: number('amplitude', 1), freq: number('freq', 1000), delay: number('delay', 0), phase: number('phase', 0) };
      } else if (props.wave === 'pulse') {
        element.wave = { type: 'pulse', v1: number('v1', 0), v2: number('v2', 5), delay: number('delay', 0), rise: number('rise', 1e-6), fall: number('fall', 1e-6), width: number('width', 0.5e-3), period: number('period', 1e-3) };
      } else if (props.wave === 'step') {
        element.wave = { type: 'step', v1: number('v1', 0), v2: number('v2', 5), time: number('time', 0), rise: number('rise', 1e-9) };
      } else {
        element.wave = { type: 'dc', value: number('dc', 0) };
      }
      const mag = number('acMag', 0);
      if (mag > 0) element.ac = { mag, phase: number('acPhase', 0) };
      break;
    }
    case 'D':
      element.is = number('is', 1e-14);
      element.n = number('n', 1);
      if (!(element.is > 0 && element.n > 0)) throw new SimulationError(`${part.name}: Is and n must be greater than zero.`, [part.name]);
      break;
    case 'Q':
      element.polarity = props.polarity === 'pnp' ? 'pnp' : 'npn';
      element.is = number('is', 1e-14);
      element.bf = number('bf', 100);
      element.br = number('br', 1);
      if (!(element.is > 0 && element.bf > 0 && element.br > 0)) throw new SimulationError(`${part.name}: beta and Is must be greater than zero.`, [part.name]);
      break;
    case 'OPAMP':
      element.gain = number('gain', 1e5);
      element.gbw = number('gbw', 1e6);
      element.vpos = number('vpos', 15);
      element.vneg = number('vneg', -15);
      if (!(element.gain > 0 && element.gbw >= 0 && element.vpos > element.vneg)) {
        throw new SimulationError(`${part.name}: gain must be positive and the upper rail above the lower rail.`, [part.name]);
      }
      break;
  }
  return element;
}
