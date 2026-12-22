import test from 'node:test';
import assert from 'node:assert/strict';
import { parseValue, formatValue } from '../src/schematic/units.js';

test('parses engineering notation the way it is written on parts', () => {
  const cases = { '4.7k': 4700, '4k7': 4700, '100n': 1e-7, '100nF': 1e-7, '10uF': 1e-5, '10µF': 1e-5,
    '1M': 1e6, '1meg': 1e6, '1m': 1e-3, '10mH': 0.01, '1F': 1, '2p': 2e-12, '5f': 5e-15, '2.2e-6': 2.2e-6,
    ' 330 ': 330, '330Ω': 330, '1.5 kohm': 1500, '-5': -5, '.5': 0.5, '50Hz': 50, '1G': 1e9, '2R2': 2.2 };
  for (const [text, expected] of Object.entries(cases)) {
    assert.ok(Math.abs(parseValue(text) - expected) <= Math.abs(expected) * 1e-12, `${text} -> ${parseValue(text)}`);
  }
});

test('accepts a unit written in either case, and R for ohms', () => {
  const cases = { '100R': 100, '10uf': 1e-5, '100nf': 1e-7, '10mh': 0.01, '1khz': 1000, '5v': 5, '2a': 2, '4k7': 4700, '5f': 5e-15 };
  for (const [text, expected] of Object.entries(cases)) {
    assert.ok(Math.abs(parseValue(text) - expected) <= Math.abs(expected) * 1e-12, `${text} -> ${parseValue(text)}`);
  }
});

test('refuses text that is not a number', () => {
  for (const text of ['', 'abc', 'k', '1..2', '1k2k', '10 x', 'Infinity', 'NaN', '1e999']) {
    assert.ok(Number.isNaN(parseValue(text)), `${JSON.stringify(text)} -> ${parseValue(text)}`);
  }
});

test('formats with an engineering prefix', () => {
  assert.equal(formatValue(4700, 'Ω'), '4.7 kΩ');
  assert.equal(formatValue(1e-7, 'F'), '100 nF');
  assert.equal(formatValue(0, 'V'), '0 V');
  assert.equal(formatValue(-0.0025, 'A'), '-2.5 mA');
  assert.equal(formatValue(999999.9, 'Hz'), '1 MHz');
  assert.equal(formatValue(1e-18, 'A'), '0 A');
});
