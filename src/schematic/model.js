/**
 * The drawing: parts and straight wires on an integer grid.
 *   { parts: [{ type, name, x, y, rot, mirror, props }], wires: [{ x1, y1, x2, y2 }] }
 * (x, y) is the centre of a part; rot counts quarter turns clockwise.
 */
const TWO_PIN = [[-2, 0], [2, 0]];

export const PART_TYPES = {
  R: { label: 'Resistor', prefix: 'R', pins: TWO_PIN, defaults: { value: '1k' } },
  C: { label: 'Capacitor', prefix: 'C', pins: TWO_PIN, defaults: { value: '1u' } },
  L: { label: 'Inductor', prefix: 'L', pins: TWO_PIN, defaults: { value: '10m' } },
  V: { label: 'Voltage source', prefix: 'V', pins: TWO_PIN, defaults: { wave: 'dc', dc: '5' } },
  I: { label: 'Current source', prefix: 'I', pins: TWO_PIN, defaults: { wave: 'dc', dc: '1m' } },
  D: { label: 'Diode', prefix: 'D', pins: TWO_PIN, defaults: { is: '1e-14', n: '1' } },
  OPAMP: { label: 'Op-amp', prefix: 'U', pins: [[-3, 1], [-3, -1], [3, 0]], defaults: { gain: '100k', gbw: '1M', vpos: '15', vneg: '-15' } },
  // Pins in the order collector, base, emitter.
  Q: { label: 'Transistor', prefix: 'Q', pins: [[1, -2], [-2, 0], [1, 2]], defaults: { polarity: 'npn', bf: '100', br: '1', is: '1e-14' } },
  GND: { label: 'Ground', prefix: 'G', pins: [[0, 0]], defaults: {} },
  P: { label: 'Probe', prefix: 'out', pins: [[0, 0]], defaults: {} },
};

/** Turns an offset by `rot` quarter turns, after an optional top-to-bottom mirror. */
export function turn([px, py], rot = 0, mirror = false) {
  let x = px;
  let y = mirror ? -py : py;
  for (let k = 0; k < ((rot % 4) + 4) % 4; k++) [x, y] = [-y, x];
  return [x + 0, y + 0];
}

export function pinsOf(part) {
  return PART_TYPES[part.type].pins.map((offset) => {
    const [dx, dy] = turn(offset, part.rot, part.mirror);
    return [part.x + dx, part.y + dy];
  });
}

export const emptySchematic = () => ({ parts: [], wires: [] });

export function nextName(schematic, type) {
  const { prefix } = PART_TYPES[type];
  const used = new Set(schematic.parts.map((p) => p.name));
  if (type === 'P' && !used.has(prefix)) return prefix;
  for (let k = 1; ; k++) if (!used.has(`${prefix}${k}`)) return `${prefix}${k}`;
}

export const NAME_PATTERN = /^[A-Za-z0-9_+\-]{1,16}$/;

const CHOICES = { wave: ['dc', 'sine', 'pulse', 'step'], polarity: ['npn', 'pnp'] };

export const serialize = (schematic) => JSON.stringify(schematic);

/** Reads a saved drawing. Files and share links are untrusted, so every field is checked. */
export function deserialize(text) {
  const data = JSON.parse(text);
  const fail = (what) => { throw new Error(`This is not a Circuit Lab drawing (${what}).`); };
  if (!data || !Array.isArray(data.parts) || !Array.isArray(data.wires)) fail('no parts or wires');
  if (data.parts.length > 500 || data.wires.length > 2000) fail('too large');
  const coordinate = (v) => (Number.isInteger(v) && Math.abs(v) <= 10000 ? v : fail('bad coordinate'));
  const names = new Set();
  const parts = data.parts.map((p) => {
    if (!p || !Object.hasOwn(PART_TYPES, p.type)) fail('unknown part');
    // "0" is ground: a probe or part may not take it.
    if (typeof p.name !== 'string' || !NAME_PATTERN.test(p.name) || p.name === '0') fail('bad part name');
    // Probes may share a name on purpose: that joins their nets.
    if (p.type !== 'P') {
      if (names.has(p.name)) fail('two parts with one name');
      names.add(p.name);
    }
    const props = {};
    for (const [key, value] of Object.entries(p.props ?? {})) {
      if (!/^[A-Za-z0-9]{1,16}$/.test(key) || typeof value !== 'string' || value.length > 32) fail('bad setting');
      if (Object.hasOwn(CHOICES, key) && !CHOICES[key].includes(value)) fail('bad setting');
      props[key] = value;
    }
    return { type: p.type, name: p.name, x: coordinate(p.x), y: coordinate(p.y), rot: [0, 1, 2, 3].includes(p.rot) ? p.rot : 0, mirror: p.mirror === true, props };
  });
  const wires = data.wires.map((w) => ({ x1: coordinate(w?.x1), y1: coordinate(w?.y1), x2: coordinate(w?.x2), y2: coordinate(w?.y2) }));
  return { parts, wires };
}
