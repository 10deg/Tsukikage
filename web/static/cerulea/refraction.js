// Alpha stores geometric minus apparent altitude, in degrees. Use the same
// interpolation as the GPU. Mirroring the tangent below zero is only for
// the dashed outline; there is no physical ray through the ground.
export function rayMapping(rays, strength) {
  const last = rays.length / 4 - 1;
  const horizon = rays[3];
  function geometric(apparent) {
    if (!strength) return apparent;
    const sample = Math.sqrt(Math.min(90, Math.abs(apparent)) / 90) * last;
    const i = Math.min(last - 1, Math.floor(sample));
    const lower = rays[i * 4 + 3];
    let offset = lower + (rays[i * 4 + 7] - lower) * (sample - i);
    if (apparent < 0) {
      const taper = (1 - (apparent / 90) ** 2) ** 2 / (1 + (apparent / 8) ** 2);
      offset = (2 * horizon - offset) * taper;
    }
    return apparent + offset;
  }
  // Invert the monotone beam map once per body or chart sample, not per pixel.
  function apparent(trueHeight) {
    if (!strength || !Number.isFinite(trueHeight)) return trueHeight;
    let lo = -90, hi = 90;
    for (let i = 0; i < 36; ++i) {
      const mid = (lo + hi) * .5;
      if (geometric(mid) < trueHeight) lo = mid;
      else hi = mid;
    }
    return (lo + hi) * .5;
  }
  return {strength, horizon, apparent, geometric};
}
