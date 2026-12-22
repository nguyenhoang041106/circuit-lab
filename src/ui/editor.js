/** The drawing surface: rendering, hit testing and pointer handling. */
import { s } from './dom.js';
import { drawPart } from './symbols.js';
import { PART_TYPES, pinsOf, nextName, turn } from '../schematic/model.js';
import { routeWire, moveParts, transformPart, insertPart, connectionsChanged, removeAt, tidyWires } from '../schematic/edit.js';
import { onSegment, extractNetlist } from '../schematic/netlist.js';

const UNIT = 12; // screen pixels per grid unit at zoom 1

export class Editor {
  constructor(svg, { onChange, onSelect, onHint }) {
    this.svg = svg;
    this.onChange = onChange;
    this.onSelect = onSelect;
    this.onHint = onHint;
    this.schematic = { parts: [], wires: [] };
    this.selection = null;
    this.tool = 'select';
    this.view = { x: -6, y: -8, scale: UNIT };
    this.past = [];
    this.future = [];
    this.runs = new WeakMap(); // drawing -> the run of moves that made it
    this.pointers = new Map();
    this.gesture = null;
    this.pending = null; // start point of a wire being drawn
    this.cursor = null; // snapped pointer position in grid units
    this.notes = []; // result values written onto the drawing
    this.bad = new Set(); // names of parts an error points at

    svg.addEventListener('pointerdown', (e) => this.down(e));
    svg.addEventListener('pointermove', (e) => this.move(e));
    svg.addEventListener('pointerup', (e) => this.up(e));
    svg.addEventListener('pointercancel', (e) => this.cancel(e));
    svg.addEventListener('pointerleave', () => { if (!this.gesture) { this.cursor = null; this.render(); } });
    svg.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    svg.addEventListener('contextmenu', (e) => { e.preventDefault(); this.escape(); });
    new ResizeObserver(() => this.resized()).observe(svg);
    this.size = [0, 0];
  }

  resized() {
    const { width, height } = this.svg.getBoundingClientRect();
    const changed = Math.abs(width - this.size[0]) > 1 || Math.abs(height - this.size[1]) > 1;
    this.size = [width, height];
    if (changed && this.wantsFit) this.fit();
    else this.render();
  }

  // ---------------------------------------------------------------- state

  load(schematic, { keepHistory = false } = {}) {
    if (keepHistory) this.remember();
    else { this.past = []; this.future = []; }
    this.schematic = schematic;
    this.select(null);
    this.pending = null;
    this.wantsFit = true;
    this.fit();
  }

  remember() {
    this.past.push(this.schematic);
    if (this.past.length > 200) this.past.shift();
    this.future = [];
  }

  commit(next) {
    this.hint(); // clears any warning about the previous edit
    this.remember();
    this.schematic = next;
    this.wantsFit = false;
    this.render();
    this.onChange(next);
  }

  step(from, to) {
    if (!from.length) return;
    to.push(this.schematic);
    this.schematic = from.pop();
    this.select(null);
    this.pending = null;
    this.render();
    this.onChange(this.schematic);
    // A step inside a run of moves may have joined pins; keep saying so.
    const run = this.runs.get(this.schematic);
    if (run) this.warnIfRejoined(run.origin, this.schematic, run.index);
  }

  undo() { this.step(this.past, this.future); }

  redo() { this.step(this.future, this.past); }

  select(selection) {
    this.selection = selection;
    this.render();
    this.onSelect(selection);
  }

  get selectedPart() {
    return this.selection?.kind === 'part' ? this.schematic.parts[this.selection.index] : null;
  }

  setTool(tool) {
    this.tool = tool;
    this.pending = null;
    if (tool !== 'select') this.select(null);
    this.hint();
    this.render();
  }

  hint() {
    let text = '';
    if (this.tool === 'wire') text = this.pending ? 'Tap the next point. Tap the same point again to finish.' : 'Tap where the wire starts.';
    else if (this.tool !== 'select') text = `Tap the drawing to place: ${PART_TYPES[this.tool].label}.`;
    this.onHint(text);
  }

  escape() {
    if (this.pending) this.pending = null;
    else if (this.tool !== 'select') { this.onTool?.('select'); return; }
    else this.select(null);
    this.hint();
    this.render();
  }

  // ---------------------------------------------------------------- actions

  rotate() { this.transform({ turns: 1 }); }

  mirror() { this.transform({ flip: true }); }

  nudge(dx, dy) { this.transform({ dx, dy }); }

  /**
   * Turns, flips or moves the selected part. A run of these is applied to the
   * drawing as it was before the run, so passing over other pins on the way
   * joins nothing.
   */
  transform({ dx = 0, dy = 0, turns = 0, flip = false }) {
    if (this.selection?.kind !== 'part') return;
    const { index } = this.selection;
    const run = this.runs.get(this.schematic);
    const continuing = run?.index === index;
    const origin = continuing ? run.origin : this.schematic;
    const before = continuing ? run.total : { dx: 0, dy: 0, turns: 0, flip: false };
    const total = { dx: before.dx + dx, dy: before.dy + dy, turns: (before.turns + turns) % 4, flip: before.flip !== flip };
    const result = transformPart(origin, index, total);
    // Kept against the drawing itself, so that Undo goes back into the run.
    this.runs.set(result, { index, origin, total });
    this.commit(result);
    this.warnIfRejoined(origin, result, index);
    this.onSelect(this.selection);
  }

  /** Says so when a move could not keep the connections as they were. */
  warnIfRejoined(before, after, index) {
    const marker = after.parts[index].type === 'P' || after.parts[index].type === 'GND';
    if (!marker && connectionsChanged(before, after)) this.onHint('That changed which pins are connected. Undo if you did not mean it.');
  }

  remove() {
    if (!this.selection) return;
    const next = removeAt(this.schematic, this.selection);
    this.selection = null;
    this.commit(next);
    this.onSelect(null);
  }

  /** Replaces the settings or name of the selected part. */
  updateSelected(changes) {
    const { index } = this.selection;
    const parts = this.schematic.parts.map((p, i) => (i === index ? { ...p, ...changes } : p));
    this.commit({ parts, wires: this.schematic.wires });
  }

  place(type, [x, y]) {
    const rot = type === 'V' || type === 'I' ? 1 : 0;
    const part = { type, name: nextName(this.schematic, type), x, y, rot, mirror: false, props: { ...PART_TYPES[type].defaults } };
    this.commit(insertPart(this.schematic, part));
    this.onTool?.('select');
    this.select({ kind: 'part', index: this.schematic.parts.length - 1 });
    const nodes = extractNetlist(this.schematic).elements.find((el) => el.name === part.name)?.nodes;
    if (nodes?.length === 2 && nodes[0] === nodes[1]) {
      this.onHint(`${part.name} is shorted by the wire under it. Move it to a stretch of wire that nothing else joins.`);
    }
  }

  // ---------------------------------------------------------------- view

  bounds() {
    const points = [
      ...this.schematic.parts.flatMap((p) => [[p.x - 2, p.y - 2.5], [p.x + 4, p.y + 2.5], ...pinsOf(p)]),
      ...this.schematic.wires.flatMap((w) => [[w.x1, w.y1], [w.x2, w.y2]]),
    ];
    if (!points.length) return [0, 0, 30, 18];
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  fit() {
    const [width, height] = this.size;
    if (!width || !height) { this.wantsFit = true; return this.render(); }
    const [x1, y1, x2, y2] = this.bounds();
    const scale = Math.max(5, Math.min(22, width / (x2 - x1 + 2), (height - 36) / (y2 - y1 + 2)));
    this.view = { scale, x: (x1 + x2) / 2 - width / scale / 2, y: (y1 + y2) / 2 - (height - 36) / scale / 2 };
    return this.render();
  }

  zoomAt(clientX, clientY, factor) {
    const [gx, gy] = this.toGrid(clientX, clientY);
    const scale = Math.max(4, Math.min(48, this.view.scale * factor));
    const rect = this.svg.getBoundingClientRect();
    this.view = { scale, x: gx - (clientX - rect.left) / scale, y: gy - (clientY - rect.top) / scale };
    this.wantsFit = false;
    this.render();
  }

  toGrid(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    return [(clientX - rect.left) / this.view.scale + this.view.x, (clientY - rect.top) / this.view.scale + this.view.y];
  }

  /** Screen position of a grid point, used by the browser tests. */
  toClient([x, y]) {
    const rect = this.svg.getBoundingClientRect();
    return [rect.left + (x - this.view.x) * this.view.scale, rect.top + (y - this.view.y) * this.view.scale];
  }

  // ---------------------------------------------------------------- hit testing

  hit([x, y], touch) {
    const slack = (touch ? 12 : 6) / this.view.scale;
    const { parts, wires } = this.schematic;
    let pin = null;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i].type === 'GND' || parts[i].type === 'P') continue;
      for (const [px, py] of pinsOf(parts[i])) {
        if (Math.hypot(px - x, py - y) <= Math.min(slack, 0.8)) pin = { point: [px, py], index: i };
      }
    }
    if (pin) return { kind: 'pin', ...pin };
    for (let i = parts.length - 1; i >= 0; i--) {
      if (this.insidePart(parts[i], x, y, slack)) return { kind: 'part', index: i };
    }
    for (let i = wires.length - 1; i >= 0; i--) {
      const w = wires[i];
      const dx = w.x2 - w.x1, dy = w.y2 - w.y1;
      const t = Math.max(0, Math.min(1, ((x - w.x1) * dx + (y - w.y1) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - w.x1 - t * dx, y - w.y1 - t * dy) <= Math.max(slack, 0.4)) return { kind: 'wire', index: i };
    }
    return null;
  }

  insidePart(part, x, y, slack) {
    // Undo the rotation so one box test serves all four directions.
    let [dx, dy] = turn([x - part.x, y - part.y], 4 - (part.rot % 4));
    if (part.mirror) dy = -dy;
    const [x1, y1, x2, y2] = part.type === 'OPAMP' ? [-2.4, -2, 2.4, 2]
      : part.type === 'Q' ? [-1.6, -1.7, 1.5, 1.7]
      : part.type === 'GND' ? [-0.9, 0, 0.9, 1.5]
        : part.type === 'P' ? [-0.5, -1.3, 2.2, 0.5] : [-1.8, -1, 1.8, 1];
    const pad = Math.max(0, slack - 0.4);
    return dx >= x1 - pad && dx <= x2 + pad && dy >= y1 - pad && dy <= y2 + pad;
  }

  /** True if a wire ending here would join something. */
  connects(point) {
    return this.schematic.parts.some((p) => pinsOf(p).some(([x, y]) => x === point[0] && y === point[1]))
      || this.schematic.wires.some((w) => (w.x1 === point[0] && w.y1 === point[1]) || (w.x2 === point[0] && w.y2 === point[1]) || onSegment(point, w));
  }

  // ---------------------------------------------------------------- pointer

  down(event) {
    if (event.button > 0) return;
    this.svg.focus({ preventScroll: true });
    this.svg.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, [event.clientX, event.clientY]);
    if (this.pointers.size === 2) {
      // A second finger turns whatever was happening into pinch zoom.
      if (this.gesture?.kind === 'move') this.schematic = this.gesture.original;
      this.gesture = { kind: 'pinch', ...this.pinch() };
      return;
    }
    const at = this.toGrid(event.clientX, event.clientY);
    const snapped = at.map(Math.round);
    const base = { startClient: [event.clientX, event.clientY], startGrid: at, snapped, moved: false };
    this.cursor = snapped;
    if (this.tool === 'wire') {
      this.gesture = { kind: 'wire', ...base, fresh: !this.pending };
      if (!this.pending) this.pending = snapped;
    } else if (this.tool !== 'select') {
      this.gesture = { kind: 'place', ...base };
    } else {
      const hit = this.hit(at, event.pointerType === 'touch');
      if (hit?.kind === 'pin') {
        this.gesture = { kind: 'pin', ...base, from: hit.point, index: hit.index };
      } else if (hit?.kind === 'part') {
        this.select({ kind: 'part', index: hit.index });
        this.gesture = { kind: 'move', ...base, index: hit.index, original: this.schematic };
      } else if (hit?.kind === 'wire') {
        this.select({ kind: 'wire', index: hit.index });
        this.gesture = { kind: 'none', ...base };
      } else {
        this.gesture = { kind: 'pan', ...base, view: { ...this.view } };
      }
    }
    this.render();
  }

  pinch() {
    const [a, b] = [...this.pointers.values()];
    return { distance: Math.hypot(a[0] - b[0], a[1] - b[1]), middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  }

  move(event) {
    if (this.pointers.has(event.pointerId)) this.pointers.set(event.pointerId, [event.clientX, event.clientY]);
    const g = this.gesture;
    if (g?.kind === 'pinch') {
      if (this.pointers.size < 2) return;
      const now = this.pinch();
      this.view.x -= (now.middle[0] - g.middle[0]) / this.view.scale;
      this.view.y -= (now.middle[1] - g.middle[1]) / this.view.scale;
      this.zoomAt(now.middle[0], now.middle[1], now.distance / (g.distance || 1));
      this.gesture = { kind: 'pinch', ...now };
      return;
    }
    const at = this.toGrid(event.clientX, event.clientY);
    const snapped = at.map(Math.round);
    const changed = String(snapped) !== String(this.cursor);
    this.cursor = snapped;
    if (g) {
      if (Math.hypot(event.clientX - g.startClient[0], event.clientY - g.startClient[1]) > 6) g.moved = true;
      if (g.kind === 'pan' && g.moved) {
        this.view = { ...g.view, x: g.view.x - (event.clientX - g.startClient[0]) / g.view.scale, y: g.view.y - (event.clientY - g.startClient[1]) / g.view.scale };
        this.wantsFit = false;
        return this.render();
      }
      if (g.kind === 'move' && g.moved) {
        const dx = Math.round(at[0] - g.startGrid[0]), dy = Math.round(at[1] - g.startGrid[1]);
        this.schematic = dx || dy ? moveParts(g.original, [g.index], dx, dy) : g.original;
        return this.render();
      }
    }
    if (changed) this.render();
    return undefined;
  }

  up(event) {
    this.pointers.delete(event.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (!this.pointers.size) this.gesture = null;
      return;
    }
    this.gesture = null;
    const at = this.toGrid(event.clientX, event.clientY);
    const snapped = at.map(Math.round);
    if (g.kind === 'place' && !g.moved) this.place(this.tool, snapped);
    else if (g.kind === 'wire') this.finishWire(g, snapped);
    else if (g.kind === 'pin') {
      if (g.moved && String(snapped) !== String(g.from)) this.addWire(g.from, snapped);
      else this.select({ kind: 'part', index: g.index });
    } else if (g.kind === 'move' && this.schematic !== g.original) {
      const moved = this.schematic;
      this.schematic = g.original;
      this.commit(moved);
      this.warnIfRejoined(g.original, moved, g.index);
    } else if (g.kind === 'pan' && !g.moved) this.select(null);
    if (event.pointerType === 'touch') this.cursor = null;
    this.render();
  }

  cancel(event) {
    this.pointers.delete(event.pointerId);
    if (this.gesture?.kind === 'move') this.schematic = this.gesture.original;
    this.gesture = null;
    this.render();
  }

  addWire(from, to) {
    const runs = routeWire(from, to, Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1]));
    if (runs.length) this.commit({ parts: this.schematic.parts, wires: tidyWires([...this.schematic.wires, ...runs]) });
  }

  finishWire(gesture, end) {
    const start = this.pending;
    if (String(end) === String(start)) {
      // First tap just sets the start; tapping the same point again stops the wire.
      if (!gesture.fresh) this.pending = null;
    } else {
      const done = this.connects(end);
      this.addWire(start, end);
      this.pending = done ? null : end;
    }
    this.hint();
  }

  // ---------------------------------------------------------------- drawing

  render() {
    const { x, y, scale } = this.view;
    const [width, height] = this.size;
    const world = s('g', { transform: `scale(${scale}) translate(${-x} ${-y})` });
    const { parts, wires } = this.schematic;

    wires.forEach((w, i) => {
      const chosen = this.selection?.kind === 'wire' && this.selection.index === i;
      world.append(s('line', { ...w, class: chosen ? 'wire selected' : 'wire' }));
    });

    // A dot where three or more things meet, a ring on a pin that goes nowhere.
    const meetings = new Map();
    const bump = (px, py, n = 1) => meetings.set(`${px},${py}`, (meetings.get(`${px},${py}`) ?? 0) + n);
    wires.forEach((w) => { bump(w.x1, w.y1); bump(w.x2, w.y2); });
    parts.forEach((p) => pinsOf(p).forEach(([px, py]) => bump(px, py)));
    for (const [key, total] of meetings) {
      const [px, py] = key.split(',').map(Number);
      const through = wires.filter((w) => onSegment([px, py], w)).length;
      const degree = total + 2 * through;
      if (degree >= 3) world.append(s('circle', { cx: px, cy: py, r: 0.24, class: 'junction' }));
      else if (degree === 1) world.append(s('circle', { cx: px, cy: py, r: 0.28, class: 'loose' }));
    }

    parts.forEach((part, i) => {
      const group = drawPart(part);
      const chosen = this.selection?.kind === 'part' && this.selection.index === i;
      group.setAttribute('class', `part${chosen ? ' selected' : ''}${this.bad.has(part.name) ? ' bad' : ''}`);
      group.dataset.name = part.name;
      world.append(group);
    });

    for (const note of this.notes) {
      world.append(s('text', { x: note.x, y: note.y, class: `note ${note.kind}`, 'text-anchor': note.anchor ?? 'middle' }, note.text));
    }

    if (this.cursor && this.tool === 'wire' && this.pending) {
      const horizontal = Math.abs(this.cursor[0] - this.pending[0]) >= Math.abs(this.cursor[1] - this.pending[1]);
      routeWire(this.pending, this.cursor, horizontal).forEach((w) => world.append(s('line', { ...w, class: 'wire preview' })));
    }
    if (this.gesture?.kind === 'pin' && this.gesture.moved && this.cursor) {
      const from = this.gesture.from;
      routeWire(from, this.cursor, Math.abs(this.cursor[0] - from[0]) >= Math.abs(this.cursor[1] - from[1]))
        .forEach((w) => world.append(s('line', { ...w, class: 'wire preview' })));
    }
    if (this.pending) world.append(s('circle', { cx: this.pending[0], cy: this.pending[1], r: 0.35, class: 'loose' }));
    if (this.cursor && this.tool !== 'select') {
      if (this.tool === 'wire') world.append(s('circle', { cx: this.cursor[0], cy: this.cursor[1], r: 0.25, class: 'junction' }));
      else {
        const ghost = drawPart({ type: this.tool, name: '', x: this.cursor[0], y: this.cursor[1], rot: this.tool === 'V' || this.tool === 'I' ? 1 : 0, props: {} });
        ghost.setAttribute('class', 'part ghost');
        world.append(ghost);
      }
    }

    const grid = s('pattern', { id: 'grid', width: scale, height: scale, patternUnits: 'userSpaceOnUse', x: (((-x - 0.5) * scale) % scale), y: (((-y - 0.5) * scale) % scale) },
      s('circle', { cx: scale / 2, cy: scale / 2, r: scale > 8 ? 1 : 0.6, class: 'grid-dot' }));
    this.svg.replaceChildren(s('defs', {}, grid), s('rect', { width: width || '100%', height: height || '100%', fill: 'url(#grid)' }), world);
  }
}
