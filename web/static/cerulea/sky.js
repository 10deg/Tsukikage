// Offline Cerulea atlas loader, adapted from the published gh-pages viewer (MIT).
// The original atlas population and decoder, direction interpolation and tone
// mapping are preserved. Moon supplies its own view directions and radiance.
import {sha256} from './integrity.js';
import {vs, fs} from './shaders.js';
import {twilightSky, smooth} from './twilight.js';
import {loadTransmission, solarRadiance} from './transmission.js';
import {autoExposure, observationExposure, displayExposure, REFERENCE_SUN_ELEVATION} from './exposure.js';

export const CERULEA_DEFAULTS = Object.freeze({
  sunElevation: -1,
  aod: 0.05,
  ozone: 300,
  relativeAzimuth: 32,
  elevation: 18,
  horizontalFov: 88,
  exposureMode: 'auto',
  ev: 0,
});

export const CERULEA_SUN_ELEVATION_RANGE = Object.freeze([-90, 90]);
const DAYLIGHT_RANGE = [-6, 90];

const CPU_LIMIT = 32;
const GPU_LIMIT = 24;
const FETCH_LIMIT = 4;
const ASSET_TIMEOUT_MS = 15000;
const RADIANS = Math.PI / 180;
const base = new URL('./', import.meta.url);
const decoded = new Map();
const pending = new Map();
const requests = [];
let loading = 0;
let manifestPromise;

function validateManifest(manifest) {
  if (manifest.format !== 'cerulea-xyz-log8-v1'
      || manifest.display !== 'core-aces-srgb-v1'
      || manifest.reconstruction !== 'xyz-cap-coverage-v1') {
    throw new Error('天空数据版本不匹配');
  }
  const {mu, azimuth, psi, chi, heights, aods, scenes} = manifest;
  const axes = [mu, azimuth, psi, chi, heights, aods];
  const endpoints = [[0, 1], [0, 180], [0, 12], [0, 360], DAYLIGHT_RANGE, [0, 0.3]];
  axes.forEach((axis, index) => {
    if (!Array.isArray(axis) || axis.length < 2 || axis.length > 256
        || axis[0] !== endpoints[index][0] || axis.at(-1) !== endpoints[index][1]
        || axis.some((v, i) => !Number.isFinite(v) || (i > 0 && v <= axis[i - 1]))) {
      throw new Error('天空数据网格无效');
    }
  });
  if (aods.length < 4 || !Array.isArray(scenes) || scenes.length !== heights.length * aods.length * 2) {
    throw new Error('天空场景数据不完整');
  }
  const byState = new Map();
  const files = new Set();
  for (const scene of scenes) {
    const {state, file, bytes} = scene;
    if (!Array.isArray(state) || state.length !== 3
        || !aods.includes(state[0]) || ![0, 300].includes(state[1]) || !heights.includes(state[2])
        || byState.has(state.join(',')) || files.has(file)
        || !/^assets\/[a-zA-Z0-9.\-]+\.bin$/.test(file)
        || !Number.isFinite(scene.base_exposure) || scene.base_exposure <= 0
        || !Number.isInteger(bytes) || bytes < 25 || bytes > 1e6 || !/^[0-9a-f]{64}$/.test(scene.sha256)) {
      throw new Error('天空场景数据无效');
    }
    byState.set(state.join(','), scene);
    files.add(file);
  }
  return {...manifest, axes, byState};
}

async function fetchAsset(path) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ASSET_TIMEOUT_MS);
  try {
    const response = await fetch(new URL(path, base), {signal: controller.signal});
    if (!response.ok) throw new Error(`天空数据 HTTP ${response.status}`);
    return await response.arrayBuffer();
  } finally {
    clearTimeout(timeout);
  }
}

function getManifest() {
  if (!manifestPromise) {
    manifestPromise = fetchAsset('manifest.json')
      .then((bytes) => validateManifest(JSON.parse(new TextDecoder().decode(bytes))))
      .catch((error) => {
        manifestPromise = null;
        throw error;
      });
  }
  return manifestPromise;
}

function bracket(axis, value) {
  let i = 0;
  while (i < axis.length - 2 && axis[i + 1] <= value) i++;
  return i;
}

async function decodeScene(manifest, scene) {
  if (typeof DecompressionStream !== 'function') throw new Error('浏览器不支持天空数据解压');
  const bytes = await fetchAsset(scene.file);
  if (bytes.byteLength !== scene.bytes || await sha256(bytes) !== scene.sha256) {
    throw new Error('天空场景数据校验失败');
  }
  const view = new DataView(bytes, 0, 24);
  const header = Array.from({length: 6}, (_, i) => view.getFloat32(i * 4, true));
  if (!header.every(Number.isFinite) || header.slice(3).some((v) => v <= 0)) {
    throw new Error('天空场景编码无效');
  }
  const inflate = new Blob([new Uint8Array(bytes, 24)]).stream()
    .pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(inflate).arrayBuffer());
  const {mu, azimuth, psi, chi} = manifest;
  const worldPoints = mu.length * azimuth.length;
  const capPoints = psi.length * chi.length;
  if (raw.length !== (worldPoints + capPoints) * 3) throw new Error('天空场景解压长度无效');

  const width = Math.max(azimuth.length, chi.length);
  const height = mu.length + psi.length;
  const data = new Float32Array(width * height * 4);
  const solarHeight = scene.state[2] * RADIANS;
  const polar = psi.map((angle) => angle * RADIANS);
  const azimuthCosines = chi.map((angle) => Math.cos(angle * RADIANS));

  for (let i = 0; i < worldPoints + capPoints; i++) {
    let row, column, coverage = 1;
    if (i < worldPoints) {
      row = Math.floor(i / azimuth.length);
      column = i % azimuth.length;
    } else {
      const k = i - worldPoints;
      const radialIndex = Math.floor(k / chi.length);
      row = mu.length + radialIndex;
      column = k % chi.length;
      const p = polar[radialIndex];
      coverage = Math.cos(p) * Math.sin(solarHeight)
        + Math.sin(p) * azimuthCosines[column] * Math.cos(solarHeight);
    }
    const target = (row * width + column) * 4;
    for (let channel = 0; channel < 3; channel++) {
      const byte = raw[i * 3 + channel];
      data[target + channel] = byte === 0 ? 0 : 2 ** (header[channel] + (byte - 1) * header[channel + 3]);
    }
    data[target + 3] = coverage;
  }
  if (!data.every(Number.isFinite)) throw new Error('天空场景辐亮度无效');
  return {scene, data, width, height};
}

function pumpAssets() {
  while (loading < FETCH_LIMIT && requests.length > 0) {
    const {manifest, scene, resolve, reject} = requests.shift();
    loading++;
    decodeScene(manifest, scene).then(resolve, reject).finally(() => {
      loading--;
      pumpAssets();
    });
  }
}

function loadScene(manifest, scene) {
  const name = scene.file;
  if (decoded.has(name)) {
    const cached = decoded.get(name);
    decoded.delete(name);
    decoded.set(name, cached);
    return Promise.resolve(cached);
  }
  if (pending.has(name)) return pending.get(name);
  const result = new Promise((resolve, reject) => {
    requests.push({manifest, scene, resolve, reject});
    pumpAssets();
  }).then((value) => {
    decoded.set(name, value);
    if (decoded.size > CPU_LIMIT) decoded.delete(decoded.keys().next().value);
    return value;
  }).finally(() => pending.delete(name));
  pending.set(name, result);
  return result;
}

function celestialBasis(azimuth, elevation, sunAzimuth) {
  const a = (azimuth - sunAzimuth) * RADIANS;
  const e = elevation * RADIANS;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const cosE = Math.cos(e);
  const sinE = Math.sin(e);
  return {
    centre: [cosE * cosA, cosE * sinA, sinE],
    right: [-sinA, cosA, 0],
    up: [-sinE * cosA, -sinE * sinA, cosE],
  };
}

function makeTexture(gl, {data, width, height}, options = {}) {
  const {
    filter = gl.NEAREST, internalFormat = gl.RGBA32F,
    format = gl.RGBA, componentType = gl.FLOAT,
  } = options;
  const texture = gl.createTexture();
  if (!texture) throw new Error('无法分配天空纹理');
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, componentType, data);
  if (gl.getError() !== gl.NO_ERROR) {
    gl.deleteTexture(texture);
    throw new Error('无法上传天空或天体纹理');
  }
  return texture;
}

function renderProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      gl.deleteProgram(program);
      throw new Error(`天空着色器编译失败：${info}`);
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`天空着色器链接失败：${info}`);
  }
  return program;
}

export class CeruleaSky {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.glState = null;
    });
  }

  async prepare({sunElevation, aod = CERULEA_DEFAULTS.aod, ozone = CERULEA_DEFAULTS.ozone,
    refraction = 1, example = false}) {
    if (!Number.isFinite(sunElevation) || sunElevation < -90 || sunElevation > 90
        || !Number.isFinite(refraction) || refraction < 0 || refraction > 1.5
        || !Number.isFinite(aod) || aod < 0 || aod > 0.3 || ![0, 300].includes(ozone)) {
      throw new RangeError('太阳高度、折射或大气参数超出真实天空模型范围');
    }
    const manifest = await getManifest();
    // The original example stays pixel-compatible throughout its native range.
    const twilight = sunElevation < (example ? -6 : -4);
    const daylight = Math.max(DAYLIGHT_RANGE[0], sunElevation);
    const heightIndex = bracket(manifest.heights, daylight);
    const heights = manifest.heights.slice(heightIndex, heightIndex + 2);
    const heightWeight = (daylight - heights[0]) / (heights[1] - heights[0]);
    const aodIndex = bracket(manifest.aods, aod);
    const first = Math.max(0, Math.min(manifest.aods.length - 4, aodIndex - 1));
    const nodes = manifest.aods.slice(first, first + 4);
    const interval = aodIndex - first;
    const aodWeight = (aod - nodes[interval]) / (nodes[interval + 1] - nodes[interval]);
    const scenes = nodes.flatMap((node) => heights.map((height) => manifest.byState.get([node, ozone, height].join(','))));
    const referenceIndex = bracket(manifest.heights, REFERENCE_SUN_ELEVATION);
    const referenceHeight = manifest.heights[referenceIndex];
    const referenceWeight = (REFERENCE_SUN_ELEVATION - referenceHeight)
      / (manifest.heights[referenceIndex + 1] - referenceHeight);
    const [atlases, transmission, dusk] = await Promise.all([
      sunElevation < -6 && !example ? [] : Promise.all(scenes.map(scene => loadScene(manifest, scene))),
      loadTransmission(),
      twilight ? twilightSky(fetchAsset, manifest, sunElevation, aodIndex, aodWeight, ozone) : null,
    ]);
    if (example && dusk) dusk.weight = smooth(-6, -7, sunElevation);
    const profileKey = [aod, ozone, refraction].join(',');
    if (this.profileKey !== profileKey) {
      this.profile = solarRadiance(transmission, aod, ozone, refraction);
      this.profileKey = profileKey;
    }
    return {
      manifest, atlases, heights, heightWeight, sunElevation, aod, nodes, interval, ozone, aodWeight, dusk,
      autoExposure: autoExposure(scenes, interval, aodWeight, heightWeight),
      observationExposure: observationExposure(manifest, heightIndex, heightWeight,
        nodes[interval], nodes[interval + 1], ozone, aodWeight),
      referenceExposure: observationExposure(manifest, referenceIndex, referenceWeight,
        nodes[interval], nodes[interval + 1], ozone, aodWeight),
      solarThroughput: this.profile,
    };
  }

  async moonlight(scene, moon) {
    if (!moon?.moonIrradianceRatio || moon.moonElevation <= -6 || scene.sunElevation >= -3) return null;
    const {manifest, nodes, interval, ozone} = scene;
    const h = moon.moonElevation;
    const i = bracket(manifest.heights, h);
    const heights = manifest.heights.slice(i, i + 2);
    // By linearity, illuminate this same medium from the lunar direction
    // using the irradiance integrated over the current phase and distance.
    const atlases = await Promise.all(nodes.slice(interval, interval + 2).flatMap(aod =>
      heights.map(el => loadScene(manifest, manifest.byState.get([aod, ozone, el].join(','))))));
    const scale = moon.moonIrradianceRatio * smooth(-3, -5, scene.sunElevation) * smooth(-6, -5, h);
    return {atlases, heights, weight: (h - heights[0]) / (heights[1] - heights[0]), scale};
  }

  init(manifest) {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('浏览器未提供 WebGL2，无法渲染真实天空');
    if (gl.isContextLost()) throw new Error('WebGL2 正在恢复，请重试');
    const program = renderProgram(gl);
    const width = Math.max(...manifest.axes.slice(0, 4).map((axis) => axis.length));
    const data = new Float32Array(width * 4 * 4);
    manifest.axes.slice(0, 4).forEach((axis, row) => {
      axis.forEach((value, column) => { data[(row * width + column) * 4] = value; });
    });
    const axes = makeTexture(gl, {data, width, height: 4});
    this.glState = {
      gl, program, axes, mipmaps: Boolean(gl.getExtension('EXT_color_buffer_float')), uniforms: new Map(), atlases: new Map(),
      maxViewport: gl.getParameter(gl.MAX_VIEWPORT_DIMS),
      maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    };
  }

  bind(unit, name, texture) {
    const {gl} = this.glState;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    this.uniform('1i', name, unit);
  }

  uniform(type, name, ...values) {
    const {gl, program, uniforms} = this.glState;
    if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(program, name));
    gl[`uniform${type}`](uniforms.get(name), ...values);
  }

  atlasTexture(atlas) {
    const {gl, atlases} = this.glState;
    const key = atlas.scene.file;
    const existing = atlases.get(key);
    const texture = existing ?? makeTexture(gl, atlas);
    atlases.delete(key);
    atlases.set(key, texture);
    return texture;
  }

  bindMoon(moon, sunAzimuth) {
    this.uniform('1i', 'showMoon', Boolean(moon?.texture));
    if (!moon?.texture) return;
    const {gl, maxTexture} = this.glState;
    let cached = this.glState.moon;
    if (cached?.payload !== moon.texture) {
      const {width, height, data} = moon.texture;
      if (!(data instanceof Uint16Array) || data.length !== width * height * 4
          || width < 1 || width > maxTexture || height < 1 || height > maxTexture) {
        throw new Error('月面辐亮度纹理尺寸或数据无效');
      }
      gl.activeTexture(gl.TEXTURE0 + 9);
      const texture = makeTexture(gl, moon.texture, {
        filter: gl.LINEAR, internalFormat: gl.RGBA16F, componentType: gl.HALF_FLOAT,
      });
      // A wide camera can project the entire crescent into just a few
      // pixels. Filter premultiplied linear radiance before tone mapping.
      if (this.glState.mipmaps) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      if (cached) gl.deleteTexture(cached.texture);
      cached = {texture, payload: moon.texture};
      this.glState.moon = cached;
    }
    this.bind(9, 'moonImage', cached.texture);
    const {centre, right, up} = celestialBasis(moon.azimuth, moon.elevation, sunAzimuth);
    const extent = moon.radiusFraction / Math.tan(moon.angularDiameter * RADIANS * .5);
    const {width, height} = moon.texture;
    const side = Math.min(width, height);
    const roll = moon.roll ?? 0;
    this.uniform('3f', 'moonDirection', ...centre);
    this.uniform('3f', 'moonRight', ...right);
    this.uniform('3f', 'moonUp', ...up);
    this.uniform('2f', 'moonExtent', extent * side / width, extent * side / height);
    this.uniform('2f', 'moonRotation', Math.cos(roll), Math.sin(roll));
    this.uniform('2i', 'moonFlip', Boolean(moon.flipX), Boolean(moon.flipY));
    this.uniform('1f', 'moonLimb', Math.sin(moon.angularDiameter * RADIANS * .5));
    this.uniform('1f', 'moonScale', (moon.solarIrradianceScale ?? 1) / Math.PI);
  }

  bindField(unit, name, data) {
    if (!data) return;
    const {gl} = this.glState;
    let cached = this.glState[name];
    if (cached?.payload !== data.data) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      const texture = makeTexture(gl, data);
      if (cached) gl.deleteTexture(cached.texture);
      cached = {texture, payload: data.data};
      this.glState[name] = cached;
    }
    this.bind(unit, name, cached.texture);
  }

  bindAtmosphere(scene, moon, sunAzimuth) {
    const {solarThroughput: profile, dusk, moonlight} = scene;
    this.bindField(10, 'beam', {data: profile.rays, width: profile.size, height: 1});
    this.uniform('1f', 'groundRay', profile.mapping.horizon);
    this.bindField(11, 'twilight', dusk);
    this.uniform('1f', 'twilightWeight', dusk?.weight ?? 0);
    this.uniform('1f', 'moonlightScale', moon && moonlight ? moonlight.scale : 0);
    if (!moon || !moonlight) return;
    const {gl} = this.glState;
    moonlight.atlases.forEach((atlas, i) => {
      gl.activeTexture(gl.TEXTURE0 + 12 + i);
      this.bind(12 + i, `lunarAtlas${i}`, this.atlasTexture(atlas));
    });
    const a = RADIANS * (moon.azimuth - sunAzimuth);
    this.uniform('2f', 'lunarBearing', Math.cos(a), Math.sin(a));
    this.uniform('4f', 'lunarGrid', ...moonlight.heights, moonlight.weight, scene.aodWeight);
    this.uniform('1f', 'lunarHeight', moon.elevation);
  }

  bindSun(sun, sunAzimuth) {
    this.uniform('1i', 'showSun', Boolean(sun));
    if (!sun) return;
    const radius = Math.sin(sun.angularDiameter * RADIANS * .5);
    this.uniform('3f', 'sunDirection', ...celestialBasis(sun.azimuth, sun.elevation, sunAzimuth).centre);
    this.uniform('1f', 'sunRadius', radius);
    this.uniform('1f', 'sunScale', (sun.solarIrradianceScale ?? 1) / (Math.PI * radius ** 2));
  }

  /**
   * Returns a reusable canvas. Width and height are the size of the drawn
   * tile. Optional viewport width/height and x/y select a tile in the full
   * output, measured from the upper left. Draw or copy before the next call.
   */
  draw({
    scene, width, height, viewport = {width, height, x: 0, y: 0},
    sunAzimuth, projection, exposureMode = CERULEA_DEFAULTS.exposureMode,
    ev = CERULEA_DEFAULTS.ev, moon, sun, showHorizon = false, showLimb = showHorizon,
    observation = showHorizon, lineScale = 1,
  }) {
    if (!this.glState) this.init(scene.manifest);
    const {gl, program, axes, maxViewport, atlases} = this.glState;
    if (width < 1 || width > maxViewport[0] || height < 1 || height > maxViewport[1]) {
      throw new RangeError('天空绘制块超出 WebGL2 尺寸');
    }
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    gl.useProgram(program);
    gl.viewport(0, 0, width, height);
    scene.atlases.forEach((atlas, i) => {
      // Texture allocation also binds to the active unit.
      gl.activeTexture(gl.TEXTURE0 + i);
      this.bind(i, `atlas${i}`, this.atlasTexture(atlas));
    });
    while (atlases.size > GPU_LIMIT) {
      const [key, texture] = atlases.entries().next().value;
      atlases.delete(key);
      gl.deleteTexture(texture);
    }
    this.bind(8, 'axes', axes);
    this.uniform('4i', 'counts', ...scene.manifest.axes.slice(0, 4).map((axis) => axis.length));
    this.uniform('2f', 'resolution', width, height);
    this.uniform('4f', 'viewport', viewport.x, viewport.y, viewport.width, viewport.height);
    this.uniform('2f', 'heights', ...scene.heights);
    this.uniform('4f', 'aodNodes', ...scene.nodes);
    this.uniform('1i', 'aodInterval', scene.interval);
    this.uniform('1f', 'heightWeight', scene.heightWeight);
    this.uniform('1f', 'targetHeight', scene.sunElevation);
    this.uniform('1f', 'aodValue', scene.aod);
    const exposure = displayExposure(scene, observation, exposureMode, ev);
    this.uniform('1f', 'exposure', exposure);
    this.uniform('1i', 'visual', observation && exposureMode === 'auto');
    this.uniform('1f', 'solarScale', sun?.solarIrradianceScale ?? 1);
    this.uniform('1i', 'observation', observation);
    this.uniform('1i', 'showHorizon', showHorizon);
    this.uniform('1i', 'showLimb', showLimb);
    this.uniform('1f', 'lineScale', lineScale);
    this.uniform('1i', 'heightMode', scene.heights[1] <= 2 ? 1 : 0);
    this.bindProjection(projection, viewport, sunAzimuth);
    this.bindAtmosphere(scene, moon, sunAzimuth);
    this.bindMoon(moon, sunAzimuth);
    this.bindSun(sun, sunAzimuth);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('真实天空渲染失败');
    return this.canvas;
  }

  bindProjection(projection, viewport, sunAzimuth) {
    if (projection.type === 'perspective') {
      const {
        azimuth, elevation, centreX = viewport.width / 2, centreY = viewport.height / 2,
        fov = CERULEA_DEFAULTS.horizontalFov,
        tanPerPixel = 2 * Math.tan(fov * RADIANS / 2) / viewport.width,
      } = projection;
      this.uniform('1i', 'perspective', 1);
      this.uniform('3f', 'camera', centreX, centreY, tanPerPixel);
      this.uniform('3f', 'yawPitchSun', azimuth, elevation, sunAzimuth);
    } else {
      const {azMin, azMax, elMin, elMax} = projection;
      this.uniform('1i', 'perspective', 0);
      this.uniform('4f', 'azElBounds', azMin, azMax, elMin, elMax);
      this.uniform('3f', 'yawPitchSun', 0, 0, sunAzimuth);
    }
  }
}
