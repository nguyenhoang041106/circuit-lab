import { compile } from './circuit.js';
import { opampParams, diodeParams, bjtParams } from './devices.js';

/**
 * Writes a circuit as a SPICE netlist that ngspice can run. Used by the
 * "Export netlist" button and by the cross-check tests.
 *
 * Returns { lines, node(name), element(name) }, where node() and element() map
 * our names to the names used in the netlist.
 */
export function toSpice(elements) {
  compile(elements);
  const nodeNames = new Map([['0', '0']]);
  const elementNames = new Map();
  // ngspice reads "gnd" as another name for ground.
  const taken = new Set(['0', 'gnd']);
  // SPICE ignores case and dislikes punctuation, so names are cleaned and kept unique.
  const unique = (wanted) => {
    const base = wanted.toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'n';
    let name = base;
    for (let k = 2; taken.has(name); k++) name = `${base}_${k}`;
    taken.add(name);
    return name;
  };
  const node = (name) => {
    if (!nodeNames.has(name)) nodeNames.set(name, unique(/^[0-9]/.test(name) ? `n${name}` : name));
    return nodeNames.get(name);
  };
  const element = (el, letter) => {
    const wanted = el.name.toUpperCase().startsWith(letter) ? el.name : `${letter}${el.name}`;
    const name = unique(wanted);
    elementNames.set(el.name, name);
    return name;
  };
  const num = (x) => Number(x).toPrecision(12).replace(/\.?0+(e|$)/, '$1');

  const lines = [];
  const models = new Map();
  for (const el of elements) {
    const [a, b, third] = el.nodes.map(node);
    switch (el.type) {
      case 'R': case 'C': case 'L': {
        const ic = el.type !== 'R' && el.ic !== undefined ? ` ic=${num(el.ic)}` : '';
        lines.push(`${element(el, el.type)} ${a} ${b} ${num(el.value)}${ic}`);
        break;
      }
      case 'V': case 'I':
        lines.push(`${element(el, el.type)} ${a} ${b} ${sourceSpec(el, num)}`);
        break;
      case 'D': {
        const { is, n } = diodeParams(el);
        const key = `IS=${num(is)} N=${num(n)}`;
        const spec = `D(${key})`;
        if (!models.has(spec)) models.set(spec, `mod${models.size + 1}`);
        lines.push(`${element(el, 'D')} ${a} ${b} ${models.get(spec)}`);
        break;
      }
      case 'Q': {
        const { is, bf, br, sign } = bjtParams(el);
        const key = `${sign > 0 ? 'NPN' : 'PNP'}(IS=${num(is)} BF=${num(bf)} BR=${num(br)})`;
        if (!models.has(key)) models.set(key, `mod${models.size + 1}`);
        lines.push(`${element(el, 'Q')} ${a} ${b} ${third} ${models.get(key)}`);
        break;
      }
      case 'OPAMP': {
        const out = node(el.nodes[2]);
        const { gain, mid, vpos, vneg, tau } = opampParams(el);
        const name = element(el, 'B');
        const drive = `${num(mid)} + ${num(gain)}*(v(${a})-v(${b}))`;
        if (!tau) {
          lines.push(`${name} ${out} 0 V = min(max(${drive}, ${num(vneg)}), ${num(vpos)})`);
          break;
        }
        // One pole as a 1 kohm resistor and a capacitor, with the capacitor held inside the rails.
        const x = unique(`${name}_x`);
        lines.push(`${name}_i 0 ${x} I = (${drive})/1000 - 1e6*max(v(${x})-(${num(vpos)}), 0) - 1e6*min(v(${x})-(${num(vneg)}), 0)`);
        lines.push(`R${name}_x ${x} 0 1000`);
        lines.push(`C${name}_x ${x} 0 ${num(tau / 1000)}`);
        lines.push(`${name} ${out} 0 V = v(${x})`);
        break;
      }
    }
  }
  for (const [spec, name] of models) lines.push(`.model ${name} ${spec}`);
  return { lines, node: (name) => nodeNames.get(name), element: (name) => elementNames.get(name) };
}

function sourceSpec(el, num) {
  const wave = el.wave ?? { type: 'dc', value: 0 };
  const parts = [];
  if (wave.type === 'dc') parts.push(`DC ${num(wave.value ?? 0)}`);
  if (wave.type === 'sine') {
    const { offset = 0, amplitude = 1, freq = 1000, delay = 0, phase = 0 } = wave;
    parts.push(`SIN(${[offset, amplitude, freq, delay, 0, phase].map(num).join(' ')})`);
  }
  if (wave.type === 'pulse') {
    const { v1 = 0, v2 = 1, delay = 0, width = 0.5e-3, period = 1e-3 } = wave;
    const edges = [Math.max(wave.rise ?? 0, 1e-9), Math.max(wave.fall ?? 0, 1e-9)];
    parts.push(`PULSE(${[v1, v2, delay, ...edges, width, period].map(num).join(' ')})`);
  }
  if (wave.type === 'step') {
    const { v1 = 0, v2 = 1, time = 0 } = wave;
    const end = time + Math.max(wave.rise ?? 0, 1e-9);
    parts.push(time > 0 ? `PWL(0 ${num(v1)} ${num(time)} ${num(v1)} ${num(end)} ${num(v2)})`
      : `PWL(0 ${num(v1)} ${num(end)} ${num(v2)})`);
  }
  if (el.ac?.mag > 0) parts.push(`AC ${num(el.ac.mag)} ${num(el.ac.phase ?? 0)}`);
  return parts.join(' ');
}
