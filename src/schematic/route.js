/**
 * Finds a path of horizontal and vertical wire between two grid points that
 * does not touch any other node.
 *
 * A wire joins another node if it passes over one of its pins or wire ends, or
 * if it turns or ends on the middle of one of its wires. Crossing a wire at
 * right angles joins nothing.
 */
import { pinsOf } from './model.js';
import { onSegment } from './netlist.js';

const key = (x, y) => `${x},${y}`;

export function routeWire([ax, ay], [bx, by], horizontalFirst = true) {
  const corner = horizontalFirst ? [bx, ay] : [ax, by];
  const runs = [
    { x1: ax, y1: ay, x2: corner[0], y2: corner[1] },
    { x1: corner[0], y1: corner[1], x2: bx, y2: by },
  ];
  return runs.filter((w) => w.x1 !== w.x2 || w.y1 !== w.y2);
}

const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const TURN_COST = 0.6;
const BODY_COST = 12; // running through a symbol is legal but unreadable
const MARGIN = 5;

/**
 * points, wires: everything belonging to other nodes.
 * parts: drawn symbols, which the path should go round.
 * goals: optionally, a set of "x,y" points any of which will do instead of b.
 * Returns { runs, cost }, or null when there is no clean path.
 */
export function route(a, b, { points, wires, parts, horizontalFirst = true, goals }) {
  const reached = goals ? (p) => goals.has(key(...p)) : (p) => p[0] === b[0] && p[1] === b[1];
  if (reached(a)) return { runs: [], cost: 0 };
  const blocked = new Set(points.map((p) => key(...p)));
  for (const w of wires) blocked.add(key(w.x1, w.y1)).add(key(w.x2, w.y2));

  const covered = new Set(); // points strictly inside a symbol
  for (const part of parts) {
    const pins = pinsOf(part);
    if (pins.length < 2) continue;
    const xs = pins.map((p) => p[0]), ys = pins.map((p) => p[1]);
    for (let x = Math.min(...xs) - 1; x <= Math.max(...xs) + 1; x++) {
      for (let y = Math.min(...ys) - 1; y <= Math.max(...ys) + 1; y++) {
        const inside = pins.length === 2
          ? onSegment([x, y], { x1: pins[0][0], y1: pins[0][1], x2: pins[1][0], y2: pins[1][1] })
          : x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys);
        if (inside) covered.add(key(x, y));
      }
    }
  }

  /** May the path go from p in direction d, having arrived in direction from? */
  const passable = ([x, y], from, d) => {
    for (const w of wires) {
      if (!onSegment([x, y], w)) continue;
      const along = (dir) => (dir[0] === 0 ? w.x1 === w.x2 : w.y1 === w.y2);
      // On another node's wire the path may only carry straight on, across it.
      if (from !== d || along(STEPS[d])) return false;
    }
    return true;
  };

  const xs = [a[0], b[0], ...points.map((p) => p[0]), ...wires.flatMap((w) => [w.x1, w.x2])];
  const ys = [a[1], b[1], ...points.map((p) => p[1]), ...wires.flatMap((w) => [w.y1, w.y2])];
  const [left, right] = [Math.min(...xs) - MARGIN, Math.max(...xs) + MARGIN];
  const [top, bottom] = [Math.min(...ys) - MARGIN, Math.max(...ys) + MARGIN];

  /** Cost of a finished list of runs, or Infinity if it touches another node. */
  const cost = (runs) => {
    let total = TURN_COST * (runs.length - 1);
    let at = a;
    let from = null;
    for (const w of runs) {
      const end = [w.x2, w.y2];
      const d = STEPS.findIndex(([dx, dy]) => dx === Math.sign(end[0] - at[0]) && dy === Math.sign(end[1] - at[1]));
      while (at[0] !== end[0] || at[1] !== end[1]) {
        if (from !== null && !passable(at, from, d)) return Infinity;
        at = [at[0] + STEPS[d][0], at[1] + STEPS[d][1]];
        from = d;
        const last = at[0] === b[0] && at[1] === b[1];
        if (!last && blocked.has(key(...at))) return Infinity;
        total += 1 + (covered.has(key(...at)) ? BODY_COST : 0);
      }
    }
    return total;
  };

  const simple = goals ? [] : [routeWire(a, b, horizontalFirst), routeWire(a, b, !horizontalFirst)];
  for (const runs of simple) {
    const price = cost(runs);
    if (price === Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + TURN_COST * (runs.length - 1)) return { runs, cost: price };
  }

  // Dijkstra over (point, direction of travel).
  const queue = [{ cost: 0, at: a, dir: null, previous: null }];
  const best = new Map();
  const push = (item) => {
    queue.push(item);
    for (let i = queue.length - 1; i > 0;) {
      const up = (i - 1) >> 1;
      if (queue[up].cost <= queue[i].cost) break;
      [queue[up], queue[i]] = [queue[i], queue[up]];
      i = up;
    }
  };
  const pop = () => {
    const first = queue[0];
    const last = queue.pop();
    if (queue.length) {
      queue[0] = last;
      for (let i = 0; ;) {
        let low = i;
        for (const child of [2 * i + 1, 2 * i + 2]) if (child < queue.length && queue[child].cost < queue[low].cost) low = child;
        if (low === i) break;
        [queue[low], queue[i]] = [queue[i], queue[low]];
        i = low;
      }
    }
    return first;
  };
  let visited = 0;
  while (queue.length && visited++ < 40000) {
    const node = pop();
    if (reached(node.at)) return { runs: runsAlong(node), cost: node.cost };
    for (let d = 0; d < 4; d++) {
      if (node.dir !== null && !passable(node.at, node.dir, d)) continue;
      const next = [node.at[0] + STEPS[d][0], node.at[1] + STEPS[d][1]];
      if (next[0] < left || next[0] > right || next[1] < top || next[1] > bottom) continue;
      if (!reached(next) && blocked.has(key(...next))) continue;
      const total = node.cost + 1 + (node.dir !== null && node.dir !== d ? TURN_COST : 0) + (covered.has(key(...next)) ? BODY_COST : 0);
      const state = `${key(...next)},${d}`;
      if (total >= (best.get(state) ?? Infinity)) continue;
      best.set(state, total);
      push({ cost: total, at: next, dir: d, previous: node });
    }
  }
  return null;
}

/** Turns a chain of unit steps into as few wire runs as possible. */
function runsAlong(node) {
  const corners = [node.at];
  for (let n = node; n.previous; n = n.previous) {
    if (n.previous.dir !== n.dir) corners.push(n.previous.at);
  }
  corners.reverse();
  return corners.slice(1).map(([x, y], k) => ({ x1: corners[k][0], y1: corners[k][1], x2: x, y2: y }));
}
