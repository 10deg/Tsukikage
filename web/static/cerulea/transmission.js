import {sha256} from './integrity.js';
import {rayMapping} from './refraction.js';

// Derived from the pinned Cerulea medium and CIE data by
// tools/build_cerulea_transmission.py. Samples cluster around the horizon.
const SIZE = 2049;
const SPECTRAL_SIZE = 81;
const OPTICAL_STRIDE = 8;
const SPECTRAL_STRIDE = 6;
const HASH = '88771052c2007472431088c8dd522b7fb2c6d4d4da193c9ae1fd60e1ec15d11f';
let pending;

async function fetchTransmission() {
  const response = await fetch(new URL('./transmission.bin', import.meta.url));
  if (!response.ok) throw new Error(`大气透过率数据加载失败（HTTP ${response.status}）`);
  const bytes = await response.arrayBuffer();
  const view = new DataView(bytes);
  const opticalCount = SIZE * OPTICAL_STRIDE;
  const spectralCount = SPECTRAL_SIZE * SPECTRAL_STRIDE;
  if (bytes.byteLength !== 8 + Float64Array.BYTES_PER_ELEMENT * (opticalCount + spectralCount) ||
      view.getUint32(0, true) !== SIZE || view.getUint32(4, true) !== SPECTRAL_SIZE ||
      await sha256(bytes) !== HASH) {
    throw new Error('大气透过率数据校验失败');
  }
  const read = (offset, length) => Float64Array.from(
    {length}, (_, index) => view.getFloat64(8 + 8 * (offset + index), true),
  );
  return {optical: read(0, opticalCount), spectral: read(opticalCount, spectralCount)};
}

export function loadTransmission() {
  if (!pending) {
    pending = fetchTransmission().catch(error => {
      pending = undefined;
      throw error;
    });
  }
  return pending;
}

function integrate(output, pixel, spectral, air, ozone, aerosol, detector) {
  let x = 0, y = 0, z = 0;
  for (let wavelength = 0; wavelength < spectral.length; wavelength += SPECTRAL_STRIDE) {
    const depth = air * spectral[wavelength] +
      ozone * spectral[wavelength + 1] + aerosol * spectral[wavelength + 2];
    const throughput = Math.exp(-depth);
    x += throughput * spectral[wavelength + 3];
    y += throughput * spectral[wavelength + 4];
    z += throughput * spectral[wavelength + 5];
  }
  // Match the sky's XYZ-to-sRGB basis. Keep out-of-gamut linear values until
  // the whole scene, including the sky, has been combined and tone mapped.
  output[pixel]     = (3.2406 * x - 1.5372 * y - 0.4986 * z) * detector;
  output[pixel + 1] = (-0.9689 * x + 1.8758 * y + 0.0415 * z) * detector;
  output[pixel + 2] = (0.0557 * x - 0.2040 * y + 1.0570 * z) * detector;
}

// Sampled at apparent elevation 90° * (index / (size - 1))². Interpolate
// the optical columns before spectral integration. 0 and 1 select Cerulea's
// straight and standard curved rays. Other strengths are sensitivity tests.
export function solarRadiance({optical, spectral}, aod, ozone, strength = 1) {
  if (!Number.isFinite(aod) || aod < 0 || aod > 0.3 || (ozone !== 0 && ozone !== 300)) {
    throw new RangeError('大气光学参数超出演示模型范围');
  }
  // Keep small angular differences separate from absolute elevation so
  // zoomed views retain precision near the zenith as well as at moonset.
  const rays = new Float32Array(SIZE * 4);
  const ozoneScale = ozone / 300;
  for (let row = 0; row < SIZE; row++) {
    const ray = row * OPTICAL_STRIDE;
    const pixel = row * 4;
    const column = k => optical[ray + k] + strength * (optical[ray + k + 3] - optical[ray + k]);
    integrate(rays, pixel, spectral, column(0), column(1) * ozoneScale,
      column(2) * aod, 1 + strength * (optical[ray + 7] - 1));
    rays[pixel + 3] = strength * (optical[ray + 6] - 90 * (row / (SIZE - 1)) ** 2);
  }
  return {size: SIZE, rays, mapping: rayMapping(rays, strength)};
}
