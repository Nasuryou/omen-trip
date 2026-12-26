// Pembaca file .cube (format Adobe/Resolve). Urutan data: R berubah paling cepat, lalu G, lalu B.
// Aman untuk file dari luar: ukuran dibatasi, semua angka divalidasi, baris asing diabaikan.

export const MAX_CUBE_BYTES = 40 * 1024 * 1024;
export const SUPPORTED_SIZES = [2, 65]; // rentang LUT_3D_SIZE yang diterima (17, 33, 65 umum dipakai)

export function parseCube(text, name = 'LUT') {
  if (typeof text !== 'string') throw new Error('File LUT tidak bisa dibaca.');
  if (text.length > MAX_CUBE_BYTES) throw new Error('File LUT terlalu besar (maksimal 40 MB).');
  let size = 0, title = '', dmin = [0, 0, 0], dmax = [1, 1, 1], data = null, n = 0, line = 0;
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    line++;
    const t = raw.trim();
    if (!t || t[0] === '#') continue;
    if (/^[A-Za-z_]/.test(t)) {
      const [key, ...rest] = t.split(/\s+/);
      const K = key.toUpperCase();
      if (K === 'TITLE') title = t.slice(5).trim().replace(/^"|"$/g, '').slice(0, 80);
      else if (K === 'LUT_3D_SIZE') {
        size = parseInt(rest[0], 10);
        if (!(size >= SUPPORTED_SIZES[0] && size <= SUPPORTED_SIZES[1])) throw new Error(`Ukuran LUT ${rest[0]} tidak didukung (2 sampai 65).`);
        data = new Float32Array(size * size * size * 3);
      } else if (K === 'LUT_1D_SIZE') throw new Error('LUT 1D belum didukung. Gunakan LUT 3D (.cube dengan LUT_3D_SIZE).');
      else if (K === 'DOMAIN_MIN' || K === 'DOMAIN_MAX') {
        const v = rest.slice(0, 3).map(Number);
        if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error(`Baris ${line}: ${K} tidak valid.`);
        if (K === 'DOMAIN_MIN') dmin = v; else dmax = v;
      }
      continue; // kata kunci lain (LUT_3D_INPUT_RANGE dll.) diabaikan
    }
    if (!data) throw new Error('LUT_3D_SIZE harus ditulis sebelum data warna.');
    const v = t.split(/\s+/);
    if (v.length < 3) throw new Error(`Baris ${line}: butuh 3 angka.`);
    if (n >= size * size * size) throw new Error('Jumlah baris data melebihi LUT_3D_SIZE.');
    for (let k = 0; k < 3; k++) {
      const x = Number(v[k]);
      if (!Number.isFinite(x)) throw new Error(`Baris ${line}: angka tidak valid.`);
      data[n * 3 + k] = x;
    }
    n++;
  }
  if (!data) throw new Error('Tidak ada LUT_3D_SIZE di file ini.');
  if (n !== size * size * size) throw new Error(`Data LUT kurang: ada ${n} baris, seharusnya ${size ** 3}.`);
  if (dmin.some((x, i) => dmax[i] <= x)) throw new Error('DOMAIN_MIN harus lebih kecil dari DOMAIN_MAX.');
  // Domain selain 0..1: normalkan nilai output, dan resample input bila perlu.
  if (dmin.some((x) => x !== 0) || dmax.some((x) => x !== 1)) {
    for (let i = 0; i < data.length; i++) { const k = i % 3; data[i] = (data[i] - dmin[k]) / (dmax[k] - dmin[k]); }
    return resampleDomain({ size, data, title: title || name }, dmin, dmax);
  }
  for (let i = 0; i < data.length; i++) data[i] = Math.min(1, Math.max(0, data[i]));
  return { size, data, title: title || name };
}

/* LUT dengan domain input selain 0..1 dipetakan ulang ke grid 0..1 dengan interpolasi trilinear. */
function resampleDomain(lut, dmin, dmax) {
  const n = lut.size, out = new Float32Array(n * n * n * 3), tmp = [0, 0, 0];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const x = [r, g, b].map((v, k) => ((v / (n - 1)) - dmin[k]) / (dmax[k] - dmin[k]));
    sampleLut(lut, x[0], x[1], x[2], tmp);
    out.set(tmp.map((v) => Math.min(1, Math.max(0, v))), ((b * n + g) * n + r) * 3);
  }
  return { size: n, data: out, title: lut.title };
}

export function sampleLut(lut, r, g, b, out = [0, 0, 0]) {
  const n = lut.size, d = lut.data, s = n - 1, cl = (x) => Math.min(1, Math.max(0, x));
  const x = cl(r) * s, y = cl(g) * s, z = cl(b) * s;
  const x0 = Math.min(Math.floor(x), s - 1), y0 = Math.min(Math.floor(y), s - 1), z0 = Math.min(Math.floor(z), s - 1);
  const fx = x - x0, fy = y - y0, fz = z - z0;
  for (let k = 0; k < 3; k++) {
    const at = (xi, yi, zi) => d[((zi * n + yi) * n + xi) * 3 + k];
    const c0 = (at(x0, y0, z0) * (1 - fx) + at(x0 + 1, y0, z0) * fx) * (1 - fy) + (at(x0, y0 + 1, z0) * (1 - fx) + at(x0 + 1, y0 + 1, z0) * fx) * fy;
    const c1 = (at(x0, y0, z0 + 1) * (1 - fx) + at(x0 + 1, y0, z0 + 1) * fx) * (1 - fy) + (at(x0, y0 + 1, z0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1) * fx) * fy;
    out[k] = c0 * (1 - fz) + c1 * fz;
  }
  return out;
}

/* LUT identitas (dipakai pengujian dan untuk "tanpa preset"). */
export function identityLut(n = 2) {
  const data = new Float32Array(n * n * n * 3);
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) data.set([r / (n - 1), g / (n - 1), b / (n - 1)], ((b * n + g) * n + r) * 3);
  return { size: n, data, title: 'Identitas' };
}

/* LUT dari bentuk serial (IndexedDB / JSON). */
export const lutFromStored = (o) => ({ size: o.size, data: o.data instanceof Float32Array ? o.data : new Float32Array(o.data), title: o.title });
