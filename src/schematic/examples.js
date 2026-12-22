/** Ready-made circuits. Each is checked by the tests against a value worked out by hand. */
const part = (type, name, x, y, rot = 0, props = {}, mirror = false) => ({ type, name, x, y, rot, mirror, props });
const wire = (x1, y1, x2, y2) => ({ x1, y1, x2, y2 });
/** Straight runs through a list of corner points. */
const path = (...points) => points.slice(1).map((p, k) => wire(points[k][0], points[k][1], p[0], p[1]));

/** A source on the left between a top rail (y = 0) and ground (y = 8). */
const source = (props, x = 0) => ({
  parts: [part('V', 'V1', x, 4, 1, props)],
  wires: [...path([x, 0], [x, 2]), ...path([x, 6], [x, 8])],
});
/** A part hanging from the top rail to the ground rail. */
const shunt = (type, name, x, props, rot = 1) => ({
  parts: [part(type, name, x, 4, rot, props)],
  wires: [...path([x, 0], [x, 2]), ...path([x, 6], [x, 8])],
});
const join = (...pieces) => ({
  parts: pieces.flatMap((p) => p.parts ?? []),
  wires: pieces.flatMap((p) => (Array.isArray(p) ? p : p.wires ?? [])),
});
const parts = (...list) => ({ parts: list });

const sine = (amplitude, freq, extra = {}) => ({ wave: 'sine', amplitude, freq, ...extra });

export const EXAMPLES = [
  {
    id: 'divider',
    title: 'Voltage divider',
    about: 'Two resistors share 10 V in the ratio of their values: 3k of 4k gives 7.5 V.',
    schematic: join(source({ wave: 'dc', dc: '10' }), shunt('R', 'R2', 10, { value: '3k' }),
      parts(part('R', 'R1', 5, 0, 0, { value: '1k' }), part('GND', 'G1', 5, 8), part('P', 'out', 10, 0)),
      path([0, 0], [3, 0]), path([7, 0], [10, 0]), path([0, 8], [10, 8])),
    analysis: { type: 'dc' },
  },
  {
    id: 'wheatstone',
    title: 'Wheatstone bridge',
    about: 'An unbalanced bridge. A small current flows through R5 from a to b.',
    schematic: join(
      parts(part('V', 'V1', 0, 5, 1, { wave: 'dc', dc: '10' }), part('R', 'R1', 8, 2, 1, { value: '1k' }),
        part('R', 'R2', 8, 8, 1, { value: '2k' }), part('R', 'R3', 22, 2, 1, { value: '3k' }),
        part('R', 'R4', 22, 8, 1, { value: '4k' }), part('R', 'R5', 15, 5, 0, { value: '5k' }),
        part('GND', 'G1', 4, 11), part('P', 'a', 8, 5), part('P', 'b', 22, 5)),
      path([0, 3], [0, 0], [22, 0]), path([0, 7], [0, 11], [22, 11]), path([8, 10], [8, 11]), path([22, 10], [22, 11]), path([8, 4], [8, 6]), path([22, 4], [22, 6]),
      path([8, 5], [13, 5]), path([17, 5], [22, 5])),
    analysis: { type: 'dc' },
  },
  {
    id: 'rc-lowpass',
    title: 'RC low-pass filter',
    about: 'Passes slow signals and cuts fast ones. The -3 dB point is at 1/(2πRC) = 159 Hz.',
    schematic: join(source({ wave: 'sine', amplitude: '1', freq: '159', acMag: '1' }), shunt('C', 'C1', 10, { value: '1u' }),
      parts(part('R', 'R1', 5, 0, 0, { value: '1k' }), part('GND', 'G1', 5, 8), part('P', 'in', 0, 0), part('P', 'out', 10, 0)),
      path([0, 0], [3, 0]), path([7, 0], [10, 0]), path([0, 8], [10, 8])),
    analysis: { type: 'ac', start: 1, stop: 100000, perDecade: 40 },
  },
  {
    id: 'rc-step',
    title: 'RC charging',
    about: 'A capacitor charges through a resistor with time constant RC = 1 ms.',
    schematic: join(source({ wave: 'dc', dc: '5' }), shunt('C', 'C1', 10, { value: '1u' }),
      parts(part('R', 'R1', 5, 0, 0, { value: '1k' }), part('GND', 'G1', 5, 8), part('P', 'out', 10, 0)),
      path([0, 0], [3, 0]), path([7, 0], [10, 0]), path([0, 8], [10, 8])),
    analysis: { type: 'tran', tstop: 8e-3, start: 'zero' },
  },
  {
    id: 'rlc',
    title: 'Series RLC resonance',
    about: 'Rings at 1.59 kHz. With R = 20 Ω the quality factor is 5, so the capacitor sees five times the input at resonance.',
    schematic: join(source({ wave: 'dc', dc: '1', acMag: '1' }), shunt('C', 'C1', 16, { value: '1u' }),
      parts(part('R', 'R1', 5, 0, 0, { value: '20' }), part('L', 'L1', 11, 0, 0, { value: '10m' }), part('GND', 'G1', 8, 8), part('P', 'out', 16, 0)),
      path([0, 0], [3, 0]), path([7, 0], [9, 0]), path([13, 0], [16, 0]), path([0, 8], [16, 8])),
    analysis: { type: 'ac', start: 100, stop: 20000, perDecade: 120 },
  },
  {
    id: 'clipper',
    title: 'Diode clipper',
    about: 'Two diodes back to back limit the output to about ±0.7 V.',
    schematic: join(source(sine('5', '1k')), shunt('D', 'D1', 10, {}), shunt('D', 'D2', 15, {}, 3),
      parts(part('R', 'R1', 5, 0, 0, { value: '1k' }), part('GND', 'G1', 5, 8), part('P', 'in', 0, 0), part('P', 'out', 15, 0)),
      path([0, 0], [3, 0]), path([7, 0], [15, 0]), path([0, 8], [15, 8])),
    analysis: { type: 'tran', tstop: 3e-3, start: 'zero' },
  },
  {
    id: 'rectifier',
    title: 'Half-wave rectifier',
    about: 'The diode passes positive half-cycles and the capacitor holds the voltage between them.',
    schematic: join(source(sine('10', '50')), shunt('C', 'C1', 12, { value: '100u' }), shunt('R', 'R1', 19, { value: '1k' }),
      parts(part('D', 'D1', 6, 0, 0), part('GND', 'G1', 6, 8), part('P', 'in', 0, 0), part('P', 'out', 19, 0)),
      path([0, 0], [4, 0]), path([8, 0], [19, 0]), path([0, 8], [19, 8])),
    analysis: { type: 'tran', tstop: 0.1, start: 'zero' },
  },
  {
    id: 'bridge',
    title: 'Bridge rectifier',
    about: 'Four diodes use both half-cycles. The source floats; the load is referenced to ground.',
    schematic: join(
      parts(part('V', 'V1', -3, 3, 1, sine('12', '50')), part('D', 'D1', 10, 0, 3), part('D', 'D2', 16, 0, 3),
        part('D', 'D3', 10, 6, 3), part('D', 'D4', 16, 6, 3), part('C', 'C1', 22, 3, 1, { value: '220u' }),
        part('R', 'R1', 29, 3, 1, { value: '470' }), part('GND', 'G1', 19, 8), part('P', 'out', 19, -2)),
      path([-3, 1], [8, 1], [8, 3], [10, 3]), path([-3, 5], [-3, 10], [13, 10], [13, 3], [16, 3]),
      path([10, 2], [10, 4]), path([16, 2], [16, 4]), path([10, -2], [29, -2], [29, 1]), path([22, -2], [22, 1]),
      path([10, 8], [29, 8], [29, 5]), path([22, 5], [22, 8])),
    analysis: { type: 'tran', tstop: 0.05, start: 'zero' },
  },
  {
    id: 'common-emitter',
    title: 'Transistor amplifier',
    about: 'A common-emitter stage. R1 and R2 set the bias; the gain is close to -Rc x Ic / 25.9 mV because CE bypasses RE.',
    schematic: join(
      parts(part('V', 'VCC', -8, 1, 1, { wave: 'dc', dc: '12' }), part('V', 'V1', -1, 3, 1, sine('5m', '1k', { acMag: '1' })),
        part('C', 'C1', 4, 0, 0, { value: '10u' }), part('R', 'R1', 9, -5, 1, { value: '47k' }),
        part('R', 'R2', 9, 4, 1, { value: '10k' }), part('R', 'RC', 16, -5, 1, { value: '2.2k' }),
        part('Q', 'Q1', 15, 0), part('R', 'RE', 16, 5, 1, { value: '1k' }),
        part('C', 'CE', 22, 5, 1, { value: '100u' }), part('GND', 'G1', 9, 9),
        part('P', 'in', -1, 0), part('P', 'out', 16, -2)),
      path([-8, -1], [-8, -8], [16, -8], [16, -7]), path([9, -8], [9, -7]), path([-8, 3], [-8, 9], [22, 9], [22, 7]),
      path([-1, 0], [-1, 1]), path([-1, 0], [2, 0]), path([6, 0], [9, 0], [13, 0]), path([9, -3], [9, 0], [9, 2]), path([9, 6], [9, 9]),
      path([-1, 5], [-1, 9]), path([16, -3], [16, -2]), path([16, 2], [16, 3]), path([16, 7], [16, 9]),
      path([16, 3], [22, 3])),
    analysis: { type: 'tran', tstop: 0.005, start: 'op' },
  },
  {
    id: 'inverting',
    title: 'Inverting amplifier',
    about: 'Gain is -Rf/Rin = -10. Raise the input above 1.5 V and the output hits the 15 V rails.',
    schematic: join(source(sine('0.5', '1k', { acMag: '1' })),
      parts(part('R', 'R1', 6, 0, 0, { value: '1k' }), part('R', 'R2', 14, -4, 0, { value: '10k' }),
        part('OPAMP', 'U1', 14, 1, 0), part('GND', 'G1', 6, 8), part('P', 'in', 0, 0), part('P', 'out', 21, 1)),
      path([0, 0], [4, 0]), path([8, 0], [11, 0]), path([9, 0], [9, -4], [12, -4]), path([16, -4], [19, -4], [19, 1]),
      path([17, 1], [21, 1]), path([11, 2], [11, 8]), path([0, 8], [11, 8])),
    analysis: { type: 'tran', tstop: 3e-3, start: 'zero' },
  },
  {
    id: 'integrator',
    title: 'Op-amp integrator',
    about: 'A square wave in gives a triangle wave out. R2 keeps the DC level from drifting.',
    schematic: join(source({ wave: 'pulse', v1: '-1', v2: '1', width: '0.5m', period: '1m' }),
      parts(part('R', 'R1', 6, 0, 0, { value: '10k' }), part('C', 'C1', 14, -4, 0, { value: '100n' }),
        part('R', 'R2', 14, -9, 0, { value: '100k' }), part('OPAMP', 'U1', 14, 1, 0), part('GND', 'G1', 6, 8),
        part('P', 'in', 0, 0), part('P', 'out', 21, 1)),
      path([0, 0], [4, 0]), path([8, 0], [11, 0]), path([9, 0], [9, -4], [12, -4]), path([16, -4], [19, -4], [19, 1]),
      path([9, -4], [9, -9], [12, -9]), path([16, -9], [19, -9], [19, -4]),
      path([17, 1], [21, 1]), path([11, 2], [11, 8]), path([0, 8], [11, 8])),
    analysis: { type: 'tran', tstop: 40e-3, start: 'zero' },
  },
  {
    id: 'sallen-key',
    title: 'Sallen-Key low-pass',
    about: 'A second-order Butterworth filter: flat, then 40 dB per decade above 1.1 kHz.',
    schematic: join(source({ wave: 'sine', amplitude: '1', freq: '500', acMag: '1' }), shunt('C', 'C2', 14, { value: '10n' }),
      parts(part('R', 'R1', 5, 0, 0, { value: '10k' }), part('R', 'R2', 11, 0, 0, { value: '10k' }),
        part('C', 'C1', 16, -4, 0, { value: '20n' }), part('OPAMP', 'U1', 21, 1, 0, {}, true),
        part('GND', 'G1', 7, 8), part('P', 'in', 0, 0), part('P', 'out', 28, 1)),
      path([0, 0], [3, 0]), path([7, 0], [9, 0]), path([13, 0], [18, 0]), path([8, 0], [8, -4], [14, -4]),
      path([18, -4], [26, -4], [26, 1]), path([18, 2], [18, 4], [26, 4], [26, 1]), path([24, 1], [28, 1]),
      path([0, 8], [14, 8])),
    analysis: { type: 'ac', start: 10, stop: 100000, perDecade: 40 },
  },
  {
    id: 'oscillator',
    title: 'Square-wave oscillator',
    about: 'An op-amp with positive feedback charges a capacitor to and fro. Period = 2RC ln 3 = 2.2 ms.',
    schematic: join(
      parts(part('OPAMP', 'U1', 12, 0, 0, { vpos: '12', vneg: '-12' }), part('R', 'R3', 12, -5, 0, { value: '10k' }),
        part('R', 'R1', 12, 5, 0, { value: '10k' }), part('R', 'R2', 7, 8, 1, { value: '10k' }),
        part('C', 'C1', 2, 3, 1, { value: '100n', ic: '-1' }), part('GND', 'G1', 4, 12), part('P', 'cap', 6, -1), part('P', 'out', 19, 0)),
      path([15, 0], [19, 0]), path([17, 0], [17, -5], [14, -5]), path([10, -5], [6, -5], [6, -1], [9, -1]),
      path([6, -1], [2, -1], [2, 1]), path([17, 0], [17, 5], [14, 5]), path([10, 5], [7, 5], [7, 1], [9, 1]),
      path([7, 5], [7, 6]), path([7, 10], [7, 12]), path([2, 5], [2, 12], [7, 12])),
    analysis: { type: 'tran', tstop: 12e-3, start: 'zero' },
  },
];
