/**
 * Source waveforms. A source holds `wave`, one of
 *   { type: 'dc', value }
 *   { type: 'sine', offset, amplitude, freq, delay, phase }   phase in degrees
 *   { type: 'pulse', v1, v2, delay, rise, fall, width, period }
 *   { type: 'step', v1, v2, time, rise }
 */
const MIN_EDGE = 1e-9;

export function valueAt(wave, t) {
  if (!wave) return 0;
  switch (wave.type) {
    case 'dc':
      return wave.value ?? 0;
    case 'sine': {
      const { offset = 0, amplitude = 1, freq = 1000, delay = 0, phase = 0 } = wave;
      const rad = (phase * Math.PI) / 180;
      if (t < delay) return offset + amplitude * Math.sin(rad);
      return offset + amplitude * Math.sin(2 * Math.PI * freq * (t - delay) + rad);
    }
    case 'pulse': {
      const { v1 = 0, v2 = 1, delay = 0, width = 0.5e-3, period = 1e-3 } = wave;
      const rise = Math.max(wave.rise ?? 0, MIN_EDGE);
      const fall = Math.max(wave.fall ?? 0, MIN_EDGE);
      if (t <= delay) return v1;
      const local = period > 0 ? (t - delay) % period : t - delay;
      if (local < rise) return v1 + ((v2 - v1) * local) / rise;
      if (local <= rise + width) return v2;
      if (local < rise + width + fall) return v2 + ((v1 - v2) * (local - rise - width)) / fall;
      return v1;
    }
    case 'step': {
      const { v1 = 0, v2 = 1, time = 0 } = wave;
      const rise = Math.max(wave.rise ?? 0, MIN_EDGE);
      if (t <= time) return v1;
      if (t >= time + rise) return v2;
      return v1 + ((v2 - v1) * (t - time)) / rise;
    }
    default:
      return 0;
  }
}

/** The first time after `t` at which the waveform has a corner, or Infinity. */
export function nextBreakpoint(wave, t) {
  if (!wave) return Infinity;
  const after = (times) => times.find((x) => x > t * (1 + 1e-12) + 1e-15) ?? Infinity;
  if (wave.type === 'sine') return after([wave.delay ?? 0]);
  if (wave.type === 'step') {
    const time = wave.time ?? 0;
    return after([time, time + Math.max(wave.rise ?? 0, MIN_EDGE)]);
  }
  if (wave.type === 'pulse') {
    const { delay = 0, width = 0.5e-3, period = 1e-3 } = wave;
    const rise = Math.max(wave.rise ?? 0, MIN_EDGE);
    const fall = Math.max(wave.fall ?? 0, MIN_EDGE);
    const edges = [0, rise, rise + width, rise + width + fall];
    if (!(period > 0)) return after(edges.map((e) => delay + e));
    const first = Math.max(0, Math.floor((t - delay) / period) - 1);
    const times = [];
    for (let k = first; k < first + 4; k++) {
      for (const e of edges) if (e < period) times.push(delay + k * period + e);
    }
    return after(times);
  }
  return Infinity;
}
