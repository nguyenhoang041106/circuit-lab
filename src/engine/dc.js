import { compile, checkVoltageLoops, floatingNodes } from './circuit.js';
import { newton, initialDeviceState } from './newton.js';
import { nodeVoltages, elementCurrents } from './results.js';
import { SimulationError } from './errors.js';
import { GMIN } from './devices.js';

/**
 * Finds the DC operating point of a compiled circuit. Tries plain Newton first,
 * then three "homotopy" methods that start from an easier circuit and walk
 * back to the real one. `only` names one of the methods, so tests can reach the
 * fallbacks, which ordinary circuits never need.
 */
export function operatingPoint(circuit, context = {}, guess, { only } = {}) {
  const attempt = (extra, previous) => {
    const state = previous?.state ?? initialDeviceState(circuit);
    const solved = newton(circuit, { ...context, ...extra }, { state, start: previous?.x });
    return solved && { ...solved, state };
  };

  if (guess) {
    const warm = attempt({}, { x: guess.x, state: new Map(guess.state) });
    if (warm) return { ...warm, method: 'newton' };
  }
  const direct = !only && attempt({});
  if (direct) return { ...direct, method: 'newton' };

  const walk = (steps) => {
    let previous;
    for (const step of steps) {
      previous = attempt(step, previous);
      if (!previous) return null;
    }
    return previous;
  };

  const gminSteps = [];
  for (let g = 1e-2; g > GMIN * 1.5; g /= 10) gminSteps.push({ gmin: g, gshunt: g });
  gminSteps.push({});
  const tried = (name) => !only || only === name;
  const byGmin = tried('gmin stepping') && walk(gminSteps);
  if (byGmin) return { ...byGmin, method: 'gmin stepping' };

  const bySource = tried('source stepping') && walk(Array.from({ length: 41 }, (_, k) => ({ sourceScale: k / 40 })));
  if (bySource) return { ...bySource, method: 'source stepping' };

  const byGain = tried('gain stepping') && walk([1, 3, 10, 30, 100, 300, 1e3, 3e3, 1e4, 3e4, 1e5, 3e5, 1e6, Infinity].map((gainCap) => ({ gainCap })));
  if (byGain) return { ...byGain, method: 'gain stepping' };

  throw new SimulationError('No DC solution was found. Check for op-amps with positive feedback or sources that fight each other.');
}

export function floatingWarnings(circuit, options) {
  const floating = floatingNodes(circuit, options);
  return floating.length
    ? [`No DC path to ground from node ${floating.join(', ')}. Its voltage is set by a 1 pS leak and may not mean anything.`]
    : [];
}

export function solveDC(elements, options = {}) {
  const circuit = compile(elements);
  checkVoltageLoops(circuit, ['V', 'L', 'OPAMP']);
  const solution = operatingPoint(circuit, { time: options.time ?? 0 });
  return {
    v: nodeVoltages(circuit, solution.x),
    i: elementCurrents(circuit, solution.x, { time: options.time ?? 0 }),
    method: solution.method,
    iterations: solution.iterations,
    warnings: floatingWarnings(circuit),
  };
}
