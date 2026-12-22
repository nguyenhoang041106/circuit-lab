/** Schematic symbols, drawn in grid units around the part's centre. */
import { s } from './dom.js';
import { turn } from '../schematic/model.js';
import { formatValue, parseValue } from '../schematic/units.js';

const line = (x1, y1, x2, y2) => s('line', { x1, y1, x2, y2 });
const path = (d, extra = {}) => s('path', { d, ...extra });
const leads = (from, to) => [line(-2, 0, from, 0), line(to, 0, 2, 0)];

const BODIES = {
  R: () => [...leads(-1.2, 1.2), s('rect', { x: -1.2, y: -0.45, width: 2.4, height: 0.9 })],
  C: () => [...leads(-0.25, 0.25), line(-0.25, -0.9, -0.25, 0.9), line(0.25, -0.9, 0.25, 0.9)],
  L: () => [...leads(-1.2, 1.2), path('M-1.2 0a.4 .4 0 0 1 .8 0a.4 .4 0 0 1 .8 0a.4 .4 0 0 1 .8 0')],
  D: () => [...leads(-0.6, 0.6), path('M-0.6 -0.7L0.6 0L-0.6 0.7Z'), line(0.6, -0.7, 0.6, 0.7)],
  V: () => [...leads(-1.1, 1.1), s('circle', { cx: 0, cy: 0, r: 1.1 })],
  I: () => [...leads(-1.1, 1.1), s('circle', { cx: 0, cy: 0, r: 1.1 }), line(-0.6, 0, 0.6, 0), path('M0.15 -0.35L0.65 0L0.15 0.35', { class: 'thin' })],
  OPAMP: () => [path('M-2 -2L2 0L-2 2Z'), line(-3, -1, -2, -1), line(-3, 1, -2, 1), line(2, 0, 3, 0)],
  Q: (part) => [
    line(-2, 0, -0.7, 0), line(-0.7, -1, -0.7, 1),
    path('M-0.7 -0.45L1 -1.3V-2M-0.7 0.45L1 1.3V2'),
    // The arrow sits on the emitter: out of the base for NPN, into it for PNP.
    path(part.props.polarity === 'pnp' ? 'M-0.35 0.62L-0.06 1.04L0.16 0.6Z' : 'M0.65 1.12L0.14 1.14L0.36 0.7Z', { class: 'solid' }),
  ],
  GND: () => [line(0, 0, 0, 0.7), line(-0.8, 0.7, 0.8, 0.7), line(-0.5, 1.05, 0.5, 1.05), line(-0.2, 1.4, 0.2, 1.4)],
  P: () => [s('circle', { cx: 0, cy: 0, r: 0.32, class: 'probe-dot' })],
};

/** Short description shown beside a part. */
export function caption(part) {
  const p = part.props;
  const show = (text, unit) => {
    const value = parseValue(text ?? '');
    return Number.isNaN(value) ? String(text ?? '') : formatValue(value, unit);
  };
  switch (part.type) {
    case 'R': return show(p.value ?? '1k', 'Ω');
    case 'C': return show(p.value ?? '1u', 'F');
    case 'L': return show(p.value ?? '10m', 'H');
    case 'V':
    case 'I': {
      const unit = part.type === 'V' ? 'V' : 'A';
      if (p.wave === 'sine') return `sine ${show(p.amplitude ?? '1', unit)}, ${show(p.freq ?? '1k', 'Hz')}`;
      if (p.wave === 'pulse') return `pulse ${show(p.v1 ?? '0', unit)} / ${show(p.v2 ?? '5', unit)}`;
      if (p.wave === 'step') return `step to ${show(p.v2 ?? '5', unit)}`;
      return show(p.dc ?? '0', unit);
    }
    case 'Q': return `${p.polarity === 'pnp' ? 'PNP' : 'NPN'} β=${p.bf ?? '100'}`;
    default: return '';
  }
}

/** The whole drawing of one part: symbol, polarity marks and text. */
export function drawPart(part) {
  const rot = part.rot ?? 0;
  const transform = `rotate(${rot * 90})${part.mirror ? ' scale(1 -1)' : ''}`;
  const group = s('g', { transform: `translate(${part.x} ${part.y})` });
  group.append(s('g', { transform, class: 'symbol' }, BODIES[part.type](part)));

  // Polarity marks are drawn as strokes: they turn with the part but stay upright.
  const mark = (dx, dy, plus) => {
    const [x, y] = turn([dx, dy], rot, part.mirror);
    const strokes = [line(x - 0.28, y, x + 0.28, y), plus && line(x, y - 0.28, x, y + 0.28)];
    group.append(s('g', { class: 'symbol mark' }, strokes));
  };
  if (part.type === 'V') {
    mark(-0.55, 0, true);
    mark(0.55, 0, false);
  }
  if (part.type === 'OPAMP') {
    mark(-1.4, 1, true);
    mark(-1.4, -1, false);
    group.append(s('text', { x: 0.4, y: 2.4, class: 'name', 'text-anchor': 'middle' }, part.name));
  } else if (part.type === 'P') {
    group.append(s('text', { x: 0.45, y: -0.55, class: 'probe-name' }, part.name));
  } else if (part.type === 'Q') {
    // Beside the body, on the side away from the base lead.
    const left = rot === 2;
    const x = left ? -1.45 : 1.45;
    const anchor = left ? 'end' : 'start';
    group.append(
      s('text', { x, y: -0.25, 'text-anchor': anchor, class: 'name' }, part.name),
      s('text', { x, y: 0.85, 'text-anchor': anchor, class: 'value' }, caption(part)),
    );
  } else if (part.type !== 'GND') {
    const value = caption(part);
    const vertical = rot % 2 === 1;
    const x = vertical ? 1.45 : 0;
    const anchor = vertical ? 'start' : 'middle';
    group.append(
      s('text', { x, y: vertical ? -0.25 : -1.35, 'text-anchor': anchor, class: 'name' }, part.name),
      s('text', { x, y: vertical ? 0.85 : 1.9, 'text-anchor': anchor, class: 'value' }, value),
    );
  }
  return group;
}
