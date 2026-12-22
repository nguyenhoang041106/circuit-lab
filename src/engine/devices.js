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
  // A tiny Is pushes the knee higher, so the limit has to move up with it.
  const vmax = nvt * Math.min(700, Math.max(80, Math.log(1 / is) + 10));
  const e = Math.exp(Math.min(v, vmax) / nvt);
  let i = is * (e - 1);
  const g = (is * e) / nvt;
  if (v > vmax) i += g * (v - vmax);
  return { i: i + gmin * v, g: g + gmin };
}

export function bjtParams(el) {
  return { is: el.is ?? 1e-14, bf: el.bf ?? 100, br: el.br ?? 1, sign: el.polarity === 'pnp' ? -1 : 1 };
}

/**
 * Ebers-Moll transistor in "transport" form. Voltages are given in the NPN
 * sense (a PNP has all its voltages and currents negated by the caller).
 * Returns the currents into collector and base, each with its slopes
 * [d/dvbe, d/dvbc].
 */
export function bjt(vbe, vbc, { is, bf, br }) {
  const junction = { is, n: 1 };
  const forward = diode(vbe, junction, 0);
  const reverse = diode(vbc, junction, 0);
  return {
    ic: forward.i - reverse.i * (1 + 1 / br),
    ib: forward.i / bf + reverse.i / br,
    dic: [forward.g, -reverse.g * (1 + 1 / br)],
    dib: [forward.g / bf, reverse.g / br],
  };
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
    vpos,
    vneg,
    mid: (vpos + vneg) / 2,
    // Time constant of the single pole; zero means unlimited bandwidth.
    tau: gbw > 0 ? gain / (2 * Math.PI * gbw) : 0,
  };
}

/** The pole term at DC: no history, so the output simply equals the amplified input. */
export const NO_POLE = { factor: 1, rhs: 0 };

/**
 * Which part of its range the op-amp is in for differential input vd:
 * +1 at the upper rail, -1 at the lower rail, 0 amplifying.
 * The output solves factor * v = mid + gain * vd + rhs, then is clipped to the rails.
 */
export function opampRegion(vd, { gain, mid, vpos, vneg }, { factor, rhs }) {
  const target = (mid + gain * vd + rhs) / factor;
  return target > vpos ? 1 : target < vneg ? -1 : 0;
}

/**
 * A jump from one rail straight to the other is replaced by the point in the
 * middle of the amplifying region, so Newton cannot bounce between the rails.
 */
export function limitOpamp(vdNew, vdOld, params, pole) {
  if (opampRegion(vdNew, params, pole) * opampRegion(vdOld, params, pole) >= 0) return vdNew;
  return (params.mid * (pole.factor - 1) - pole.rhs) / params.gain;
}
