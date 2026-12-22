import { solveReal } from './linalg.js';
import { diode, diodeParams, limitJunction, opampParams, opampRegion, limitOpamp, bjt, bjtParams, NO_POLE, GMIN } from './devices.js';
import { valueAt } from './waveforms.js';

const RELTOL = 1e-6;
const VNTOL = 1e-8;
const ABSTOL = 1e-12;
// The most that arithmetic rounding may loosen the current tolerance, in amps.
const MAX_NOISE = 1e-6;

export function addConductance(A, n, a, b, g) {
  if (a >= 0) A[a * n + a] += g;
  if (b >= 0) A[b * n + b] += g;
  if (a >= 0 && b >= 0) { A[a * n + b] -= g; A[b * n + a] -= g; }
}

/** A current `i` that flows from node a to node b through a source. */
export function addCurrent(z, a, b, i) {
  if (a >= 0) z[a] -= i;
  if (b >= 0) z[b] += i;
}

/** Branch current k leaves node a and enters node b; row k reads v(a) - v(b). */
export function addBranch(A, n, a, b, k) {
  if (a >= 0) { A[a * n + k] += 1; A[k * n + a] += 1; }
  if (b >= 0) { A[b * n + k] -= 1; A[k * n + b] -= 1; }
}

export const voltage = (x, row) => (row < 0 ? 0 : x[row]);

/**
 * Stamps a transistor linearised at the junction voltages `at`. Pass z = null to
 * stamp only the slopes (small-signal analysis).
 */
export function stampTransistor(A, z, n, [c, b, e], params, at, gmin) {
  const { sign } = params;
  const q = bjt(at.vbe, at.vbc, params);
  const terminals = [
    [c, q.ic, q.dic],
    [b, q.ib, q.dib],
    [e, -(q.ic + q.ib), [-(q.dic[0] + q.dib[0]), -(q.dic[1] + q.dib[1])]],
  ];
  for (const [row, current, [gbe, gbc]] of terminals) {
    if (row < 0) continue;
    if (b >= 0) A[row * n + b] += gbe + gbc;
    if (e >= 0) A[row * n + e] -= gbe;
    if (c >= 0) A[row * n + c] -= gbc;
    if (z) z[row] -= sign * (current - gbe * at.vbe - gbc * at.vbc);
  }
  // The same small leak across both junctions that diodes get.
  addConductance(A, n, b, e, gmin);
  addConductance(A, n, b, c, gmin);
}

/** Junction voltages of a transistor in the solution x, in the NPN sense. */
export function junctionVoltages(circuit, el, x) {
  const [c, b, e] = el.nodes.map((node) => voltage(x, circuit.row(node)));
  const { sign } = bjtParams(el);
  return { vbe: sign * (b - e), vbc: sign * (b - c) };
}

/**
 * Builds the linearised system about the device voltages in `state`.
 *
 * context:
 *   time          time at which sources are evaluated
 *   sourceScale   1 normally; lowered during source stepping
 *   gmin          conductance across junctions
 *   gshunt        conductance from every node to ground
 *   gainCap       upper limit on op-amp gain, used during gain stepping
 *   reactive      stamps for C, L and the op-amp pole (absent at DC)
 */
export function assemble(circuit, context, state) {
  const n = circuit.size;
  const A = new Float64Array(n * n);
  const z = new Float64Array(n);
  const { time = 0, sourceScale = 1, gmin = GMIN, gshunt = GMIN, gainCap = Infinity, reactive, stray } = context;
  for (let k = 0; k < circuit.nodeNames.length; k++) {
    A[k * n + k] += gshunt;
    // A very small capacitance from every node, only while the time solver asks for it.
    if (stray) {
      A[k * n + k] += stray.g;
      z[k] += stray.g * stray.x[k];
    }
  }

  for (const el of circuit.elements) {
    const a = circuit.row(el.nodes[0]);
    const b = circuit.row(el.nodes[1]);
    const k = circuit.branchIndex.get(el.name);
    switch (el.type) {
      case 'R':
        addConductance(A, n, a, b, 1 / el.value);
        break;
      case 'C':
        reactive?.capacitor(A, z, n, a, b, el);
        break;
      case 'L':
        addBranch(A, n, a, b, k);
        reactive?.inductor(A, z, n, k, el);
        break;
      case 'V':
        addBranch(A, n, a, b, k);
        z[k] += sourceScale * valueAt(el.wave, time);
        break;
      case 'I':
        addCurrent(z, a, b, sourceScale * valueAt(el.wave, time));
        break;
      case 'D': {
        const v = state.get(el.name);
        const { i, g } = diode(v, diodeParams(el), gmin);
        addConductance(A, n, a, b, g);
        addCurrent(z, a, b, i - g * v);
        break;
      }
      case 'Q':
        stampTransistor(A, z, n, el.nodes.map((node) => circuit.row(node)), bjtParams(el), state.get(el.name), gmin);
        break;
      case 'OPAMP': {
        const out = circuit.row(el.nodes[2]);
        const params = opampParams(el);
        params.gain = Math.min(params.gain, gainCap);
        const pole = reactive?.opampPole(el, params) ?? NO_POLE;
        const region = opampRegion(state.get(el.name), params, pole);
        if (out >= 0) A[out * n + k] += 1;
        if (region !== 0) {
          // Saturated: the output is held at a rail, whatever the inputs do.
          if (out >= 0) A[k * n + out] += 1;
          z[k] += sourceScale * (region > 0 ? params.vpos : params.vneg);
        } else {
          // Row k: factor * v_out - gain * (v+ - v-) = mid + history
          if (out >= 0) A[k * n + out] += pole.factor;
          if (a >= 0) A[k * n + a] -= params.gain;
          if (b >= 0) A[k * n + b] += params.gain;
          z[k] += sourceScale * params.mid + pole.rhs;
        }
        break;
      }
    }
  }
  return { A, z, n };
}

export function initialDeviceState(circuit) {
  const state = new Map();
  for (const el of circuit.elements) {
    if (el.type === 'D' || el.type === 'OPAMP') state.set(el.name, 0);
    if (el.type === 'Q') state.set(el.name, { vbe: 0, vbc: 0 });
  }
  return state;
}

/** Moves each device's linearisation point toward the new solution. Returns true if any was held back. */
function limitDevices(circuit, x, state, { gainCap = Infinity, reactive }) {
  let limited = false;
  for (const el of circuit.elements) {
    if (el.type === 'Q') {
      const wanted = junctionVoltages(circuit, el, x);
      const old = state.get(el.name);
      const junction = { is: bjtParams(el).is, n: 1 };
      const next = { vbe: limitJunction(wanted.vbe, old.vbe, junction), vbc: limitJunction(wanted.vbc, old.vbc, junction) };
      if (Math.abs(next.vbe - wanted.vbe) > 1e-6 || Math.abs(next.vbc - wanted.vbc) > 1e-6) limited = true;
      state.set(el.name, next);
      continue;
    }
    if (el.type !== 'D' && el.type !== 'OPAMP') continue;
    const wanted = voltage(x, circuit.row(el.nodes[0])) - voltage(x, circuit.row(el.nodes[1]));
    const old = state.get(el.name);
    let next;
    if (el.type === 'D') {
      next = limitJunction(wanted, old, diodeParams(el));
      if (Math.abs(next - wanted) > 1e-6) limited = true;
    } else {
      const params = opampParams(el);
      params.gain = Math.min(params.gain, gainCap);
      const pole = reactive?.opampPole(el, params) ?? NO_POLE;
      next = limitOpamp(wanted, old, params, pole);
      // A change of region means the equations just solved were not the right ones.
      if (opampRegion(next, params, pole) !== opampRegion(old, params, pole)) limited = true;
    }
    state.set(el.name, next);
  }
  return limited;
}

/**
 * How far rounding alone can move a branch current. It is found from the node
 * equations the branch appears in: a large conductance between nodes at a high
 * voltage (a capacitor over a very short step) leaves only so many digits for
 * the current that is the difference.
 */
function roundingNoise(A, x, n, nodes, k) {
  let largest = 0;
  for (let row = 0; row < nodes; row++) {
    if (A[row * n + k] === 0) continue;
    let size = 0;
    for (let j = 0; j < n; j++) size += Math.abs(A[row * n + j] * x[j]);
    largest = Math.max(largest, size);
  }
  return Math.min(MAX_NOISE, 16 * Number.EPSILON * largest);
}

/**
 * Newton-Raphson iteration. `start` is a previous solution vector and `state`
 * holds the device linearisation points (updated in place).
 * Returns { x, iterations } or null if it did not converge.
 */
export function newton(circuit, context, { state, start, maxIterations = 150 }) {
  const nonlinear = state.size > 0;
  let x = start;
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const { A, z, n } = assemble(circuit, context, state);
    const equations = nonlinear ? A.slice() : null; // the solver overwrites A
    const next = solveReal(A, z, n);
    if (!next) return null;
    if (!nonlinear) return { x: next, iterations: 1 };
    const limited = limitDevices(circuit, next, state, context);
    let settled = !limited && x !== undefined;
    for (let k = 0; settled && k < n; k++) {
      const nodes = circuit.nodeNames.length;
      const change = Math.abs(next[k] - x[k]);
      const allowed = RELTOL * Math.max(Math.abs(next[k]), Math.abs(x[k])) + (k < nodes ? VNTOL : ABSTOL);
      if (change <= allowed) continue;
      if (k < nodes || change > allowed + roundingNoise(equations, next, n, nodes, k)) settled = false;
    }
    x = next;
    if (settled) return { x, iterations: iteration };
  }
  return null;
}
