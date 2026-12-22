/**
 * A small line chart on a canvas: one y axis, shared x, linear or logarithmic x,
 * a crosshair that reads every series, and keyboard stepping.
 */
import { h } from './dom.js';
import { formatValue } from '../schematic/units.js';

const PAD = { left: 62, right: 14, top: 10, bottom: 38 };

/** Round tick positions covering [lo, hi]. */
export function ticks(lo, hi, wanted = 5) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / wanted;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** Index of the sample whose x is closest to the given one (x ascending or descending). */
export function nearest(x, value) {
  let lo = 0, hi = x.length - 1;
  const up = x[hi] >= x[lo];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((x[mid] <= value) === up) lo = mid; else hi = mid;
  }
  return Math.abs(x[lo] - value) <= Math.abs(x[hi] - value) ? lo : hi;
}

export function yRange(series) {
  let lo = Infinity, hi = -Infinity;
  for (const { values } of series) {
    for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  }
  // A flat line, or one that differs only by rounding noise, gets a readable window around it.
  const size = Math.max(Math.abs(lo), Math.abs(hi));
  if (hi - lo <= size * 1e-6 + 1e-12) {
    const half = size * 0.1 || 1;
    return [(lo + hi) / 2 - half, (lo + hi) / 2 + half];
  }
  const margin = (hi - lo) * 0.06;
  return [lo - margin, hi + margin];
}

/**
 * Reduces a trace with many samples per screen pixel to four points a column:
 * first, lowest, highest, last. A column is one device pixel (`ratio` to a CSS
 * pixel), so a smooth curve does not turn into stairs on a sharp screen.
 */
export function thin(xs, ys, ratio) {
  const points = [];
  let column = null, first = 0, low = 0, high = 0, last = 0;
  const flush = () => { if (column !== null) points.push([column, first], [column, low], [column, high], [column, last]); };
  xs.forEach((x, k) => {
    const c = Math.round(x * ratio) / ratio;
    const y = ys[k];
    if (c !== column) {
      flush();
      column = c; first = low = high = y;
    }
    low = Math.min(low, y); high = Math.max(high, y); last = y;
  });
  flush();
  return points;
}

export function createChart(container, { x, series, xLabel, xUnit, unit, title, logX = false, floor }) {
  const canvas = h('canvas', { tabindex: 0, role: 'img', 'aria-label': `${title} against ${xLabel.toLowerCase()}. Use the arrow keys to read values.` });
  const tip = h('div', { class: 'tip', hidden: true });
  const legend = series.length > 1
    ? h('ul', { class: 'legend' }, series.map((s) => h('li', {}, h('span', { class: 'key', style: `background:var(${s.color})` }), s.name)))
    : null;
  const box = h('figure', { class: 'chart' }, h('figcaption', {}, series.length === 1 ? `${title}: ${series[0].name}` : title), legend, h('div', { class: 'plot' }, canvas, tip));
  container.append(box);

  const xs = logX ? x.map(Math.log10) : x;
  const x0 = Math.min(xs[0], xs.at(-1)), x1 = Math.max(xs[0], xs.at(-1));
  let [y0, y1] = yRange(series);
  // Decibel charts stop 120 dB below the peak, so one deep notch does not flatten the rest.
  if (floor !== undefined && y1 - y0 > floor) y0 = y1 - floor;

  let cursor = null;
  let width = 0, height = 0;
  const px = (v) => PAD.left + ((v - x0) / (x1 - x0 || 1)) * (width - PAD.left - PAD.right);
  const py = (v) => height - PAD.bottom - ((v - y0) / (y1 - y0)) * (height - PAD.top - PAD.bottom);

  function draw() {
    const ratio = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const g = canvas.getContext('2d');
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const css = getComputedStyle(box);
    const ink = css.getPropertyValue('--muted').trim();
    const gridColor = css.getPropertyValue('--line').trim();
    g.font = `12px ${css.fontFamily}`;
    g.lineWidth = 1;

    // Grid and axis labels.
    g.strokeStyle = gridColor;
    g.fillStyle = ink;
    g.textBaseline = 'middle';
    g.textAlign = 'right';
    for (const v of ticks(y0, y1, Math.max(3, Math.floor(height / 45)))) {
      const y = Math.round(py(v)) + 0.5;
      g.beginPath(); g.moveTo(PAD.left, y); g.lineTo(width - PAD.right, y); g.stroke();
      g.fillText(unit === 'dB' || unit === '°' ? String(Number(v.toPrecision(6))) : formatValue(v, '', 4).replace(' ', ''), PAD.left - 6, y);
    }
    g.textAlign = 'center';
    g.textBaseline = 'top';
    let marks;
    if (logX) {
      const decades = [];
      for (let d = Math.ceil(x0 - 1e-9); d <= x1 + 1e-9; d++) decades.push(d);
      const every = Math.max(1, Math.ceil(decades.length / Math.max(2, (width - 80) / 55)));
      marks = decades.filter((_, i) => i % every === 0);
    } else marks = ticks(x0, x1, Math.max(2, Math.floor((width - 80) / 80)));
    for (const v of marks) {
      const at = Math.round(px(v)) + 0.5;
      g.beginPath(); g.moveTo(at, PAD.top); g.lineTo(at, height - PAD.bottom); g.stroke();
      g.fillText(formatValue(logX ? 10 ** v : v, '', 4).replace(' ', ''), Math.min(at, width - 16), height - PAD.bottom + 5);
    }
    g.fillText(`${xLabel}${xUnit ? ` (${xUnit})` : ''}`, (PAD.left + width - PAD.right) / 2, height - 15);
    g.save();
    g.translate(11, (PAD.top + height - PAD.bottom) / 2);
    g.rotate(-Math.PI / 2);
    g.textBaseline = 'middle';
    g.fillText(unit === 'V' ? 'Volts' : unit === 'A' ? 'Amperes' : unit === 'dB' ? 'Gain (dB)' : 'Phase (°)', 0, 0);
    g.restore();

    // Curves. With many samples per pixel, each column draws its lowest and highest.
    g.save();
    g.beginPath(); g.rect(PAD.left, PAD.top, width - PAD.left - PAD.right, height - PAD.top - PAD.bottom); g.clip();
    g.lineWidth = 2;
    g.lineJoin = 'round';
    const colour = (s) => css.getPropertyValue(s.color).trim();
    for (const s of series) {
      g.strokeStyle = colour(s);
      g.beginPath();
      if (xs.length <= width * ratio * 2) xs.forEach((v, k) => (k ? g.lineTo(px(v), py(s.values[k])) : g.moveTo(px(v), py(s.values[k]))));
      else thin(xs.map(px), s.values, ratio).forEach(([x, value], k) => (k ? g.lineTo(x, py(value)) : g.moveTo(x, py(value))));
      g.stroke();
      if (xs.length === 1) { g.fillStyle = colour(s); g.beginPath(); g.arc(px(xs[0]), py(s.values[0]), 4, 0, 7); g.fill(); }
    }
    if (cursor !== null) {
      const at = px(xs[cursor]);
      g.strokeStyle = ink;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(at, PAD.top); g.lineTo(at, height - PAD.bottom); g.stroke();
      const surface = css.getPropertyValue('--panel').trim();
      for (const s of series) {
        g.fillStyle = colour(s);
        g.strokeStyle = surface;
        g.lineWidth = 2;
        g.beginPath(); g.arc(at, py(s.values[cursor]), 4.5, 0, 7); g.fill(); g.stroke();
      }
    }
    g.restore();
  }

  function read(index) {
    cursor = index;
    draw();
    tip.hidden = index === null;
    if (index === null) return;
    const value = (v) => (unit === 'dB' || unit === '°' ? `${Number(v.toFixed(2))} ${unit}` : formatValue(v, unit));
    tip.replaceChildren(
      h('div', { class: 'at' }, formatValue(x[index], xUnit)),
      ...series.map((s) => h('div', {}, h('span', { class: 'key', style: `background:var(${s.color})` }), h('strong', {}, value(s.values[index])), ` ${s.name}`)),
    );
    const at = px(xs[index]);
    tip.style.left = `${at > width / 2 ? Math.max(0, at - tip.offsetWidth - 10) : at + 10}px`;
  }

  const follow = (event) => {
    const rect = canvas.getBoundingClientRect();
    const share = (event.clientX - rect.left - PAD.left) / (width - PAD.left - PAD.right);
    read(nearest(xs, x0 + Math.max(0, Math.min(1, share)) * (x1 - x0)));
  };
  canvas.addEventListener('pointermove', follow);
  canvas.addEventListener('pointerdown', follow);
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') read(null); });
  canvas.addEventListener('blur', () => read(null));
  canvas.addEventListener('keydown', (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const stride = event.shiftKey ? 20 : 1;
    read(Math.max(0, Math.min(x.length - 1, (cursor ?? Math.floor(x.length / 2)) + by * stride)));
  });
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  return { redraw: draw, destroy: () => observer.disconnect() };
}
