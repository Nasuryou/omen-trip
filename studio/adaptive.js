// Mode adaptif (opsional): membaca foto lalu memberi koreksi kecil SEBELUM LUT,
// supaya satu preset tetap enak di salju terang, malam, mendung, atau ruangan berlampu kuning.
// Terpisah dari LUT: kalau dimatikan, hasil preset selalu sama dan bisa diprediksi.

const LW = [0.2126, 0.7152, 0.0722];
const toLin = (c) => (c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* imageData: versi kecil foto (sekitar 256px). */
export function analyze(imageData) {
  const d = imageData.data, n = d.length / 4, Ys = new Float32Array(n);
  let sat = 0, clip = 0, mr = 0, mg = 0, mb = 0, mc = 0, sum = 0, sum2 = 0;
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const Y = r * LW[0] + g * LW[1] + b * LW[2];
    Ys[j] = Y; sum += Y; sum2 += Y * Y;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const s = mx > 0 ? (mx - mn) / mx : 0;
    sat += s;
    if (mx > 0.985) clip++;
    if (Y > 0.15 && Y < 0.85 && s < 0.5) { mr += toLin(r); mg += toLin(g); mb += toLin(b); mc++; }
  }
  Ys.sort();
  const q = (p) => Ys[Math.min(n - 1, Math.floor(p * n))];
  const mean = sum / n;
  const gray = mc > n * 0.05 ? [mr / mc, mg / mc, mb / mc] : null;
  return {
    median: q(0.5), p05: q(0.05), p95: q(0.95), mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
    sat: sat / n, clip: clip / n,
    // >0 berarti foto kekuningan/hangat, <0 kebiruan; tint >0 kehijauan
    cast: gray ? (gray[0] - gray[2]) / (gray[0] + gray[1] + gray[2]) : 0,
    tintCast: gray ? (gray[1] - (gray[0] + gray[2]) / 2) / (gray[0] + gray[1] + gray[2]) : 0
  };
}

/* Hasil: koreksi sebelum LUT + label kondisi + catatan untuk ditampilkan ke pengguna. */
export function adaptiveParams(st) {
  let ev = 0, temp = 0, tint = 0, hl = 0, sh = 0;
  let scene = 'Normal';
  const medLin = toLin(st.median);
  if (st.median > 0.62 && st.sat < 0.18 && st.p95 > 0.82) {
    scene = 'Salju terang';
    ev = clamp(0.5 * Math.log2(0.42 / Math.max(medLin, 1e-3)), -0.35, 0.15); // salju tetap terang, hanya ditahan bila terlalu terang
  } else if (st.median < 0.2 && st.p95 < 0.75) {
    scene = 'Malam / gelap';
    ev = clamp(0.45 * Math.log2(0.12 / Math.max(medLin, 1e-3)), 0, 0.8);
    sh = 0.25; hl = -0.3; // angkat bayangan, tahan lampu dan neon
  } else {
    ev = clamp(0.5 * Math.log2(0.2 / Math.max(medLin, 1e-3)), -0.6, 0.6);
    if (st.std < 0.13) { scene = 'Mendung / datar'; hl = 0.12; sh = -0.12; }
    else if (st.std > 0.28) { scene = 'Kontras tinggi / cerah'; hl = -0.25; sh = 0.2; }
  }
  if (st.cast > 0.12) { scene += st.median < 0.45 ? ' + lampu hangat' : ' + cahaya hangat'; temp = -clamp((st.cast - 0.08) * 1.6, 0, 0.35); }
  else if (st.cast < -0.12) temp = clamp((-st.cast - 0.08) * 1.2, 0, 0.25);
  if (Math.abs(st.tintCast) > 0.03) tint = clamp(st.tintCast * 2.5, -0.2, 0.2);
  if (st.clip > 0.02) hl = Math.min(hl, -0.25);
  const notes = [];
  if (Math.abs(ev) >= 0.05) notes.push(`eksposur ${ev > 0 ? '+' : ''}${ev.toFixed(2)} EV`);
  if (temp) notes.push(temp < 0 ? 'kurangi warna kuning' : 'kurangi warna biru');
  if (tint) notes.push(tint > 0 ? 'kurangi warna hijau' : 'kurangi warna magenta');
  if (hl < 0) notes.push('tahan highlight');
  if (sh > 0) notes.push('angkat bayangan');
  if (hl > 0 && sh < 0) notes.push('tambah kontras lembut');
  return { ev, temp, tint, hl, sh, scene, notes };
}
