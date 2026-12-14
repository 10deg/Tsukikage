// Offline spherical transport on the same world grid as Cerulea.
// The file stores little-endian half-float log2(XYZ), indexed by ozone,
// aerosol, geometric solar elevation, view cosine and relative azimuth.
import {sha256} from './integrity.js';

const HASH = '1b66c7766e0c761981d4438b45d8f52dd1ba212b2c7fc2a843c723a64108e4fc';
const FIRST = -24, COUNT = 41, STEP = .5;
let pending;

async function readTable(fetchAsset, entries) {
  const bytes = await fetchAsset('twilight.bin');
  if (bytes.byteLength !== entries * 2 || await sha256(bytes) !== HASH) {
    throw new Error('晨昏蒙影数据校验失败');
  }
  const view = new DataView(bytes);
  const values = new Float32Array(entries);
  for (let i = 0; i < entries; ++i) {
    const bits = view.getUint16(2 * i, true);
    const e = bits >> 10 & 31, f = bits & 1023;
    values[i] = (bits >> 15 ? -1 : 1) * (e ? (1024 + f) * 2 ** (e - 25) : f * 2 ** -24);
  }
  return values;
}

export function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Shape-preserving cubic interpolation in log radiance. A shared tangent
// at each height keeps the evening and morning sweeps time reversible.
function slope(a, b) {
  return a * b > 0 ? 2 * a * b / (a + b) : 0;
}

export async function twilightSky(fetchAsset, manifest, elevation, aodIndex, weight, ozone) {
  const width = manifest.azimuth.length, height = manifest.mu.length;
  const stride = width * height * 3;
  const data = new Float32Array(width * height * 4);
  if (elevation > FIRST) {
    const profiles = manifest.aods.length;
    const block = COUNT * stride;
    if (!pending) {
      pending = readTable(fetchAsset, block * profiles * 2)
        .catch(error => { pending = null; throw error; });
    }
    const table = await pending;
    const sample = Math.min(COUNT - 1, (elevation - FIRST) / STEP);
    const h = Math.min(COUNT - 2, Math.floor(sample)), t = sample - h;
    const offset = ((ozone ? profiles : 0) + aodIndex) * block;
    const at = i => table[i] + (table[i + block] - table[i]) * weight;
    const fade = smooth(FIRST, FIRST + STEP, elevation);
    for (let i = 0; i < stride; ++i) {
      const idx = offset + h * stride + i;
      const x = at(idx), y = at(idx + stride);
      const left = h ? slope(x - at(idx - stride), y - x) : y - x;
      const right = h + 2 < COUNT ? slope(y - x, at(idx + 2 * stride) - y) : y - x;
      const log = x + t * (left + t * (3 * (y - x) - 2 * left - right
        + t * (2 * (x - y) + left + right)));
      data[i + Math.floor(i / 3)] = fade * 2 ** log;
    }
  }
  return {width, height, data, weight: smooth(-4, -6, elevation)};
}
