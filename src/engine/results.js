import { diode, diodeParams, bjt, bjtParams, GMIN } from './devices.js';
import { valueAt } from './waveforms.js';
import { voltage, junctionVoltages } from './newton.js';

export function nodeVoltages(circuit, x) {
  // fromEntries creates real properties even for names such as "__proto__".
  return Object.fromEntries([['0', 0], ...circuit.nodeNames.map((name, k) => [name, x[k]])]);
}

/**
 * Current through every element, positive from its first node to its second.
 * For an op-amp it is the current flowing into the output pin, and for a
 * transistor the current flowing into its collector.
 * `capacitorCurrent` supplies capacitor currents during a transient run.
 */
export function elementCurrents(circuit, x, { time = 0, capacitorCurrent } = {}) {
  return Object.fromEntries(circuit.elements.map((el) => {
    const vab = () => voltage(x, circuit.row(el.nodes[0])) - voltage(x, circuit.row(el.nodes[1]));
    switch (el.type) {
      case 'R': return [el.name, vab() / el.value];
      case 'C': return [el.name, capacitorCurrent ? capacitorCurrent(el) : 0];
      case 'I': return [el.name, valueAt(el.wave, time)];
      case 'D': return [el.name, diode(vab(), diodeParams(el), GMIN).i];
      case 'Q': {
        const params = bjtParams(el);
        const { vbe, vbc } = junctionVoltages(circuit, el, x);
        return [el.name, params.sign * (bjt(vbe, vbc, params).ic - GMIN * vbc)];
      }
      default: return [el.name, x[circuit.branchIndex.get(el.name)]];
    }
  }));
}
