/** Device equations for the two nonlinear parts, and the step limiting that keeps Newton stable. */

export const VT = (1.380649e-23 * 300.15) / 1.602176634e-19;
export const GMIN = 1e-12;

export function diodeParams(el) {
  return { is: el.is ?? 1e-14, n: el.n ?? 1 };
}

/** Diode current and slope at voltage v (anode minus cathode). */
export function diode(v, { is, n }, gmin) {
  const nvt = n * VT;
  // Past this point the exponential is continued as a straight line, to avoid overflow.
  const vmax = 80 * nvt;
  const e = Math.exp(Math.min(v, vmax) / nvt);
  let i = is * (e - 1);
  const g = (is * e) / nvt;
  if (v > vmax) i += g * (v - vmax);
  return { i: i + gmin * v, g: g + gmin };
}

/** The SPICE "pnjlim" rule: a junction voltage may only climb the exponential logarithmically. */
export function limitJunction(vNew, vOld, { is, n }) {
  const nvt = n * VT;
  const vCrit = nvt * Math.log(nvt / (Math.SQRT2 * is));
  if (vNew > vCrit && Math.abs(vNew - vOld) > 2 * nvt) {
    if (vOld > 0) {
      const arg = 1 + (vNew - vOld) / nvt;
      return arg > 0 ? vOld + nvt * Math.log(arg) : vCrit;
    }
    return nvt * Math.log(vNew / nvt);
  }
  return vNew;
}

export function opampParams(el) {
  const gain = el.gain ?? 1e5;
  const vpos = el.vpos ?? 15;
  const vneg = el.vneg ?? -15;
  const gbw = el.gbw ?? 1e6;
  return {
    gain,
    mid: (vpos + vneg) / 2,
    half: (vpos - vneg) / 2,
    // Time constant of the single pole; zero means unlimited bandwidth.
    tau: gbw > 0 ? gain / (2 * Math.PI * gbw) : 0,
  };
}

/** Output target and slope of an op-amp with differential input vd. */
export function opamp(vd, { gain, mid, half }) {
  const u = (gain * vd) / half;
  const t = Math.tanh(u);
  return { f: mid + half * t, g: gain * (1 - t * t) };
}

/** Keeps the tanh argument from jumping across the whole curve in one iteration. */
export function limitOpamp(vdNew, vdOld, { gain, half }) {
  const uNew = (gain * vdNew) / half;
  const uOld = (gain * vdOld) / half;
  const clip = (u) => Math.max(-20, Math.min(20, u));
  const a = clip(uOld);
  // Beyond |u| = 20 the curve is flat, so moving within that region changes nothing.
  if (Math.abs(clip(uNew) - a) <= 3) return vdNew;
  let next;
  // Crossing from one saturated side to the other goes through the linear region first.
  if (Math.abs(a) > 3 && Math.sign(uNew) !== Math.sign(a)) next = 0;
  else next = a + Math.max(-3, Math.min(3, clip(uNew) - a));
  return (next * half) / gain;
}
