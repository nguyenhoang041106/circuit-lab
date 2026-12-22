import { SimulationError } from './errors.js';

export const GROUND = '0';

const PIN_COUNT = { R: 2, C: 2, L: 2, V: 2, I: 2, D: 2, OPAMP: 3, Q: 3 };

/**
 * Checks a list of elements and numbers the unknowns of the MNA system:
 * first one voltage per non-ground node, then one current per element that
 * fixes a voltage (voltage source, inductor, op-amp output).
 */
export function compile(elements) {
  if (!elements.length) throw new SimulationError('The circuit is empty.');
  const names = new Set();
  const nodeIndex = new Map();
  let grounded = false;
  for (const el of elements) {
    if (!(el.type in PIN_COUNT)) throw new SimulationError(`Unknown element type "${el.type}".`, [el.name]);
    if (names.has(el.name)) throw new SimulationError(`Two elements are both called ${el.name}.`, [el.name]);
    names.add(el.name);
    if (el.nodes?.length !== PIN_COUNT[el.type]) throw new SimulationError(`${el.name} has the wrong number of pins.`, [el.name]);
    if ('RCL'.includes(el.type) && !(el.value > 0 && Number.isFinite(el.value))) {
      throw new SimulationError(`${el.name} needs a value greater than zero.`, [el.name]);
    }
    for (const node of el.nodes) {
      if (node === GROUND) grounded = true;
      else if (!nodeIndex.has(node)) nodeIndex.set(node, nodeIndex.size);
    }
    if (el.type === 'OPAMP') grounded = true;
  }
  if (!grounded) throw new SimulationError('The circuit has no ground. Connect a ground symbol to one node.');

  const nodeNames = [...nodeIndex.keys()];
  const branchIndex = new Map();
  for (const el of elements) {
    if (el.type === 'V' || el.type === 'L' || el.type === 'OPAMP') {
      branchIndex.set(el.name, nodeNames.length + branchIndex.size);
    }
  }
  return {
    elements,
    nodeNames,
    nodeIndex,
    branchIndex,
    size: nodeNames.length + branchIndex.size,
    /** Matrix row of a node, or -1 for ground. */
    row: (node) => (node === GROUND ? -1 : nodeIndex.get(node)),
  };
}

function unionFind() {
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  return { find, join: (a, b) => parent.set(find(a), find(b)) };
}

/**
 * A loop made only of elements that fix a voltage has no unique solution.
 * `types` lists which element types fix a voltage in the current analysis.
 */
export function checkVoltageLoops(circuit, types) {
  const set = unionFind();
  const members = [];
  for (const el of circuit.elements) {
    if (!types.includes(el.type)) continue;
    const [a, b] = el.type === 'OPAMP' ? [el.nodes[2], GROUND] : el.nodes;
    if (set.find(a) === set.find(b)) {
      const others = members.filter(([, x]) => set.find(x) === set.find(a)).map(([name]) => name);
      throw new SimulationError(
        `${el.name} closes a loop of voltage-fixing parts (${[...others, el.name].join(', ')}), so the current in it is undefined. Add a small series resistance.`,
        [el.name, ...others],
      );
    }
    set.join(a, b);
    members.push([el.name, a]);
  }
}

/** Nodes with no path to ground through anything that conducts direct current. */
export function floatingNodes(circuit, { capacitorsConduct = false } = {}) {
  const set = unionFind();
  set.find(GROUND);
  for (const el of circuit.elements) {
    if (el.type === 'R' || el.type === 'L' || el.type === 'V' || el.type === 'D' || (capacitorsConduct && el.type === 'C')) set.join(el.nodes[0], el.nodes[1]);
    if (el.type === 'OPAMP') set.join(el.nodes[2], GROUND);
    if (el.type === 'Q') { set.join(el.nodes[0], el.nodes[1]); set.join(el.nodes[1], el.nodes[2]); }
  }
  return circuit.nodeNames.filter((n) => set.find(n) !== set.find(GROUND));
}
