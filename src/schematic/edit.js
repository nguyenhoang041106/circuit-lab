/** Editing operations. Each returns a new drawing and leaves the old one untouched, so undo is just keeping it. */
import { pinsOf } from './model.js';
import { joinNets, onSegment } from './netlist.js';
import { route, routeWire } from './route.js';

export { routeWire };

const same = (ax, ay, bx, by) => ax === bx && ay === by;

export function tidyWires(wires) {
  const seen = new Set();
  return wires.filter((w) => {
    if (same(w.x1, w.y1, w.x2, w.y2)) return false;
    const a = `${w.x1},${w.y1}`, b = `${w.x2},${w.y2}`;
    const id = a < b ? `${a};${b}` : `${b};${a}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

const key = ([x, y]) => `${x},${y}`;
const ends = (w) => [[w.x1, w.y1], [w.x2, w.y2]];

/** Cuts a wire at every point of `taps` that lies inside it. */
function splitWire(w, taps) {
  const along = ([x, y]) => Math.abs(x - w.x1) + Math.abs(y - w.y1);
  const cuts = taps.filter((p) => onSegment(p, w)).sort((a, b) => along(a) - along(b));
  if (!cuts.length) return [w];
  const stops = [[w.x1, w.y1], ...cuts, [w.x2, w.y2]];
  return tidyWires(stops.slice(1).map(([x, y], k) => ({ x1: stops[k][0], y1: stops[k][1], x2: x, y2: y })));
}

/**
 * Applies a change to some parts and keeps their connections.
 *
 * A wire end that was joined only to a moved pin follows the pin. Where the
 * pin was joined to more than that (the middle of a wire, a junction, another
 * part's pin), the wiring stays and a new wire leads to the pin. All new wiring
 * is routed so that it does not touch any other node.
 */
function changeParts(schematic, indices, change) {
  const chosen = new Set(indices);
  const parts = schematic.parts.map((p, i) => (chosen.has(i) ? change(p) : p));
  const nets = joinNets(schematic);
  const netAt = (point) => nets.find(key(point));

  // A probe or ground sitting on a pin goes with it if another node's pin is
  // about to land where it was.
  const selected = [...chosen];
  schematic.parts.forEach((marker, j) => {
    if (chosen.has(j) || pinsOf(marker).length !== 1) return;
    const at = key(pinsOf(marker)[0]);
    let pushed = false;
    let follow = null;
    for (const i of selected) {
      const before = pinsOf(schematic.parts[i]);
      pinsOf(parts[i]).forEach((to, k) => {
        if (key(to) === at && netAt(before[k]) !== nets.find(at)) pushed = true;
        if (key(before[k]) === at && key(to) !== at) follow = to;
      });
    }
    if (!pushed || !follow) return;
    chosen.add(j);
    parts[j] = { ...marker, x: follow[0], y: follow[1] };
  });

  const moves = []; // { from, to, marker }
  for (const i of chosen) {
    const before = pinsOf(schematic.parts[i]);
    const marker = before.length === 1;
    pinsOf(parts[i]).forEach((to, k) => {
      if (key(to) !== key(before[k])) moves.push({ from: before[k], to, marker });
    });
  }
  if (!moves.length) return { parts, wires: schematic.wires };

  // Make every connection at a moved pin an end-to-end one before moving anything.
  const taps = [...nets.points.values()];
  const movedFrom = new Set(moves.map((m) => key(m.from)));
  const wires = schematic.wires.flatMap((w) => {
    const affected = ends(w).some((p) => movedFrom.has(key(p))) || moves.some((m) => onSegment(m.from, w));
    return affected ? splitWire(w, taps) : [w];
  });

  // First disturb as little wiring as possible. If that leaves no clean way
  // through, redraw each affected wire back to the nearest junction, and failing
  // that redraw the affected nodes completely.
  // A ground or probe dragged onto other wiring is being moved there, not extended.
  const landed = new Set();
  for (const i of selected) {
    if (pinsOf(parts[i]).length !== 1) continue;
    const [to] = pinsOf(parts[i]);
    const net = netAt(pinsOf(schematic.parts[i])[0]);
    const lands = wires.some((w) => netAt([w.x1, w.y1]) !== net && (onSegment(to, w) || ends(w).some((p) => key(p) === key(to))))
      || schematic.parts.some((p, j) => !chosen.has(j) && pinsOf(p).some((pin) => key(pin) === key(to) && netAt(pin) !== net));
    if (lands) landed.add(i);
  }
  const obstacles = []; // every pin after the change, with the node it has to stay on
  parts.forEach((p, i) => {
    if (landed.has(i)) return;
    pinsOf(p).forEach((pin, k) => {
      obstacles.push({ point: pin, net: netAt(chosen.has(i) ? pinsOf(schematic.parts[i])[k] : pin) });
    });
  });

  const context = { schematic, chosen, netAt, moves, wires, landed, obstacles, parts };
  const attempt = rewire(context, false) ?? rewire(context, true) ?? redrawNets(context) ?? rewire(context, false, true);
  return { parts, wires: dropStubs(schematic, parts, tidyWires(attempt.map(({ net, ...w }) => w))) };
}

const touches = (point, w) => onSegment(point, w) || ends(w).some((p) => key(p) === key(point));

/** Wire ends with no pin and no other wire there. */
function looseEnds(parts, wires) {
  const pins = new Set(parts.flatMap((p) => pinsOf(p).map(key)));
  return wires.map((w) => ends(w).filter((p) => !pins.has(key(p)) && !wires.some((o) => o !== w && touches(p, o))));
}

/**
 * Removes the pieces of wire a change left leading nowhere. Ends that were
 * already loose are the user's own and stay, as does any wire that something
 * joins part of the way along.
 */
function dropStubs(before, parts, wires) {
  const own = new Set(looseEnds(before.parts, before.wires).flat().map(key));
  const joinedAlong = (w, others) => [...parts.flatMap(pinsOf), ...others.flatMap(ends)].some((p) => onSegment(p, w));
  for (let kept = wires; ;) {
    const loose = looseEnds(parts, kept);
    const dead = kept.findIndex((w, i) => loose[i].some((p) => !own.has(key(p))) && !joinedAlong(w, kept.filter((o) => o !== w)));
    if (dead < 0) return kept;
    kept = kept.filter((_, i) => i !== dead);
  }
}

/** Follows wire segments from a moved pin through plain corners, so that they can be redrawn as one. */
function chainFrom(wires, start, dragged, pinned) {
  const first = wires.findIndex((w) => ends(w).some((p) => key(p) === key(start)));
  const used = new Set([first]);
  let far = ends(wires[first]).find((p) => key(p) !== key(start));
  for (;;) {
    if (dragged.has(key(far)) || pinned.has(key(far))) break;
    const meeting = wires.map((w, i) => [w, i]).filter(([w]) => ends(w).some((p) => key(p) === key(far)));
    if (meeting.length !== 2) break;
    const [w, i] = meeting.find(([, index]) => !used.has(index)) ?? [];
    if (!w) break;
    used.add(i);
    far = ends(w).find((p) => key(p) !== key(far));
  }
  return { used, far };
}

/** One way of rebuilding the wiring. Returns null if a clean path is missing, unless `force` is set. */
function rewire({ schematic, chosen, netAt, moves, wires, landed, obstacles: pins, parts }, wholeChains, force = false) {
  const fixed = schematic.parts.flatMap((p, i) => (chosen.has(i) ? [] : pinsOf(p).map(key)));
  const dragged = new Map(); // old pin position -> new pin position, for wire ends that follow
  const stubs = [];
  for (const m of moves) {
    const at = key(m.from);
    const wireEnds = wires.flatMap(ends).filter((p) => key(p) === at).length;
    const others = fixed.filter((k) => k === at).length;
    if (wireEnds === 1 && !others) dragged.set(at, m.to);
    else if (wireEnds + others > 0) stubs.push(m);
  }

  const links = []; // { a, b, net, horizontalFirst }
  const taken = new Set(); // wires that are being redrawn
  wires.forEach((w, i) => {
    const [p, q] = ends(w);
    const a = dragged.get(key(p));
    const b = dragged.get(key(q));
    if (taken.has(i) || (!a && !b)) return;
    // Leave each wire running the way it did where it meets the end that stayed put.
    const horizontal = w.y1 === w.y2;
    const horizontalFirst = b ? horizontal : !horizontal;
    if (wholeChains) {
      const start = a ? p : q;
      const pinned = new Set([...fixed, ...schematic.parts.flatMap((part) => pinsOf(part).map(key))]);
      const { used, far } = chainFrom(wires, start, dragged, pinned);
      used.forEach((index) => taken.add(index));
      links.push({ a: dragged.get(key(start)), b: dragged.get(key(far)) ?? far, net: netAt(p), horizontalFirst });
    } else {
      taken.add(i);
      links.push({ a: a ?? p, b: b ?? q, net: netAt(p), horizontalFirst });
    }
  });
  const kept = wires.filter((_, i) => !taken.has(i)).map((w) => ({ ...w, net: netAt([w.x1, w.y1]) }));

  const obstacles = [...pins];
  for (const link of links) obstacles.push({ point: link.a, net: link.net }, { point: link.b, net: link.net });

  const gone = new Set([...landed].map((i) => key(pinsOf(schematic.parts[i])[0])));
  for (const { from, to, marker } of stubs) {
    if (marker && gone.has(key(from))) continue;
    // A ground or probe slid along its own wire is already connected.
    if (marker && kept.some((w) => w.net === netAt(from) && touches(to, w))) continue;
    links.push({ a: from, b: to, net: netAt(from), horizontalFirst: true });
  }

  // Wiring that stays where it is must not run over another node's pin.
  const collides = kept.some((w) => obstacles.some((o) => o.net !== w.net
    && (onSegment(o.point, w) || ends(w).some((p) => key(p) === key(o.point)))));
  if (collides && !force) return null;

  // Which wire goes first matters, so try the possible orders and keep the neatest.
  let best = null;
  for (const order of orders(links)) {
    const routed = [];
    let total = 0;
    for (const link of order) {
      const others = [...kept, ...routed].filter((w) => w.net !== link.net);
      const points = obstacles.filter((o) => o.net !== link.net).map((o) => o.point);
      let path = route(link.a, link.b, { points, wires: others, parts, horizontalFirst: link.horizontalFirst });
      if (!path) {
        if (!force) { total = Infinity; break; }
        path = { runs: routeWire(link.a, link.b, link.horizontalFirst), cost: 0 };
      }
      total += path.cost;
      routed.push(...path.runs.map((w) => ({ ...w, net: link.net })));
    }
    if (total < (best?.total ?? Infinity)) best = { total, wires: [...kept, ...routed] };
  }
  return best?.wires ?? null;
}

/** Throws away the wiring of every node the moved pins belong to and connects their pins afresh. */
function redrawNets({ netAt, moves, wires, obstacles, parts }) {
  const affected = new Set(moves.map((m) => netAt(m.from)));
  const terminals = new Map(); // net -> pin positions after the change
  for (const { point, net } of obstacles) {
    if (!affected.has(net)) continue;
    if (!terminals.has(net)) terminals.set(net, []);
    terminals.get(net).push(point);
  }
  const kept = wires.map((w) => ({ ...w, net: netAt([w.x1, w.y1]) })).filter((w) => !affected.has(w.net));

  let best = null;
  for (const order of orders([...terminals.keys()])) {
    const routed = [];
    let total = 0;
    for (const net of order) {
      const points = obstacles.filter((o) => o.net !== net).map((o) => o.point);
      const [first, ...rest] = terminals.get(net);
      const goals = new Set([key(first)]);
      for (const pin of rest) {
        const others = [...kept, ...routed].filter((w) => w.net !== net);
        const path = route(pin, first, { points, wires: others, parts, goals });
        if (!path) return null;
        total += path.cost;
        routed.push(...path.runs.map((w) => ({ ...w, net })));
        goals.add(key(pin));
        for (const w of path.runs) {
          const steps = Math.abs(w.x2 - w.x1) + Math.abs(w.y2 - w.y1);
          for (let k = 0; k <= steps; k++) goals.add(key([w.x1 + Math.sign(w.x2 - w.x1) * k, w.y1 + Math.sign(w.y2 - w.y1) * k]));
        }
      }
    }
    if (total < (best?.total ?? Infinity)) best = { total, wires: [...kept, ...routed] };
  }
  return best?.wires ?? null;
}

/** Every order of a short list; a long one is only rotated. */
function orders(list) {
  if (list.length <= 1) return [list];
  if (list.length > 4) return list.map((_, k) => [...list.slice(k), ...list.slice(0, k)]);
  return list.flatMap((first, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [first, ...rest]));
}

/**
 * Several steps applied to one part at once. The editor uses it so that a run
 * of nudges or turns is worked out from the drawing as it was before the run,
 * and passing over another pin on the way joins nothing.
 */
export const transformPart = (schematic, index, { dx = 0, dy = 0, turns = 0, flip = false }) =>
  changeParts(schematic, [index], (p) => ({ ...p, x: p.x + dx, y: p.y + dy, rot: (p.rot + turns) % 4, mirror: p.mirror !== flip }));

/** True when the two drawings (same parts, moved or edited) join different sets of pins. */
export function connectionsChanged(before, after) {
  const signature = (schematic) => {
    const { find } = joinNets(schematic);
    const groups = new Map();
    schematic.parts.forEach((p, i) => pinsOf(p).forEach((pin, k) => {
      const root = find(key(pin));
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(`${i}.${k}`);
    }));
    return [...groups.values()].map((g) => g.sort().join()).sort().join(';');
  };
  return signature(before) !== signature(after);
}

/**
 * Adds a part. A two-pin part put on a straight stretch of wire goes in series
 * with it: the wire between its pins is taken out. Where something else joins
 * between the pins, the wire stays, since taking it out would cut that off.
 */
export function insertPart(schematic, part) {
  const pins = pinsOf(part);
  const parts = [...schematic.parts, part];
  const unchanged = { parts, wires: schematic.wires };
  if (pins.length !== 2) return unchanged;
  // `along` is the axis the pins lie on, `across` the other.
  const along = pins[0][1] === pins[1][1] ? 0 : 1;
  const across = 1 - along;
  const line = pins[0][across];
  const [lo, hi] = pins.map((p) => p[along]).sort((a, b) => a - b);
  const span = (w) => ends(w).map((p) => p[along]).sort((a, b) => a - b);
  const under = (w) => ends(w).every((p) => p[across] === line) && span(w)[0] < hi && span(w)[1] > lo;
  const inLine = schematic.wires.filter(under);

  // Do the wires in line join the two pins?
  let reached = lo;
  for (const [from, to] of inLine.map(span).sort((a, b) => a[0] - b[0])) if (from <= reached) reached = Math.max(reached, to);
  if (reached < hi) return unchanged;

  const inside = (p) => p[across] === line && p[along] > lo && p[along] < hi;
  const attached = [
    ...schematic.parts.flatMap(pinsOf),
    ...schematic.wires.filter((w) => !under(w)).flatMap(ends),
  ];
  if (attached.some(inside)) return unchanged;

  const at = (value) => (along === 0 ? [value, line] : [line, value]);
  const wires = schematic.wires.flatMap((w) => {
    if (!under(w)) return [w];
    const [from, to] = span(w);
    const kept = [];
    if (from < lo) kept.push([at(from), at(lo)]);
    if (to > hi) kept.push([at(hi), at(to)]);
    return kept.map(([[x1, y1], [x2, y2]]) => ({ x1, y1, x2, y2 }));
  });
  return { parts, wires: tidyWires(wires) };
}

export const moveParts = (schematic, indices, dx, dy) =>
  changeParts(schematic, indices, (p) => ({ ...p, x: p.x + dx, y: p.y + dy }));

export const rotatePart = (schematic, index) =>
  changeParts(schematic, [index], (p) => ({ ...p, rot: (p.rot + 1) % 4 }));

export const mirrorPart = (schematic, index) =>
  changeParts(schematic, [index], (p) => ({ ...p, mirror: !p.mirror }));

export function removeAt(schematic, { kind, index }) {
  return {
    parts: kind === 'part' ? schematic.parts.filter((_, i) => i !== index) : schematic.parts,
    wires: kind === 'wire' ? schematic.wires.filter((_, i) => i !== index) : schematic.wires,
  };
}
