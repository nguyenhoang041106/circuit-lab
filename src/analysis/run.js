/** Connects the drawing to the solver and shapes the answers for display. */
import { extractNetlist } from '../schematic/netlist.js';
import { solveDC, operatingPoint } from '../engine/dc.js';
import { solveTransient } from '../engine/tran.js';
import { solveAC, logSpace } from '../engine/ac.js';
import { compile, checkVoltageLoops } from '../engine/circuit.js';
import { assemble } from '../engine/newton.js';
import { SimulationError } from '../engine/errors.js';

const shownNodes = (net) => (net.probes.length ? net.probes : [...new Set(net.elements.flatMap((e) => e.nodes))].filter((n) => n !== '0').sort());

/**
 * settings: { type: 'dc' } | { type: 'tran', tstop, start } |
 *           { type: 'ac', start, stop, perDecade } | { type: 'sweep', source, from, to, points }
 * Returns { type, x, xUnit, xLabel, series: [{ name, unit, values, kind }], notes, net, dc }.
 * `kind` is 'node' for node voltages and 'element' for part currents.
 */
export function runAnalysis(schematic, settings) {
  const net = extractNetlist(schematic);
  const notes = [...net.warnings];
  const elements = net.elements;
  const nodes = shownNodes(net);
  const node = (name, values, unit = 'V') => ({ name: `v(${name})`, unit, values, kind: 'node', node: name });
  const current = (name, values, unit = 'A') => ({ name: `i(${name})`, unit, values, kind: 'element', element: name });

  if (settings.type === 'dc') {
    const r = solveDC(elements);
    return {
      type: 'dc', x: [0], xUnit: '', xLabel: '', net, dc: r, notes: [...notes, ...r.warnings],
      series: [...nodes.map((n) => node(n, [r.v[n]])), ...elements.map((e) => current(e.name, [r.i[e.name]]))],
    };
  }
  if (settings.type === 'tran') {
    const r = solveTransient(elements, { tstop: settings.tstop, start: settings.start ?? 'zero' });
    return {
      type: 'tran', x: r.t, xUnit: 's', xLabel: 'Time', net, notes: [...notes, ...r.warnings],
      series: [...nodes.map((n) => node(n, r.v[n])), ...elements.map((e) => current(e.name, r.i[e.name]))],
    };
  }
  if (settings.type === 'sweep') {
    const index = elements.findIndex((e) => e.name === settings.source && (e.type === 'V' || e.type === 'I'));
    if (index < 0) throw new SimulationError('Choose a source to sweep.');
    const points = Math.round(settings.points ?? 201);
    if (!(points >= 2 && points <= 2001)) throw new SimulationError('A sweep needs between 2 and 2001 points.');
    if (!Number.isFinite(settings.from) || !Number.isFinite(settings.to)) throw new SimulationError('Enter the start and end of the sweep.');
    const x = Array.from({ length: points }, (_, k) => settings.from + ((settings.to - settings.from) * k) / (points - 1));
    const solutions = x.map((value) => {
      const swept = elements.map((e, i) => (i === index ? { ...e, wave: { type: 'dc', value } } : e));
      return solveDC(swept);
    });
    return {
      type: 'sweep', x, xUnit: elements[index].type === 'V' ? 'V' : 'A', xLabel: settings.source, net,
      notes: [...notes, ...solutions[0].warnings],
      series: [...nodes.map((n) => node(n, solutions.map((s) => s.v[n]))),
        ...elements.map((e) => current(e.name, solutions.map((s) => s.i[e.name])))],
    };
  }
  if (settings.type === 'ac') {
    let driven = elements;
    let input = elements.find((e) => (e.type === 'V' || e.type === 'I') && e.ac?.mag > 0);
    let reference = input?.ac.mag;
    if (!input) {
      // A source with a changing waveform is the signal; a DC source is likely the supply.
      const sources = elements.filter((e) => e.type === 'V' || e.type === 'I');
      input = sources.find((e) => e.wave.type !== 'dc') ?? sources.find((e) => e.type === 'V') ?? sources[0];
      if (!input) throw new SimulationError('Add a voltage or current source to drive the circuit.');
      driven = elements.map((e) => (e === input ? { ...e, ac: { mag: 1, phase: 0 } } : e));
      reference = 1;
      notes.push(`No source had an AC amplitude, so ${input.name} is used as the input.`);
    }
    const { start, stop, perDecade = 40 } = settings;
    if (!(start > 0 && stop > start)) throw new SimulationError('The frequency range must start above zero and end higher than it starts.');
    if (!(perDecade >= 1 && Math.log10(stop / start) * perDecade <= 5000)) throw new SimulationError('Too many frequency points. Use fewer points per decade.');
    const r = solveAC(driven, { frequencies: logSpace(start, stop, perDecade) });
    const series = [];
    for (const n of nodes) {
      const { re, im } = r.v[n];
      // -400 dB stands in for "nothing at all", so the values stay finite.
      series.push(node(n, re.map((a, k) => Math.max(-400, 20 * Math.log10(Math.hypot(a, im[k]) / reference))), 'dB'));
      series.push(node(n, unwrap(re.map((a, k) => (Math.atan2(im[k], a) * 180) / Math.PI)), '°'));
    }
    return { type: 'ac', x: r.f, xUnit: 'Hz', xLabel: 'Frequency', logX: true, net, notes: [...notes, ...r.warnings], series };
  }
  throw new SimulationError('Unknown analysis.');
}

/** Removes the artificial 360 degree jumps from a phase curve. */
function unwrap(degrees) {
  let offset = 0;
  return degrees.map((value, k) => {
    if (k > 0) {
      const jump = value - degrees[k - 1];
      if (jump > 180) offset -= 360;
      else if (jump < -180) offset += 360;
    }
    return value + offset;
  });
}

/** Frequencies where a magnitude curve (in dB) crosses 3.01 dB below its peak. */
export function halfPowerPoints(f, db) {
  const level = Math.max(...db) - 10 * Math.log10(2);
  const found = [];
  for (let k = 1; k < f.length; k++) {
    if ((db[k - 1] - level) * (db[k] - level) < 0) {
      const share = (level - db[k - 1]) / (db[k] - db[k - 1]);
      found.push(f[k - 1] * (f[k] / f[k - 1]) ** share);
    }
  }
  return found;
}

/** A stop time that shows something: a few periods of the source, or several time constants. */
export function suggestStopTime(schematic) {
  let elements;
  try { elements = extractNetlist(schematic).elements; } catch { return 0.01; }
  const periods = elements.flatMap((e) => {
    if (e.wave?.type === 'sine' && e.wave.freq > 0) return [1 / e.wave.freq];
    if (e.wave?.type === 'pulse' && e.wave.period > 0) return [e.wave.period];
    return [];
  });
  const round = (t) => Number(t.toPrecision(2));
  if (periods.length) return round(5 * Math.max(...periods));
  const r = elements.filter((e) => e.type === 'R').map((e) => e.value);
  const typical = r.length ? Math.exp(r.reduce((s, v) => s + Math.log(v), 0) / r.length) : 1000;
  const constants = elements.flatMap((e) => (e.type === 'C' ? [typical * e.value] : e.type === 'L' ? [e.value / typical] : []));
  const lc = elements.filter((e) => e.type === 'L').flatMap((l) => elements.filter((e) => e.type === 'C').map((c) => 2 * Math.PI * Math.sqrt(l.value * c.value)));
  const longest = Math.max(0, ...constants.map((c) => 8 * c), ...lc.map((p) => 10 * p));
  return longest > 0 ? round(longest) : 0.01;
}

/** The linear system A x = z at the DC operating point, with a label for every row and unknown. */
export function describeSystem(elements) {
  const circuit = compile(elements);
  checkVoltageLoops(circuit, ['V', 'L', 'OPAMP']);
  const solved = operatingPoint(circuit, { time: 0 });
  const { A, z, n } = assemble(circuit, { time: 0 }, solved.state);
  const branches = [...circuit.branchIndex.keys()];
  return {
    unknowns: [...circuit.nodeNames.map((name) => `v(${name})`), ...branches.map((name) => `i(${name})`)],
    rows: [...circuit.nodeNames.map((name) => `current balance at ${name}`), ...branches.map((name) => `equation of ${name}`)],
    A: Array.from({ length: n }, (_, i) => Array.from(A.slice(i * n, (i + 1) * n))),
    z: Array.from(z),
    x: Array.from(solved.x),
    linearised: elements.some((e) => e.type === 'D' || e.type === 'OPAMP' || e.type === 'Q'),
  };
}
