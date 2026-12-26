// Skema pengaturan Photo Studio. Satu sumber untuk: nilai bawaan, batas slider, label UI,
// validasi JSON impor, dan konversi ke parameter numerik yang dipakai mesin GPU maupun CPU.

export const HSL_BANDS = [
  ['red', 'Merah', 0], ['orange', 'Oranye', 30], ['yellow', 'Kuning', 60], ['green', 'Hijau', 120],
  ['aqua', 'Toska', 180], ['blue', 'Biru', 225], ['purple', 'Ungu', 275], ['magenta', 'Magenta', 320]
];

// [kunci, label, min, max, langkah, satuan]
export const BASIC = [
  ['exposure', 'Eksposur', -3, 3, 0.05, 'EV'], ['brightness', 'Kecerahan', -100, 100, 1, ''],
  ['contrast', 'Kontras', -100, 100, 1, ''], ['highlights', 'Highlight', -100, 100, 1, ''],
  ['shadows', 'Bayangan', -100, 100, 1, ''], ['whites', 'Putih', -100, 100, 1, ''], ['blacks', 'Hitam', -100, 100, 1, '']
];
export const COLOR = [
  ['temperature', 'Suhu warna', -100, 100, 1, ''], ['tint', 'Tint (hijau ke magenta)', -100, 100, 1, ''],
  ['vibrance', 'Vibrance', -100, 100, 1, ''], ['saturation', 'Saturasi', -100, 100, 1, '']
];
export const EFFECTS = [
  ['texture', 'Tekstur', -100, 100, 1, ''], ['clarity', 'Kejernihan (clarity)', -100, 100, 1, ''],
  ['dehaze', 'Dehaze', -100, 100, 1, ''], ['sharpness', 'Ketajaman', 0, 100, 1, ''],
  ['noise', 'Kurangi noise', 0, 100, 1, ''], ['vignette', 'Vignette', -100, 100, 1, ''], ['grain', 'Grain film', 0, 100, 1, '']
];
export const ASPECTS = [['original', 'Asli'], ['1:1', '1:1'], ['4:3', '4:3'], ['3:4', '3:4'], ['16:9', '16:9'], ['9:16', '9:16'], ['4:5', '4:5'], ['free', 'Bebas']];

const zeroHsl = () => Object.fromEntries(HSL_BANDS.map(([k]) => [k, { h: 0, s: 0, l: 0 }]));

export function defaultGeometry() {
  return { rot: 0, flipH: false, flipV: false, straighten: 0, aspect: 'original', crop: { x: 0, y: 0, w: 1, h: 1 } };
}
export function defaultSettings() {
  return {
    preset: null, intensity: 80, adaptive: false, skinProtect: false,
    exposure: 0, brightness: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    temperature: 0, tint: 0, vibrance: 0, saturation: 0,
    hsl: zeroHsl(),
    grading: { shadows: { h: 220, s: 0 }, midtones: { h: 40, s: 0 }, highlights: { h: 40, s: 0 }, balance: 0 },
    texture: 0, clarity: 0, dehaze: 0, sharpness: 0, noise: 0, vignette: 0, grain: 0,
    geometry: defaultGeometry()
  };
}
export const clone = (o) => JSON.parse(JSON.stringify(o));

const num = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
/* Bersihkan objek dari JSON impor atau localStorage: kunci asing dibuang, angka dibatasi. */
export function sanitize(input) {
  const d = defaultSettings();
  const s = input && typeof input === 'object' ? input : {};
  for (const [k, , lo, hi] of [...BASIC, ...COLOR, ...EFFECTS]) d[k] = num(s[k], lo, hi, d[k]);
  d.intensity = num(s.intensity, 0, 100, 80);
  d.adaptive = s.adaptive === true;
  d.skinProtect = s.skinProtect === true;
  d.preset = typeof s.preset === 'string' && /^[\w:-]{1,80}$/.test(s.preset) ? s.preset : null;
  for (const [k] of HSL_BANDS) {
    const b = s.hsl?.[k] || {};
    d.hsl[k] = { h: num(b.h, -100, 100, 0), s: num(b.s, -100, 100, 0), l: num(b.l, -100, 100, 0) };
  }
  for (const k of ['shadows', 'midtones', 'highlights']) {
    const g = s.grading?.[k] || {};
    d.grading[k] = { h: num(g.h, 0, 360, d.grading[k].h), s: num(g.s, 0, 100, 0) };
  }
  d.grading.balance = num(s.grading?.balance, -100, 100, 0);
  const g = s.geometry || {};
  d.geometry.rot = [0, 90, 180, 270].includes(g.rot) ? g.rot : 0;
  d.geometry.flipH = g.flipH === true;
  d.geometry.flipV = g.flipV === true;
  d.geometry.straighten = num(g.straighten, -45, 45, 0);
  d.geometry.aspect = ASPECTS.some(([a]) => a === g.aspect) ? g.aspect : 'original';
  const c = g.crop || {};
  const cx = num(c.x, 0, 1, 0), cy = num(c.y, 0, 1, 0);
  d.geometry.crop = { x: cx, y: cy, w: num(c.w, 0.02, 1 - cx, 1 - cx), h: num(c.h, 0.02, 1 - cy, 1 - cy) };
  return d;
}

/* Bagian pengaturan yang ikut disimpan sebagai preset (tanpa komposisi, karena potongan tiap foto berbeda). */
export function lookOnly(s) {
  const o = clone(s);
  delete o.geometry;
  return o;
}

// Vignette: bentuk diambil dari analisis foto referensi Japanese Winter (lihat studio/README.md).
export const VIGNETTE_START = 0.4;
export const VIGNETTE_MAX = 0.6;

const hue2rgb = (deg) => {
  const h = ((deg % 360) + 360) % 360 / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const t = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6];
  const y = 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
  return t.map((v) => v - y); // arah warna tanpa mengubah kecerahan
};

/* Ubah pengaturan + hasil analisis adaptif menjadi angka siap pakai.
   GPU (uniform shader) dan CPU (cpu-pipeline.js) membaca objek yang sama, jadi rumusnya tidak bisa berbeda. */
export function toParams(s, adapt) {
  const a = s.adaptive && adapt ? adapt : { ev: 0, temp: 0, tint: 0, hl: 0, sh: 0 };
  const wb = (temp, tint) => {
    const k = temp * 0.3, m = tint * 0.25;
    const g = [1 + k, 1 - m, 1 - k];
    const y = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
    return g.map((v) => v / y);
  };
  const p = {
    // sebelum LUT: penyesuaian adaptif
    preGain: wb(a.temp, a.tint).map((v) => v * Math.pow(2, a.ev)),
    preHl: a.hl, preSh: a.sh,
    lutMix: s.preset ? s.intensity / 100 : 0,
    skin: s.skinProtect ? 1 : 0,
    // detail (dari citra sumber yang di-blur)
    texture: s.texture / 100, clarity: s.clarity / 100, dehaze: s.dehaze / 100,
    sharpness: s.sharpness / 100, noise: s.noise / 100,
    // nada
    gain: wb(s.temperature / 100, s.tint / 100).map((v) => v * Math.pow(2, s.exposure)),
    contrast: s.contrast / 100, brightness: s.brightness / 100,
    highlights: s.highlights / 100, shadows: s.shadows / 100, whites: s.whites / 100, blacks: s.blacks / 100,
    saturation: s.saturation / 100, vibrance: s.vibrance / 100,
    hslH: HSL_BANDS.map(([k]) => s.hsl[k].h / 100), hslS: HSL_BANDS.map(([k]) => s.hsl[k].s / 100),
    hslL: HSL_BANDS.map(([k]) => s.hsl[k].l / 100), hslOn: HSL_BANDS.some(([k]) => s.hsl[k].h || s.hsl[k].s || s.hsl[k].l) ? 1 : 0,
    gradeSh: hue2rgb(s.grading.shadows.h).map((v) => v * s.grading.shadows.s / 100),
    gradeMid: hue2rgb(s.grading.midtones.h).map((v) => v * s.grading.midtones.s / 100),
    gradeHi: hue2rgb(s.grading.highlights.h).map((v) => v * s.grading.highlights.s / 100),
    gradeBal: s.grading.balance / 100,
    vignette: (s.vignette / 100) * VIGNETTE_MAX, vigStart: VIGNETTE_START,
    grain: s.grain / 100
  };
  return p;
}
export const HSL_CENTERS = HSL_BANDS.map((b) => b[2]);
