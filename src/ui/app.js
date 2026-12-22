/** Wires the page together: tools, drawing, analyses, files. */
import { h, s } from './dom.js';
import { Editor } from './editor.js';
import { drawPart } from './symbols.js';
import { renderProperties } from './properties.js';
import { ResultsView, dcNotes, download } from './results.js';
import { PART_TYPES, serialize, deserialize, emptySchematic } from '../schematic/model.js';
import { EXAMPLES } from '../schematic/examples.js';
import { extractNetlist } from '../schematic/netlist.js';
import { runAnalysis, suggestStopTime, describeSystem } from '../analysis/run.js';
import { toSpice } from '../engine/spice.js';
import { formatValue, parseValue } from '../schematic/units.js';

const $ = (id) => document.getElementById(id);
const STORE = 'circuit-lab:drawing';
const MODES = [['dc', 'DC'], ['tran', 'Transient'], ['ac', 'Frequency'], ['sweep', 'DC sweep'], ['matrix', 'Matrix']];
const TOOLS = [['select', 'Select'], ['wire', 'Wire'], ['R', 'Resistor'], ['C', 'Capacitor'], ['L', 'Inductor'], ['V', 'Voltage'], ['I', 'Current'], ['D', 'Diode'], ['Q', 'Transistor'], ['OPAMP', 'Op-amp'], ['GND', 'Ground'], ['P', 'Probe']];

// What each analysis form holds, as typed.
const form = {
  dc: {},
  tran: { tstop: '', start: 'zero' },
  ac: { start: '10', stop: '100k', perDecade: '40' },
  sweep: { source: '', from: '-5', to: '5', points: '201' },
  matrix: {},
};
let mode = 'dc';
let live = false; // once an analysis has run, edits run it again
let timer = null;

const results = new ResultsView($('results'));
const editor = new Editor($('canvas'), {
  onChange: () => { store(); showProperties(); refresh(); },
  onSelect: () => showProperties(),
  onHint: (text) => { $('hint').textContent = text; },
});
editor.onTool = setTool;

// ------------------------------------------------------------------ tools

function toolIcon(type) {
  const svg = s('svg', { viewBox: '-3.4 -2.2 6.8 4.4', 'aria-hidden': 'true' });
  if (type === 'select') svg.append(s('path', { d: 'M-0.8 -1.6L1 0.4L0.1 0.5L0.6 1.6L0 1.8L-0.5 0.7L-1.1 1.3Z' }));
  else if (type === 'wire') svg.append(s('path', { d: 'M-2 1L0 1L0 -1L2 -1' }), s('circle', { cx: -2, cy: 1, r: 0.3 }), s('circle', { cx: 2, cy: -1, r: 0.3 }));
  else {
    const shift = type === 'GND' ? -0.7 : 0;
    const part = drawPart({ type, name: '', x: 0, y: shift, rot: 0, props: {} });
    // Icons show the symbol only, not the name and value.
    part.querySelectorAll('.name, .value, .probe-name').forEach((n) => n.remove());
    if (type === 'P') part.append(s('path', { d: 'M0 0L1.4 -1.2H2.6', fill: 'none' }));
    svg.append(part);
  }
  return svg;
}

for (const [type, label] of TOOLS) {
  $('tools').append(h('button', { type: 'button', 'data-tool': type, 'aria-pressed': String(type === 'select'), onclick: () => setTool(type) }, toolIcon(type), label));
}

function setTool(type) {
  editor.setTool(type);
  for (const button of $('tools').children) button.setAttribute('aria-pressed', String(button.dataset.tool === type));
}

// ------------------------------------------------------------------ drawing

let formTimer = null;

function showProperties() {
  const part = editor.selectedPart;
  $('rotate').disabled = $('mirror').disabled = !part;
  $('delete').disabled = !editor.selection;
  $('undo').disabled = !editor.past.length;
  $('redo').disabled = !editor.future.length;
  // Rebuilt a moment later: a change made by tabbing out of a field must not
  // remove the field the focus is on its way to.
  clearTimeout(formTimer);
  formTimer = setTimeout(renderForm);
}

function renderForm() {
  const focused = document.activeElement?.id?.startsWith('prop-') ? document.activeElement.id : null;
  renderProperties($('properties'), editor.selectedPart, {
    onProps: (props) => editor.updateSelected({ props }),
    onName: (name) => editor.updateSelected({ name }),
  });
  if (!focused) return;
  const field = document.getElementById(focused);
  field?.focus();
  field?.select?.();
}

function store() {
  try { localStorage.setItem(STORE, serialize(editor.schematic)); } catch { /* storage may be unavailable */ }
}

function open(schematic, analysis, options) {
  editor.load(schematic, options);
  editor.notes = [];
  editor.bad = new Set();
  results.chosen = null;
  results.colors.clear();
  results.clear('Run an analysis to see results here.');
  live = false;
  form.tran.tstop = '';
  form.sweep.source = '';
  if (analysis) {
    for (const [key, value] of Object.entries(analysis)) {
      if (key !== 'type') form[analysis.type][key] = key === 'start' && analysis.type === 'tran' ? value : String(value);
    }
  }
  setMode(analysis?.type ?? 'dc');
  store();
  showProperties();
}

// ------------------------------------------------------------------ analysis

for (const [id, label] of MODES) {
  $('tabs').append(h('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'data-mode': id, onclick: () => { setMode(id); if (live) run(); } }, label));
}

function setMode(next) {
  mode = next;
  for (const tab of $('tabs').children) tab.setAttribute('aria-selected', String(tab.dataset.mode === mode));
  editor.notes = [];
  editor.render();
  results.clear('Run an analysis to see results here.');
  say('');
  showSettings();
}

function say(text, isError = false) {
  $('message').textContent = text;
  $('message').className = isError ? 'error' : '';
}

function input(key, label, hint) {
  const field = h('input', { id: `set-${key}`, value: form[mode][key], placeholder: hint, autocomplete: 'off', oninput: (e) => { form[mode][key] = e.target.value; } });
  return h('div', { class: 'field' }, h('label', { for: `set-${key}` }, label), field);
}

function choice(key, label, options) {
  return h('div', { class: 'field' }, h('label', { for: `set-${key}` }, label),
    h('select', { id: `set-${key}`, onchange: (e) => { form[mode][key] = e.target.value; if (live) run(); } },
      options.map(([value, text]) => h('option', { value, selected: form[mode][key] === value }, text))));
}

function sources() {
  return editor.schematic.parts.filter((p) => p.type === 'V' || p.type === 'I').map((p) => p.name);
}

function showSettings() {
  const rows = [];
  if (mode === 'dc') rows.push(h('p', { class: 'muted' }, 'Voltages and currents once everything has settled. Capacitors are open and inductors are shorts.'));
  if (mode === 'tran') {
    rows.push(input('tstop', 'Stop time (s)', `auto: ${formatValue(suggestStopTime(editor.schematic), 's', 2)}`),
      choice('start', 'Start from', [['zero', 'Power on at t = 0'], ['op', 'Settled DC point']]));
  }
  if (mode === 'ac') rows.push(input('start', 'From (Hz)'), input('stop', 'To (Hz)'), input('perDecade', 'Points per decade'));
  if (mode === 'sweep') {
    const names = sources();
    if (!names.includes(form.sweep.source)) form.sweep.source = names[0] ?? '';
    rows.push(choice('source', 'Sweep source', names.map((n) => [n, n])), input('from', 'From'), input('to', 'To'), input('points', 'Points'));
  }
  if (mode === 'matrix') rows.push(h('p', { class: 'muted' }, 'The equations the solver builds: A x = z, one row per node and one per voltage source, inductor or op-amp.'));
  rows.push(h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary', id: 'run' }, mode === 'matrix' ? 'Show equations' : 'Run')));
  $('settings').replaceChildren(...rows);
}

$('settings').addEventListener('submit', (event) => { event.preventDefault(); live = true; run(); });

function settings() {
  const number = (text, what) => {
    const value = parseValue(text);
    if (Number.isNaN(value)) throw new Error(`${what}: "${text}" is not a number.`);
    return value;
  };
  if (mode === 'tran') {
    const tstop = form.tran.tstop.trim() ? number(form.tran.tstop, 'Stop time') : suggestStopTime(editor.schematic);
    return { type: 'tran', tstop, start: form.tran.start };
  }
  if (mode === 'ac') return { type: 'ac', start: number(form.ac.start, 'From'), stop: number(form.ac.stop, 'To'), perDecade: number(form.ac.perDecade, 'Points per decade') };
  if (mode === 'sweep') return { type: 'sweep', source: form.sweep.source, from: number(form.sweep.from, 'From'), to: number(form.sweep.to, 'To'), points: number(form.sweep.points, 'Points') };
  return { type: 'dc' };
}

function run() {
  clearTimeout(timer);
  editor.notes = [];
  editor.bad = new Set();
  try {
    if (mode === 'matrix') showMatrix();
    else {
      const result = runAnalysis(editor.schematic, settings());
      results.show(result);
      if (result.type === 'dc') editor.notes = dcNotes(editor.schematic, result);
      say(result.notes.join('\n'));
    }
  } catch (error) {
    results.clear('No result.');
    editor.bad = new Set(error.elements ?? []);
    say(error.message, true);
    if (error.name !== 'SimulationError' && error.name !== 'Error') console.error(error);
  }
  editor.render();
}

/** Runs the current analysis again shortly after the drawing changes. */
function refresh() {
  if (mode === 'sweep' || mode === 'tran') {
    const typed = document.activeElement?.id;
    showSettings();
    if (typed?.startsWith('set-')) document.getElementById(typed)?.focus();
  }
  editor.notes = [];
  editor.bad = new Set();
  editor.render();
  if (!live) return;
  clearTimeout(timer);
  timer = setTimeout(run, 250);
}

function showMatrix() {
  const system = describeSystem(extractNetlist(editor.schematic).elements);
  const cell = (v) => h('td', { class: v === 0 ? 'zero' : undefined }, v === 0 ? '·' : String(Number(v.toPrecision(4))));
  const table = h('table', { class: 'matrix' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Row'), system.unknowns.map((u) => h('th', {}, u)), h('th', {}, 'z'), h('th', {}, 'solution x'))),
    h('tbody', {}, system.A.map((row, i) => h('tr', {}, h('td', {}, system.rows[i]), row.map(cell), cell(system.z[i]),
      h('td', {}, `${system.unknowns[i]} = ${Number(system.x[i].toPrecision(5))}`)))));
  results.clear();
  results.root.replaceChildren(
    h('p', { class: 'muted' }, system.linearised
      ? 'A x = z, with each diode and op-amp replaced by its straight-line approximation at the solution.'
      : 'A x = z. Each column is one unknown; multiplying a row by x gives that row of z.'),
    h('div', { class: 'scroll' }, table),
  );
  say('');
}

// ------------------------------------------------------------------ files

for (const example of EXAMPLES) $('examples').append(h('option', { value: example.id }, example.title));
$('examples').prepend(h('option', { value: '', selected: true }, 'Choose…'));
$('examples').addEventListener('change', (event) => {
  const example = EXAMPLES.find((e) => e.id === event.target.value);
  if (!example) return;
  setTool('select');
  open(structuredClone(example.schematic), example.analysis, { keepHistory: true });
  live = true;
  run();
  say([example.about, $('message').textContent].filter(Boolean).join('\n'), $('message').className === 'error');
});

$('new').addEventListener('click', () => { open(emptySchematic(), null, { keepHistory: true }); $('examples').value = ''; });
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    if (file.size > 500000) throw new Error('That file is too large to be a drawing.');
    open(deserialize(await file.text()), null, { keepHistory: true });
    say(`Opened ${file.name}.`);
  } catch (error) { say(`Could not open the file. ${error.message}`, true); }
  event.target.value = '';
});
$('save').addEventListener('click', () => download('circuit.json', serialize(editor.schematic), 'application/json'));
$('export').addEventListener('click', () => {
  try {
    const { elements } = extractNetlist(editor.schematic);
    download('circuit.cir', ['Circuit Lab export', ...toSpice(elements).lines, '* add analysis commands here, for example: .op', '.end', ''].join('\n'), 'text/plain');
  } catch (error) { say(error.message, true); }
});

const toBase64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromBase64 = (text) => new TextDecoder().decode(Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)));

$('share').addEventListener('click', async () => {
  const link = `${location.origin}${location.pathname}#c=${toBase64(serialize(editor.schematic))}`;
  try {
    await navigator.clipboard.writeText(link);
    say('Link copied. Anyone who can open this page gets the same drawing.');
  } catch {
    history.replaceState(null, '', link);
    say('Copy the address from the address bar to share this drawing.');
  }
});

/** Opens the drawing in the address, keeping the current one one Undo away. */
function fromLink() {
  if (!location.hash.startsWith('#c=')) return false;
  try {
    open(deserialize(fromBase64(location.hash.slice(3))), null, { keepHistory: true });
    history.replaceState(null, '', location.pathname);
    say('Opened the shared drawing. Undo brings back the one you had.');
    return true;
  } catch (error) {
    say(`That link could not be read. ${error.message}`, true);
    return false;
  }
}

// ------------------------------------------------------------------ keys and buttons

$('undo').addEventListener('click', () => editor.undo());
$('redo').addEventListener('click', () => editor.redo());
$('rotate').addEventListener('click', () => editor.rotate());
$('mirror').addEventListener('click', () => editor.mirror());
$('delete').addEventListener('click', () => editor.remove());
$('fit').addEventListener('click', () => editor.fit());

const KEYS = { w: 'wire', r: 'R', c: 'C', l: 'L', v: 'V', i: 'I', d: 'D', q: 'Q', o: 'OPAMP', g: 'GND', p: 'P', s: 'select' };

document.addEventListener('keydown', (event) => {
  if (event.target.closest('input, select, textarea')) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) {
    if (key === 'z') { event.preventDefault(); if (event.shiftKey) editor.redo(); else editor.undo(); }
    if (key === 'y') { event.preventDefault(); editor.redo(); }
    return;
  }
  if (event.altKey) return;
  const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
  if (event.target === $('canvas') && arrows[key]) { event.preventDefault(); editor.nudge(...arrows[key]); return; }
  if (key === 'escape') editor.escape();
  else if (key === 'delete' || key === 'backspace') editor.remove();
  // R rotates a selected part; with nothing selected it picks the resistor.
  else if (key === 'r' && editor.selectedPart) editor.rotate();
  else if (key === 'f' && editor.selectedPart) editor.mirror();
  else if (KEYS[key]) setTool(KEYS[key]);
});

// ------------------------------------------------------------------ start

results.clear('Run an analysis to see results here.');
let saved = null;
try { saved = localStorage.getItem(STORE); } catch { /* storage may be unavailable */ }
let restored = false;
if (saved) {
  try {
    const drawing = deserialize(saved);
    if (drawing.parts.length) { open(drawing, null); restored = true; }
  } catch { /* an old or damaged copy is ignored */ }
}
// A shared link is applied on top of the saved drawing, never instead of it.
if (!restored && !location.hash.startsWith('#c=')) {
  const first = EXAMPLES.find((e) => e.id === 'rc-lowpass');
  open(structuredClone(first.schematic), first.analysis);
  $('examples').value = first.id;
  live = true;
  run();
  say(first.about);
}
fromLink();
window.addEventListener('hashchange', fromLink);

// Used by the browser tests to aim at grid points.
window.circuitLab = { editor, extract: () => extractNetlist(editor.schematic) };
