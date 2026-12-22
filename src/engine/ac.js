import { compile, checkVoltageLoops } from './circuit.js';
import { operatingPoint, floatingWarnings } from './dc.js';
import { nodeVoltages, elementCurrents } from './results.js';
import { addConductance, addBranch, voltage, stampTransistor, junctionVoltages } from './newton.js';
import { diode, diodeParams, opampParams, opampRegion, bjtParams, NO_POLE, GMIN } from './devices.js';
import { solveComplex } from './linalg.js';
import { SimulationError } from './errors.js';

/** Logarithmically spaced frequencies from start to stop, `perDecade` per factor of ten. */
export function logSpace(start, stop, perDecade) {
  const count = Math.round(Math.log10(stop / start) * perDecade);
  return Array.from({ length: count + 1 }, (_, k) => start * (stop / start) ** (k / Math.max(count, 1)));
}

/**
 * Small-signal frequency response. The circuit is first solved at DC, every
 * nonlinear part is replaced by its slope there, and the linear circuit is then
 * solved once per frequency with complex numbers.
 */
export function solveAC(elements, { frequencies }) {
  const circuit = compile(elements);
  checkVoltageLoops(circuit, ['V', 'L', 'OPAMP']);
  if (!circuit.elements.some((el) => (el.type === 'V' || el.type === 'I') && el.ac?.mag > 0)) {
    throw new SimulationError('No source has an AC amplitude. Set "AC amplitude" on the input source.');
  }
  if (!frequencies.length || frequencies.some((f) => !(f > 0))) {
    throw new SimulationError('Frequencies must be greater than zero.');
  }
  const solved = operatingPoint(circuit, { time: 0 });
  const n = circuit.size;

  // The parts of the matrix that do not depend on frequency.
  const G = new Float64Array(n * n);
  const zr = new Float64Array(n), zi = new Float64Array(n);
  // Entries that are multiplied by j*omega.
  const B = new Float64Array(n * n);
  for (let k = 0; k < circuit.nodeNames.length; k++) G[k * n + k] += GMIN;

  for (const el of circuit.elements) {
    const a = circuit.row(el.nodes[0]);
    const b = circuit.row(el.nodes[1]);
    const row = circuit.branchIndex.get(el.name);
    const phasor = () => {
      const rad = ((el.ac?.phase ?? 0) * Math.PI) / 180;
      return [(el.ac?.mag ?? 0) * Math.cos(rad), (el.ac?.mag ?? 0) * Math.sin(rad)];
    };
    switch (el.type) {
      case 'R': addConductance(G, n, a, b, 1 / el.value); break;
      case 'C': addConductance(B, n, a, b, el.value); break;
      case 'L':
        addBranch(G, n, a, b, row);
        B[row * n + row] -= el.value;
        break;
      case 'V': {
        addBranch(G, n, a, b, row);
        [zr[row], zi[row]] = phasor();
        break;
      }
      case 'I': {
        const [re, im] = phasor();
        if (a >= 0) { zr[a] -= re; zi[a] -= im; }
        if (b >= 0) { zr[b] += re; zi[b] += im; }
        break;
      }
      case 'D': {
        const v = voltage(solved.x, a) - voltage(solved.x, b);
        addConductance(G, n, a, b, diode(v, diodeParams(el), GMIN).g);
        break;
      }
      case 'Q':
        stampTransistor(G, null, n, el.nodes.map((node) => circuit.row(node)), bjtParams(el), junctionVoltages(circuit, el, solved.x), GMIN);
        break;
      case 'OPAMP': {
        const out = circuit.row(el.nodes[2]);
        const params = opampParams(el);
        const saturated = opampRegion(solved.state.get(el.name), params, NO_POLE) !== 0;
        if (out >= 0) { G[out * n + row] += 1; G[row * n + out] += 1; }
        if (!saturated) {
          if (out >= 0) B[row * n + out] += params.tau;
          if (a >= 0) G[row * n + a] -= params.gain;
          if (b >= 0) G[row * n + b] += params.gain;
        }
        break;
      }
    }
  }

  const v = Object.fromEntries(['0', ...circuit.nodeNames].map((name) => [name, { re: [], im: [] }]));
  const branch = Object.fromEntries([...circuit.branchIndex.keys()].map((name) => [name, { re: [], im: [] }]));
  for (const f of frequencies) {
    const omega = 2 * Math.PI * f;
    const Ai = B.map((value) => value * omega);
    const x = solveComplex(G.slice(), Ai, zr.slice(), zi.slice(), n);
    if (!x) throw new SimulationError(`The circuit has no unique solution at ${f} Hz.`);
    v['0'].re.push(0);
    v['0'].im.push(0);
    circuit.nodeNames.forEach((name, k) => { v[name].re.push(x.re[k]); v[name].im.push(x.im[k]); });
    for (const [name, k] of circuit.branchIndex) { branch[name].re.push(x.re[k]); branch[name].im.push(x.im[k]); }
  }
  return {
    f: [...frequencies],
    v,
    i: branch,
    op: { v: nodeVoltages(circuit, solved.x), i: elementCurrents(circuit, solved.x) },
    warnings: floatingWarnings(circuit),
  };
}
