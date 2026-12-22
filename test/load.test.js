/** A file or link may hold anything, so loading has to refuse what the editor could not have made. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { deserialize } from '../src/schematic/model.js';

const load = (part) => () => deserialize(JSON.stringify({ parts: [{ type: 'R', name: 'R1', x: 0, y: 0, rot: 0, props: {}, ...part }], wires: [] }));

test('an unknown waveform is refused', () => {
  assert.throws(load({ type: 'V', name: 'V1', props: { wave: 'triangle' } }), /bad setting/);
  assert.doesNotThrow(load({ type: 'V', name: 'V1', props: { wave: 'pulse' } }));
});

test('an unknown transistor kind is refused', () => {
  assert.throws(load({ type: 'Q', name: 'Q1', props: { polarity: 'fet' } }), /bad setting/);
});

test('a probe may not take the name of ground', () => {
  assert.throws(load({ type: 'P', name: '0' }), /bad part name/);
});

test('a rotation that is not a quarter turn is read as none', () => {
  assert.equal(load({ rot: 7 })().parts[0].rot, 0);
});
