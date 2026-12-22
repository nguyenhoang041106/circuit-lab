// Seeded random circuits, so that a failing case can be reproduced by its number.
import { R, C, L, V, I, D, U } from '../helpers.js';

export function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A connected network: a tree of resistors gives every node a path to ground,
 * then random extra parts are added between random nodes. Voltage sources and
 * inductors get a series resistor so no undefined loops can form.
 */
export function randomCircuit(seed, { reactive = false, diodes = true, opamps = true, transistors = false, wave } = {}) {
  const rnd = mulberry32(seed);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const log = (lo, hi) => lo * (hi / lo) ** rnd();
  const nodes = ['0'];
  const els = [];
  let id = 0;
  const count = 2 + Math.floor(rnd() * 5);
  for (let k = 1; k <= count; k++) {
    els.push(R(`R${++id}`, `n${k}`, pick(nodes), log(100, 1e5)));
    nodes.push(`n${k}`);
  }
  const two = () => {
    const a = pick(nodes);
    let b = pick(nodes);
    while (b === a) b = pick(nodes);
    return [a, b];
  };
  const series = (make) => {
    const [a, b] = two();
    const mid = `m${++id}`;
    els.push(make(`${id}`, a, mid), R(`R${++id}`, mid, b, log(50, 5000)));
  };
  series((k, a, b) => {
    const source = V(`V${k}`, a, b, -10 + 20 * rnd());
    if (wave) source.wave = wave(rnd);
    source.ac = { mag: 1, phase: 0 };
    return source;
  });
  const extras = 2 + Math.floor(rnd() * 6);
  for (let k = 0; k < extras; k++) {
    const kinds = ['R', 'I', 'V'];
    if (diodes) kinds.push('D', 'D');
    if (reactive) kinds.push('C', 'C', 'L');
    if (transistors) kinds.push('Q', 'Q', 'Q');
    const kind = pick(kinds);
    if (kind === 'R') els.push(R(`R${++id}`, ...two(), log(100, 1e5)));
    if (kind === 'I') els.push(I(`I${++id}`, ...two(), -2e-3 + 4e-3 * rnd()));
    if (kind === 'V') series((n, a, b) => V(`V${n}`, a, b, -5 + 10 * rnd()));
    if (kind === 'D') els.push(D(`D${++id}`, ...two()));
    if (kind === 'Q') {
      // Collector, base (through a resistor) and emitter on random nodes.
      const [c, e] = two();
      const base = `b${++id}`;
      els.push({ type: 'Q', name: `Q${id}`, nodes: [c, base, e], polarity: pick(['npn', 'pnp']), is: 1e-14, bf: log(20, 400), br: log(0.5, 5) },
        R(`R${++id}`, base, pick(nodes), log(1e3, 1e5)));
    }
    if (kind === 'C') els.push(C(`C${++id}`, ...two(), log(1e-8, 1e-6)));
    if (kind === 'L') series((n, a, b) => L(`L${n}`, a, b, log(1e-3, 0.1)));
  }
  if (opamps && rnd() < 0.4) {
    const input = pick(nodes.slice(1));
    const n = `v${++id}`, out = `o${++id}`;
    els.push(U(`U${++id}`, '0', n, out), R(`R${++id}`, input, n, log(1e4, 1e5)), R(`R${++id}`, n, out, log(1e3, 1e5)),
      R(`R${++id}`, out, '0', 1e4));
  }
  return els;
}
