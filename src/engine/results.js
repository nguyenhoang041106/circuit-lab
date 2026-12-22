import { diode, diodeParams, GMIN } from './devices.js';
import { valueAt } from './waveforms.js';
import { voltage } from './newton.js';

export function nodeVoltages(circuit, x) {
  const v = { 0: 0 };
  circuit.nodeNames.forEach((name, k) => { v[name] = x[k]; });
  return v;
}

/**
 * Current through every element, positive from its first node to its second.
 * For an op-amp it is the current flowing into the output pin.
 * `capacitorCurrent` supplies capacitor currents during a transient run.
 */
export function elementCurrents(circuit, x, { time = 0, capacitorCurrent } = {}) {
  const i = {};
  for (const el of circuit.elements) {
    const vab = () => voltage(x, circuit.row(el.nodes[0])) - voltage(x, circuit.row(el.nodes[1]));
    switch (el.type) {
      case 'R': i[el.name] = vab() / el.value; break;
      case 'C': i[el.name] = capacitorCurrent ? capacitorCurrent(el) : 0; break;
      case 'I': i[el.name] = valueAt(el.wave, time); break;
      case 'D': i[el.name] = diode(vab(), diodeParams(el), GMIN).i; break;
      default: i[el.name] = x[circuit.branchIndex.get(el.name)];
    }
  }
  return i;
}
