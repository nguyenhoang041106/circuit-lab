/** The form for the selected part. */
import { h } from './dom.js';
import { PART_TYPES, NAME_PATTERN } from '../schematic/model.js';
import { parseValue } from '../schematic/units.js';

const WAVES = {
  dc: [['dc', 'Level', '0']],
  sine: [['amplitude', 'Amplitude', '1'], ['freq', 'Frequency (Hz)', '1k'], ['offset', 'Offset', '0'], ['phase', 'Phase (°)', '0'], ['delay', 'Delay (s)', '0']],
  pulse: [['v1', 'Low', '0'], ['v2', 'High', '5'], ['width', 'High time (s)', '0.5m'], ['period', 'Period (s)', '1m'], ['delay', 'Delay (s)', '0'], ['rise', 'Rise time (s)', '1u'], ['fall', 'Fall time (s)', '1u']],
  step: [['v1', 'Before', '0'], ['v2', 'After', '5'], ['time', 'Step at (s)', '0']],
};

const FIELDS = {
  R: [['value', 'Resistance (Ω)', '1k']],
  C: [['value', 'Capacitance (F)', '1u'], ['ic', 'Start voltage (V)', '']],
  L: [['value', 'Inductance (H)', '10m'], ['ic', 'Start current (A)', '']],
  D: [['is', 'Saturation current Is (A)', '1e-14'], ['n', 'Ideality n', '1']],
  Q: [['bf', 'Current gain β', '100'], ['br', 'Reverse gain βR', '1'], ['is', 'Saturation current Is (A)', '1e-14']],
  OPAMP: [['gain', 'Open-loop gain', '100k'], ['gbw', 'Gain-bandwidth (Hz)', '1M'], ['vpos', 'Upper rail (V)', '15'], ['vneg', 'Lower rail (V)', '-15']],
};

export function renderProperties(root, part, { onProps, onName }) {
  if (!part) {
    root.replaceChildren(h('p', { class: 'muted' }, 'Select a part to change its value. Drag a part to move it, or drag from a pin to draw a wire.'));
    return;
  }
  const rows = [];
  const field = (id, label, control, extra) => h('div', { class: 'field' }, h('label', { for: `prop-${id}` }, label), control, extra);

  const textField = (key, label, fallback) => {
    const problem = h('span', { class: 'note-text', hidden: true }, 'Not a number. Try 4.7k, 100n or 2e-3.');
    const input = h('input', {
      id: `prop-${key}`,
      value: part.props[key] ?? fallback,
      inputmode: 'text',
      autocomplete: 'off',
      spellcheck: 'false',
      onchange: (event) => {
        const text = event.target.value.trim();
        const ok = (text === '' && key === 'ic') || (text.length <= 32 && !Number.isNaN(parseValue(text)));
        event.target.setAttribute('aria-invalid', String(!ok));
        problem.hidden = ok;
        if (!ok) return;
        const props = { ...part.props, [key]: text };
        if (text === '') delete props[key];
        onProps(props);
      },
    });
    return field(key, label, input, problem);
  };

  if (part.type === 'P') {
    const problem = h('span', { class: 'note-text', hidden: true }, 'Use up to 16 letters, digits, _ + or -.');
    rows.push(field('name', 'Signal name', h('input', {
      id: 'prop-name',
      value: part.name,
      autocomplete: 'off',
      onchange: (event) => {
        const name = event.target.value.trim();
        const ok = NAME_PATTERN.test(name) && name !== '0';
        problem.hidden = ok;
        if (ok) onName(name);
      },
    }), problem));
  }
  if (part.type === 'V' || part.type === 'I') {
    const wave = part.props.wave ?? 'dc';
    rows.push(field('wave', 'Waveform', h('select', { id: 'prop-wave', onchange: (e) => onProps({ ...part.props, wave: e.target.value }) },
      [['dc', 'Constant (DC)'], ['sine', 'Sine'], ['pulse', 'Pulse / square'], ['step', 'Step']].map(([value, text]) => h('option', { value, selected: value === wave }, text)))));
    for (const [key, label, fallback] of WAVES[wave]) rows.push(textField(key, label, fallback));
    rows.push(textField('acMag', 'AC amplitude', '0'), textField('acPhase', 'AC phase (°)', '0'));
  }
  if (part.type === 'Q') {
    const polarity = part.props.polarity ?? 'npn';
    rows.push(field('polarity', 'Type', h('select', { id: 'prop-polarity', onchange: (e) => onProps({ ...part.props, polarity: e.target.value }) },
      [['npn', 'NPN'], ['pnp', 'PNP']].map(([value, text]) => h('option', { value, selected: value === polarity }, text)))));
  }
  for (const [key, label, fallback] of FIELDS[part.type] ?? []) rows.push(textField(key, label, fallback));
  if (part.type === 'GND') rows.push(h('p', { class: 'muted' }, 'The 0 V reference. Every circuit needs one.'));

  const title = part.type === 'P' || part.type === 'GND' ? PART_TYPES[part.type].label : `${PART_TYPES[part.type].label} ${part.name}`;
  root.replaceChildren(h('h2', {}, title), h('div', {}, rows));
}
