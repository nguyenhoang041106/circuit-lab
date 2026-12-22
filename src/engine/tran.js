import { compile, checkVoltageLoops } from './circuit.js';
import { newton, assemble, initialDeviceState, addConductance, addCurrent, voltage } from './newton.js';
import { solveReal } from './linalg.js';
import { operatingPoint, floatingWarnings } from './dc.js';
import { elementCurrents } from './results.js';
import { opampParams, opampRegion, NO_POLE } from './devices.js';
import { nextBreakpoint } from './waveforms.js';
import { SimulationError } from './errors.js';

const RELTOL = 5e-6;
const VOLT_TOL = 1e-6;
const AMP_TOL = 1e-9;
// How far a node voltage may stray from "carry on in a straight line" before
// the step is shortened, as a fraction of its size.
const BEND = 0.005;
// Added to every node, in farads, only to get through an instantaneous snap
// (an astable or a Schmitt trigger) that has no solution without it. A snap
// takes about C / gm, so it is raised if that is still too quick to resolve.
// It starts far below the smallest real capacitor, where it cannot show.
const STRAY = 1e-12;
const STRAY_MAX = 1e-9;

/**
 * Companion models: over one step of length h, a capacitor or inductor is
 * replaced by a resistance and a source that depend on the previous point.
 * `euler` picks backward Euler (first steps and after corners); otherwise
 * trapezoidal.
 */
function companion(memory, h, euler) {
  const k = euler ? 1 / h : 2 / h;
  return {
    capacitor(A, z, n, a, b, el) {
      const past = memory.get(el.name);
      const g = k * el.value;
      addConductance(A, n, a, b, g);
      addCurrent(z, a, b, -(g * past.v) - (euler ? 0 : past.i));
    },
    inductor(A, z, n, row, el) {
      const past = memory.get(el.name);
      const r = k * el.value;
      A[row * n + row] -= r;
      z[row] += -(r * past.i) - (euler ? 0 : past.v);
    },
    opampPole(el, params) {
      if (!params.tau) return { factor: 1, rhs: 0 };
      const past = memory.get(el.name);
      return {
        factor: 1 + params.tau * k,
        rhs: params.tau * (k * past.v + (euler ? 0 : past.dv)),
      };
    },
  };
}

const across = (circuit, el, x) => voltage(x, circuit.row(el.nodes[0])) - voltage(x, circuit.row(el.nodes[1]));

/** Stored voltages and currents after a step from `memory` to the solution x. */
function advance(circuit, memory, x, h, euler) {
  const k = euler ? 1 / h : 2 / h;
  const next = new Map();
  for (const el of circuit.elements) {
    const past = memory.get(el.name);
    if (el.type === 'C') {
      const v = across(circuit, el, x);
      next.set(el.name, { v, i: k * el.value * (v - past.v) - (euler ? 0 : past.i) });
    } else if (el.type === 'L') {
      next.set(el.name, { v: across(circuit, el, x), i: x[circuit.branchIndex.get(el.name)] });
    } else if (el.type === 'OPAMP') {
      const params = opampParams(el);
      const v = voltage(x, circuit.row(el.nodes[2]));
      const atRail = v >= params.vpos - 1e-9 || v <= params.vneg + 1e-9;
      next.set(el.name, { v, dv: atRail ? 0 : k * (v - past.v) - (euler ? 0 : past.dv) });
    }
  }
  return next;
}

/** The quantities that have memory; their curvature decides the step size. */
function stateVector(circuit, memory) {
  const values = [], floors = [];
  for (const el of circuit.elements) {
    if (el.type === 'C') { values.push(memory.get(el.name).v); floors.push(VOLT_TOL); }
    if (el.type === 'L') { values.push(memory.get(el.name).i); floors.push(AMP_TOL); }
    if (el.type === 'OPAMP' && opampParams(el).tau) { values.push(memory.get(el.name).v); floors.push(VOLT_TOL); }
  }
  return { values, floors };
}

/** Highest-order divided difference of a signal over the given points. */
function dividedDifference(points, index) {
  const d = points.map((p) => p.values[index]);
  for (let order = 1; order < points.length; order++) {
    for (let j = 0; j + order < points.length; j++) d[j] = (d[j + 1] - d[j]) / (points[j + order].t - points[j].t);
  }
  return d[0];
}

/**
 * Local truncation error relative to tolerance. Backward Euler errs by about
 * h^2 x''/2 and trapezoidal by h^3 x'''/12; the derivatives are estimated from
 * the last few accepted points.
 */
function errorRatio(history, candidate, h, euler, peaks, floors) {
  const needed = euler ? 2 : 3;
  if (history.length < needed) return null;
  const points = [...history.slice(-needed), candidate];
  let worst = 0;
  for (let k = 0; k < floors.length; k++) {
    const dd = Math.abs(dividedDifference(points, k));
    const error = euler ? h * h * dd : (h * h * h * dd) / 2;
    const tolerance = RELTOL * Math.max(peaks[k], Math.abs(candidate.values[k])) + floors[k];
    worst = Math.max(worst, error / tolerance);
  }
  return worst;
}

/**
 * The error estimate above only watches capacitors, inductors and op-amp poles.
 * A node that turns a sharp corner through a diode or transistor has none of
 * these, so also measure how far each node voltage is from where the last two
 * points were heading. Returns that distance relative to what is allowed.
 */
function bendRatio(previous, time, x, next, solved, peaks) {
  const reach = (next - time) / (time - previous.t);
  let largest = 0;
  for (const peak of peaks) largest = Math.max(largest, peak);
  let worst = 0;
  for (let k = 0; k < peaks.length; k++) {
    const straight = x[k] + (x[k] - previous.x[k]) * reach;
    const allowed = BEND * Math.max(peaks[k], 0.05 * largest, 1e-3);
    worst = Math.max(worst, Math.abs(solved[k] - straight) / allowed);
  }
  return worst;
}

/**
 * With no bandwidth limit an op-amp with positive feedback also has a balance
 * point between the rails that no real circuit would stay at: nudging its
 * output equation upwards moves the output down. Returns which of the ideal
 * op-amps sit on one.
 */
function balanced(circuit, context, state, ideal) {
  return ideal.flatMap((el, index) => {
    const params = opampParams(el);
    if (opampRegion(state.get(el.name), params, NO_POLE) !== 0) return [];
    const { A, z, n } = assemble(circuit, context, state);
    z.fill(0);
    z[circuit.branchIndex.get(el.name)] = 1;
    const response = solveReal(A, z, n);
    return response !== null && voltage(response, circuit.row(el.nodes[2])) < 0 ? [index] : [];
  });
}

/**
 * Ways to restart the ideal op-amps from their rails, changing as few as will
 * do so that one latched elsewhere in the drawing is left alone. Each is a list
 * of [op-amp, rail].
 */
function reseedings(rails, count) {
  // The other rail for a saturated op-amp; either one otherwise.
  const options = (k) => (rails[k] ? [-rails[k]] : [1, -1]);
  const choose = (from, size) => {
    if (!size) return [[]];
    const found = [];
    for (let k = from; k <= count - size; k++) {
      for (const rest of choose(k + 1, size - 1)) for (const rail of options(k)) found.push([[k, rail], ...rest]);
    }
    return found;
  };
  if (count <= 4) return Array.from({ length: count }, (_, size) => choose(0, size + 1)).flat();
  // Too many for every combination: one at a time, then all together.
  return [...choose(0, 1), ...[1, -1].map((rail) => rails.map((_, k) => [k, rail]))];
}

/**
 * Newton for one instant. If it fails, or settles on an unstable balance, the
 * ideal op-amps are started again from their rails. `state` is updated only on
 * success. Returns the solution vector or null.
 */
function solveInstant(circuit, context, state, start, ideal) {
  let stuck = []; // op-amps the last attempt left balanced
  const attempt = (seeds) => {
    const trial = new Map(state);
    for (const [k, rail] of seeds) trial.set(ideal[k].name, rail);
    const solved = newton(circuit, context, { state: trial, start, maxIterations: 50 });
    if (!solved) return null;
    stuck = balanced(circuit, context, trial, ideal);
    if (stuck.length) return null;
    for (const [name, value] of trial) state.set(name, value);
    return solved.x;
  };
  let found = attempt([]);
  if (found || !ideal.length) return found;
  const rails = ideal.map((el) => opampRegion(state.get(el.name), opampParams(el), NO_POLE));
  // First only the op-amps that are balanced, on the side they were and then the other.
  const these = stuck;
  if (these.length) {
    for (const side of [1, -1]) {
      found = attempt(these.map((k) => [k, side * (rails[k] || 1)]));
      if (found) return found;
    }
  }
  for (const seeds of reseedings(rails, ideal.length)) {
    found = attempt(seeds);
    if (found) return found;
  }
  return null;
}

/** The longest step that still draws the fastest source smoothly. */
function maxStep(circuit, tstop, requested) {
  let h = tstop / 1000;
  for (const el of circuit.elements) {
    const wave = el.wave;
    if (wave?.type === 'sine' && wave.freq > 0) h = Math.min(h, 1 / wave.freq / 60);
    if (wave?.type === 'pulse' && wave.period > 0) h = Math.min(h, wave.period / 20);
  }
  return requested > 0 ? Math.min(h, requested) : h;
}

/**
 * options.tstop      end time in seconds
 * options.start      'op' (begin at the DC operating point, as SPICE does) or
 *                    'zero' (capacitors and inductors begin empty, or at their `ic`)
 * options.maxStep    optional upper limit on the step
 * options.maxPoints  refuse runs longer than this
 */
export function solveTransient(elements, options) {
  const { tstop, start = 'op', maxPoints = 200000 } = options;
  if (!(tstop > 0 && Number.isFinite(tstop))) throw new SimulationError('The stop time must be greater than zero.');
  const circuit = compile(elements);
  checkVoltageLoops(circuit, start === 'op' ? ['V', 'L', 'OPAMP'] : ['V', 'OPAMP']);

  const hmax = maxStep(circuit, tstop, options.maxStep);
  if (tstop / hmax > maxPoints) {
    throw new SimulationError(`This run needs more than ${maxPoints} points. Use a shorter stop time.`);
  }
  const hmin = Math.min(tstop * 1e-12, 1e-12);
  const ideal = circuit.elements.filter((el) => el.type === 'OPAMP' && !opampParams(el).tau);

  // The point at t = 0.
  let memory = new Map();
  for (const el of circuit.elements) {
    if (el.type === 'C') memory.set(el.name, { v: el.ic ?? 0, i: 0 });
    if (el.type === 'L') memory.set(el.name, { i: el.ic ?? 0, v: 0 });
    if (el.type === 'OPAMP') memory.set(el.name, { v: 0, dv: 0 });
  }
  let x, deviceState;
  if (start === 'op') {
    const solved = operatingPoint(circuit, { time: 0 });
    x = solved.x;
    deviceState = solved.state;
    for (const el of circuit.elements) {
      if (el.type === 'C') memory.set(el.name, { v: across(circuit, el, x), i: 0 });
      if (el.type === 'L') memory.set(el.name, { i: x[circuit.branchIndex.get(el.name)], v: 0 });
      if (el.type === 'OPAMP') memory.set(el.name, { v: voltage(x, circuit.row(el.nodes[2])), dv: 0 });
    }
  } else {
    // An instant so short that stored charge and flux cannot change, and no
    // source has begun to move.
    let instant = tstop * 1e-9;
    for (const el of circuit.elements) if (el.wave) instant = Math.min(instant, nextBreakpoint(el.wave, 0) * 1e-6);
    deviceState = initialDeviceState(circuit);
    const first = solveInstant(circuit, { time: 0, reactive: companion(memory, instant, true) }, deviceState, undefined, ideal);
    if (!first) throw new SimulationError('No consistent starting point was found.');
    memory = advance(circuit, memory, first, instant, true);
    // A capacitor across a source charges in that first instant, as an impulse.
    // A second instant gives the finite currents that follow it.
    x = solveInstant(circuit, { time: instant, reactive: companion(memory, instant, true) }, deviceState, first, ideal);
    if (!x) throw new SimulationError('No consistent starting point was found.');
    memory = advance(circuit, memory, x, instant, true);
  }

  const t = [];
  const v = Object.fromEntries(['0', ...circuit.nodeNames].map((name) => [name, []]));
  const i = Object.fromEntries(circuit.elements.map((el) => [el.name, []]));
  const record = (time) => {
    t.push(time);
    v['0'].push(0);
    circuit.nodeNames.forEach((name, k) => v[name].push(x[k]));
    const currents = elementCurrents(circuit, x, { time, capacitorCurrent: (el) => memory.get(el.name).i });
    for (const name of Object.keys(currents)) i[name].push(currents[name]);
  };
  record(0);

  const initial = stateVector(circuit, memory);
  const floors = initial.floors;
  const peaks = initial.values.map(Math.abs);
  let history = [{ t: 0, values: initial.values }];
  let time = 0;
  let h = hmax / 100;
  let sinceCorner = 0;
  let rejected = 0;
  let strayed = 0; // accepted steps that needed the stray capacitance
  const nonlinear = deviceState.size > 0;
  const nodePeaks = circuit.nodeNames.map((_, k) => Math.abs(x[k]));
  let previous = null; // the point before the current one, for bendRatio
  let snapping = false; // true while the stray capacitance is in the circuit
  const smallest = circuit.elements.reduce((c, el) => (el.type === 'C' ? Math.min(c, el.value) : c), Infinity);
  const leastStray = Math.min(STRAY, smallest * 1e-4);
  let capacitance = leastStray;

  while (time < tstop) {
    let corner = tstop;
    for (const el of circuit.elements) if (el.wave) corner = Math.min(corner, nextBreakpoint(el.wave, time));
    // Land exactly on the next corner, without leaving a sliver before it.
    let step = Math.min(h, hmax);
    let landing = false;
    if (time + step >= corner - hmin) { step = corner - time; landing = true; }
    else if (time + 2 * step > corner) step = (corner - time) / 2;

    const next = landing ? corner : time + step;
    const euler = sinceCorner < 2;
    const state = new Map(deviceState);
    const stray = snapping ? { g: capacitance / step, x } : undefined;
    const solved = solveInstant(circuit, { time: next, reactive: companion(memory, step, euler), stray }, state, x, ideal);
    if (!solved) {
      if (!snapping && nonlinear && step < hmax * 1e-6) {
        // Smaller steps do not help: positive feedback makes the circuit jump.
        snapping = true;
        sinceCorner = 0;
        history = history.slice(-1);
        previous = null;
        h = step;
        continue;
      }
      h = step / 4;
      if (h >= hmin) continue;
      if (!snapping || capacitance >= STRAY_MAX) {
        throw new SimulationError(`The solver could not get past t = ${time.toExponential(3)} s.`);
      }
      capacitance *= 10;
      h = step;
      continue;
    }
    const after = advance(circuit, memory, solved, step, euler);
    const candidate = { t: next, values: stateVector(circuit, after).values };
    const ratio = errorRatio(history, candidate, step, euler, peaks, floors);
    const order = euler ? 1 : 2;
    const factor = ratio === null || ratio === 0 ? 2 : 0.9 * ratio ** (-1 / (order + 1));
    if (ratio !== null && ratio > 1 && step > hmax * 1e-6) {
      h = step * Math.max(0.2, factor);
      rejected++;
      continue;
    }

    const bend = nonlinear && previous ? bendRatio(previous, time, x, next, solved, nodePeaks) : 0;
    // A switch that opens in mid-step makes the trapezoidal rule ring from
    // point to point. Take the step again with backward Euler, which does not.
    if (bend > 1 && !euler && step <= hmax * 1e-2) {
      sinceCorner = 0;
      history = history.slice(-1);
      continue;
    }
    // A jump that no step can smooth out is accepted once the step is tiny.
    if (bend > 1 && step > hmax * 1e-3) {
      h = step * Math.max(0.25, 0.9 / Math.sqrt(bend));
      rejected++;
      continue;
    }

    previous = { t: time, x };
    nodePeaks.forEach((peak, k) => { nodePeaks[k] = Math.max(peak, Math.abs(solved[k])); });
    time = next;
    x = solved;
    memory = after;
    deviceState = state;
    record(time);
    if (stray) strayed++;
    history.push(candidate);
    if (history.length > 4) history.shift();
    candidate.values.forEach((value, k) => { peaks[k] = Math.max(peaks[k], Math.abs(value)); });
    sinceCorner++;
    if (snapping && step > hmax * 1e-3) {
      snapping = false;
      capacitance = leastStray;
    }
    h = step * Math.min(2, Math.max(0.2, factor), bend > 0 ? Math.max(0.5, 0.9 / Math.sqrt(bend)) : 2);
    if (landing && time < tstop) {
      // Sources have a kink here: forget the old curve and start gently.
      sinceCorner = 0;
      history = [candidate];
      previous = null;
      h = hmax / 100;
    }
    if (t.length > maxPoints) throw new SimulationError(`This run needs more than ${maxPoints} points. Use a shorter stop time.`);
  }
  return { t, v, i, warnings: floatingWarnings(circuit, { capacitorsConduct: start === 'zero' }), rejected, strayed };
}
