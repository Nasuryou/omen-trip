// Komposisi: putar 90°, balik, luruskan (straighten), dan potong.
// Semua diringkas menjadi satu matriks afine dari koordinat output (0..1) ke koordinat sumber (0..1),
// jadi GPU dan CPU mengambil piksel dari titik yang persis sama.

export function frameSize(sw, sh, rot) {
  return rot % 180 ? [sh, sw] : [sw, sh];
}

/* Skala minimum agar foto yang dimiringkan sudut a tetap menutupi bingkai (tanpa sudut kosong). */
export function coverScale(fw, fh, deg) {
  const a = Math.abs(deg) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return Math.max((fw * c + fh * s) / fw, (fw * s + fh * c) / fh);
}

const mul = (A, B) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]));

/* geo: { rot, flipH, flipV, straighten, crop:{x,y,w,h} }. ignoreCrop: tampilkan bingkai utuh (mode potong).
   Hasil: { m: matriks 3x3 baris-mayor (uv sumber = m * [u,v,1]), aspect: lebar/tinggi output, fw, fh } */
export function geometryMatrix(sw, sh, geo, ignoreCrop = false) {
  const [fw, fh] = frameSize(sw, sh, geo.rot);
  const c = ignoreCrop ? { x: 0, y: 0, w: 1, h: 1 } : geo.crop;
  // output uv -> piksel bingkai, berpusat di tengah bingkai
  let M = [[c.w * fw, 0, c.x * fw - fw / 2], [0, c.h * fh, c.y * fh - fh / 2], [0, 0, 1]];
  // luruskan: putar balik lalu perkecil sesuai skala tutup
  const z = coverScale(fw, fh, geo.straighten);
  const t = -geo.straighten * Math.PI / 180, ct = Math.cos(t), st = Math.sin(t);
  M = mul([[ct / z, -st / z, 0], [st / z, ct / z, 0], [0, 0, 1]], M);
  // balik (dilakukan setelah putar 90°, jadi dibatalkan lebih dulu)
  M = mul([[geo.flipH ? -1 : 1, 0, 0], [0, geo.flipV ? -1 : 1, 0], [0, 0, 1]], M);
  // batalkan putar 90° searah jarum jam
  const R = { 0: [[1, 0], [0, 1]], 90: [[0, 1], [-1, 0]], 180: [[-1, 0], [0, -1]], 270: [[0, -1], [1, 0]] }[geo.rot];
  M = mul([[R[0][0], R[0][1], 0], [R[1][0], R[1][1], 0], [0, 0, 1]], M);
  // piksel sumber berpusat -> uv sumber
  M = mul([[1 / sw, 0, 0.5], [0, 1 / sh, 0.5], [0, 0, 1]], M);
  return { m: M, aspect: (c.w * fw) / (c.h * fh), fw, fh };
}

/* Ukuran output dalam piksel untuk sumber sw x sh (dibatasi sisi terpanjang maxSide bila diberikan). */
export function outputSize(sw, sh, geo, maxSide = Infinity, ignoreCrop = false) {
  const [fw, fh] = frameSize(sw, sh, geo.rot);
  const c = ignoreCrop ? { w: 1, h: 1 } : geo.crop;
  let w = c.w * fw, h = c.h * fh;
  const k = Math.min(1, maxSide / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/* Potongan terbesar di tengah dengan rasio tertentu. ratio = lebar/tinggi output. */
export function centeredCrop(fw, fh, ratio) {
  const r = ratio / (fw / fh);
  const w = r <= 1 ? r : 1, h = r <= 1 ? 1 : 1 / r;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
export function aspectRatio(aspect, fw, fh) {
  if (aspect === 'original' || aspect === 'free') return aspect === 'original' ? fw / fh : null;
  const [a, b] = aspect.split(':').map(Number);
  return a / b;
}
