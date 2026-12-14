export function autoExposure(scenes, interval, aodWeight, weight) {
  const index = interval * 2;
  const elevationExposure = (i) => Math.log(scenes[i].base_exposure) * (1 - weight)
    + Math.log(scenes[i + 1].base_exposure) * weight;
  return Math.exp((1 - aodWeight) * elevationExposure(index) + aodWeight * elevationExposure(index + 2));
}

// Interpolate the observation meter in log exposure with a shared slope on
// both sides of each solar-elevation sample. Twilight spans several stops per
// degree, so a change in slope is visible on the Moon as well as the sky.
export function observationExposure(manifest, heightIndex, heightWeight, aod0, aod1, ozone, aodWeight) {
  const {heights, byState} = manifest;
  const at = index => {
    const height = heights[index];
    const left = byState.get([aod0, ozone, height].join(','));
    const right = byState.get([aod1, ozone, height].join(','));
    return Math.log(left.base_exposure) * (1 - aodWeight) + Math.log(right.base_exposure) * aodWeight;
  };
  const slope = (before, after, h0, h1) => {
    if (before * after <= 0) return 0;
    const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
    return (w0 + w1) / (w0 / before + w1 / after);
  };
  const i = heightIndex;
  const span = heights[i + 1] - heights[i];
  const y0 = at(i), y1 = at(i + 1);
  const current = (y1 - y0) / span;
  let leftSlope = current, rightSlope = current;
  if (i > 0) {
    const previous = heights[i] - heights[i - 1];
    leftSlope = slope((y0 - at(i - 1)) / previous, current, previous, span);
  }
  if (i + 2 < heights.length) {
    const next = heights[i + 2] - heights[i + 1];
    rightSlope = slope(current, (at(i + 2) - y1) / next, span, next);
  }
  const t = heightWeight;
  return Math.exp((1 - t) ** 2 * ((1 + 2 * t) * y0 + t * span * leftSlope)
    + t ** 2 * ((3 - 2 * t) * y1 - (1 - t) * span * rightSlope));
}

// The diffuse sky meter can gain several stops in minutes around sunset.
// Apply the ceiling to the whole observation. Neither the moon nor the
// background receives an independent gain before the display transform.
export const REFERENCE_SUN_ELEVATION = 1;

export function displayExposure(scene, observation, mode, ev) {
  const compensation = 2 ** ev;
  if (mode === 'fixed') return compensation;
  if (!observation) return scene.autoExposure * compensation;
  const sky = scene.observationExposure;
  const ceiling = scene.referenceExposure;
  // Join the daytime meter to the ceiling with a continuous slope, so the
  // transition is smooth when the Sun reaches the twilight reference.
  const width = ceiling / 4;
  const knee = ceiling - width;
  const adapted = sky <= knee ? sky : knee - width * Math.expm1((knee - sky) / width);
  return adapted * compensation;
}
