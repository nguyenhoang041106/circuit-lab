/** Turns a finished analysis into charts, tables and the numbers written on the drawing. */
import { h } from './dom.js';
import { createChart } from './plot.js';
import { formatValue } from '../schematic/units.js';
import { halfPowerPoints } from '../analysis/run.js';
import { pinsOf } from '../schematic/model.js';

const UNIT_TITLES = { V: 'Voltage', A: 'Current', dB: 'Gain', '°': 'Phase' };
const MAX_LINES = 8;

export class ResultsView {
  constructor(root) {
    this.root = root;
    this.charts = [];
    this.chosen = null; // names of the signals being plotted
    this.colors = new Map(); // a signal keeps its colour for as long as it is around
    this.result = null;
  }

  clear(text = '') {
    this.charts.forEach((c) => c.destroy());
    this.charts = [];
    this.result = null;
    this.root.replaceChildren(text ? h('p', { class: 'muted' }, text) : '');
  }

  show(result) {
    this.result = result;
    const names = [...new Set(result.series.map((s) => s.name))];
    const nodeNames = [...new Set(result.series.filter((s) => s.kind === 'node').map((s) => s.name))];
    let chosen = this.chosen && new Set([...this.chosen].filter((n) => names.includes(n)));
    if (!chosen?.size) chosen = new Set(nodeNames.slice(0, MAX_LINES));
    this.chosen = chosen;
    this.render();
  }

  colorOf(name) {
    if (!this.colors.has(name) || [...this.chosen].some((o) => o !== name && this.colors.get(o) === this.colors.get(name))) {
      const taken = new Set([...this.chosen].map((n) => this.colors.get(n)));
      const free = Array.from({ length: MAX_LINES }, (_, i) => `--s${i + 1}`).find((c) => !taken.has(c));
      this.colors.set(name, free ?? '--s1');
    }
    return this.colors.get(name);
  }

  render() {
    this.charts.forEach((c) => c.destroy());
    this.charts = [];
    const result = this.result;
    if (result.type === 'dc') return this.table(result);

    const names = [...new Set(result.series.map((s) => s.name))];
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Signals to plot' }, names.map((name) => h('label', {},
      h('input', {
        type: 'checkbox',
        checked: this.chosen.has(name),
        disabled: !this.chosen.has(name) && this.chosen.size >= MAX_LINES,
        onchange: (event) => {
          if (event.target.checked) this.chosen.add(name); else this.chosen.delete(name);
          this.render();
        },
      }), name)));

    const summary = h('p', { class: 'summary' }, this.summary(result));
    const charts = h('div', { class: 'charts' });
    this.root.replaceChildren(chips, summary, charts);

    const units = [...new Set(result.series.map((s) => s.unit))];
    for (const unit of units) {
      const series = result.series.filter((s) => s.unit === unit && this.chosen.has(s.name))
        .map((s) => ({ name: s.name, values: s.values, color: this.colorOf(s.name) }));
      if (!series.length) continue;
      this.charts.push(createChart(charts, {
        x: result.x, series, unit, title: UNIT_TITLES[unit], logX: result.logX,
        xLabel: result.xLabel, xUnit: result.xUnit, floor: unit === 'dB' ? 120 : undefined,
      }));
    }
    if (!this.charts.length) charts.append(h('p', { class: 'muted' }, 'Tick a signal above to plot it.'));
    this.root.append(this.dataTable(result));
    return undefined;
  }

  summary(result) {
    if (result.type === 'ac') {
      const lines = result.series.filter((s) => s.unit === 'dB' && this.chosen.has(s.name)).map((s) => {
        const peak = Math.max(...s.values);
        if (peak <= -399) return `${s.name}: no signal.`;
        const at = result.x[s.values.indexOf(peak)];
        const corners = halfPowerPoints(result.x, s.values).map((f) => formatValue(f, 'Hz', 3));
        const flat = corners.length ? ` −3 dB from the peak at ${corners.join(' and ')}.` : '';
        return `${s.name}: peak ${Number(peak.toFixed(2))} dB at ${formatValue(at, 'Hz', 3)}.${flat}`;
      });
      return lines.join(' ');
    }
    if (result.type === 'tran') {
      return result.series.filter((s) => this.chosen.has(s.name)).map((s) => {
        let lo = Infinity, hi = -Infinity;
        for (const v of s.values) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
        return `${s.name}: ${formatValue(lo, s.unit, 3)} to ${formatValue(hi, s.unit, 3)}.`;
      }).join(' ');
    }
    return `${result.x.length} points from ${formatValue(result.x[0], result.xUnit)} to ${formatValue(result.x.at(-1), result.xUnit)}.`;
  }

  /** The plotted numbers as a table, and as a CSV file. */
  dataTable(result) {
    const series = result.series.filter((s) => this.chosen.has(s.name));
    const head = [`${result.xLabel} (${result.xUnit})`, ...series.map((s) => `${s.name} (${s.unit})`)];
    const body = h('div', { class: 'scroll' });
    const details = h('details', {
      ontoggle: () => {
        if (!details.open || body.childElementCount) return;
        // A readable sample; the CSV holds every point.
        const stride = Math.max(1, Math.ceil(result.x.length / 40));
        const rows = result.x.map((_, k) => k).filter((k) => k % stride === 0 || k === result.x.length - 1);
        body.append(h('table', {},
          h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))),
          h('tbody', {}, rows.map((k) => h('tr', {}, [result.x[k], ...series.map((s) => s.values[k])].map((v) => h('td', {}, String(Number(v.toPrecision(5))))))))));
      },
    }, h('summary', {}, 'Numbers'),
    h('p', {}, h('button', {
      type: 'button',
      onclick: () => {
        const csv = [head.join(','), ...result.x.map((v, k) => [v, ...series.map((s) => s.values[k])].join(','))].join('\n');
        download(`circuit-lab-${result.type}.csv`, csv, 'text/csv');
      },
    }, 'Download CSV')), body);
    return details;
  }

  table(result) {
    const { v, i } = result.dc;
    const nodes = Object.keys(v).filter((n) => n !== '0').sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const table = (title, unit, entries) => h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, title), h('th', {}, unit === 'V' ? 'Voltage' : 'Current'))),
      h('tbody', {}, entries.map(([name, value]) => h('tr', {}, h('td', {}, name), h('td', {}, formatValue(value, unit))))));
    this.root.replaceChildren(
      h('div', { class: 'tables' },
        table('Node', 'V', nodes.map((n) => [n, v[n]])),
        table('Part', 'A', Object.entries(i))),
      h('p', { class: 'muted' }, 'A part’s current is positive from its first pin to its second, so a source that delivers power reads negative. For a transistor it is the collector current.'),
    );
  }
}

/** Voltages beside each node and currents beside each part, for a DC result. */
export function dcNotes(schematic, result) {
  const { net, dc } = result;
  const notes = [];
  const done = new Set(['0']);
  const spots = [
    ...schematic.parts.filter((p) => p.type === 'P').map((p) => ({ point: [p.x, p.y], dx: 0, dy: 1.3 })),
    // Readings sit best on a long horizontal run of wire.
    ...[...schematic.wires].sort((a, b) => Math.abs(b.x2 - b.x1) - Math.abs(a.x2 - a.x1))
      .map((w) => ({ point: [w.x1, w.y1], middle: [(w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2], dx: 0, dy: -0.4 })),
    ...schematic.parts.flatMap((p) => pinsOf(p).map((point) => ({ point, dx: 0, dy: -0.5 }))),
  ];
  for (const spot of spots) {
    const node = net.nodeAt(...spot.point);
    if (!node || done.has(node) || dc.v[node] === undefined) continue;
    done.add(node);
    const [x, y] = spot.middle ?? spot.point;
    notes.push({ kind: 'voltage', x: x + spot.dx, y: y + spot.dy, text: formatValue(dc.v[node], 'V', 3) });
  }
  for (const part of schematic.parts) {
    if (dc.i[part.name] === undefined || part.type === 'P' || part.type === 'GND') continue;
    const vertical = part.rot % 2 === 1;
    const amps = formatValue(dc.i[part.name], 'A', 3);
    if (part.type === 'OPAMP') notes.push({ kind: 'current', x: part.x + 0.4, y: part.y + 3.5, text: amps });
    else if (part.type === 'Q') notes.push({ kind: 'current', x: part.x + 1.45, y: part.y + 1.95, text: amps, anchor: 'start' });
    else if (vertical) notes.push({ kind: 'current', x: part.x + 1.45, y: part.y + 1.95, text: amps, anchor: 'start' });
    else notes.push({ kind: 'current', x: part.x, y: part.y + 3, text: amps });
  }
  return notes;
}

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
