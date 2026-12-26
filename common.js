// Fungsi bersama untuk staff.html dan admin.html.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const formatYen = (n) =>
  new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 }).format(Number(n) || 0);

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatTanggalIndo(iso, withWeekday = true) {
  if (!iso) return '-';
  const d = new Date(iso + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('id-ID', { weekday: withWeekday ? 'long' : undefined, day: 'numeric', month: 'long', year: 'numeric' });
}

/* Tanggal dalam bahasa tertentu ('id' atau 'ja'). iso = tanggal kalender 'YYYY-MM-DD' (tanpa jam),
   dihitung di UTC supaya tidak pernah bergeser hari karena zona waktu perangkat. */
export function formatDate(iso, l = 'id', opts = { weekday: true }) {
  if (!iso) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const o = { timeZone: 'UTC', day: 'numeric', month: opts.short ? 'short' : 'long', year: opts.noYear ? undefined : 'numeric' };
  // gaya Jepang yang lazim: 2026年12月7日（月）
  if (l === 'ja') return d.toLocaleDateString('ja-JP', o) + (opts.weekday ? `（${d.toLocaleDateString('ja-JP', { timeZone: 'UTC', weekday: 'short' })}）` : '');
  if (opts.weekday) o.weekday = opts.short ? 'short' : 'long';
  return d.toLocaleDateString('id-ID', o);
}
/* Tanggal hari ini menurut kalender Jepang (Asia/Tokyo), apa pun zona waktu perangkatnya. */
export function tokyoToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* Notifikasi singkat, dibacakan pembaca layar lewat region aria-live.
   opts.key: notifikasi dengan kunci sama diperbarui di tempat (tidak menumpuk).
   Pesan yang persis sama dengan yang sedang tampil juga hanya diperpanjang waktunya. */
export function toast(msg, kind = 'ok', opts = {}) {
  let box = document.getElementById('toasts');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toasts';
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
  }
  const same = [...box.children].find((t) => (opts.key ? t.dataset.key === opts.key : !t.dataset.key && t.textContent === msg));
  const el = same || document.createElement('div');
  el.className = 'toast toast-' + kind;
  if (opts.key) el.dataset.key = opts.key;
  el.textContent = msg;
  if (!same) box.appendChild(el);
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.remove(), kind === 'err' ? 7000 : 4000);
  return el;
}
/* Hapus notifikasi berkunci yang sudah tidak relevan (misalnya setelah isian dikoreksi). */
export function dismissToast(key) {
  document.querySelectorAll('#toasts [data-key="' + key + '"]').forEach((t) => { clearTimeout(t._timer); t.remove(); });
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* Sel CSV yang diawali = + - @ dianggap rumus oleh Excel. Awali dengan apostrof supaya aman. */
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

/* Muat gambar dari File dengan orientasi EXIF yang benar, lalu skala ke sisi terpanjang maxSide. */
export async function loadBitmap(file, maxSide) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await new Promise((res, rej) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Gambar tidak bisa dibuka: ' + file.name)); };
      img.src = url;
    });
  }
  const w0 = bmp.width || bmp.naturalWidth;
  const h0 = bmp.height || bmp.naturalHeight;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k));
  const h = Math.max(1, Math.round(h0 * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return canvas;
}

export const canvasToBlob = (canvas, type = 'image/jpeg', q = 0.8) =>
  new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Gagal membuat gambar.'))), type, q));

/* Kompres foto (struk, foto situs) sebelum diunggah supaya hemat kuota dan penyimpanan. */
export async function compressImage(file, maxSide = 1600, quality = 0.78) {
  return canvasToBlob(await loadBitmap(file, maxSide), 'image/jpeg', quality);
}

/* ----------------------------------------------------------- pengolah warna */
export const NEUTRAL = { brightness: 100, contrast: 100, saturation: 100, warmth: 0, exposure: 0 };

/* Statistik warna sebuah gambar: kecerahan (L), sebaran kontras (S), saturasi (Sat), rata-rata merah (R) dan biru (B). */
export function statsFromImageData(data) {
  let n = 0, sum = 0, sum2 = 0, satSum = 0, rSum = 0, bSum = 0;
  const step = 4 * 3;
  for (let i = 0; i < data.length; i += step) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sum += l; sum2 += l * l; rSum += r; bSum += b;
    satSum += mx === 0 ? 0 : (mx - mn) / mx;
    n++;
  }
  const L = sum / n;
  return { L, S: Math.sqrt(Math.max(0, sum2 / n - L * L)), Sat: satSum / n, R: rSum / n, B: bSum / n };
}

/* Hitung pengaturan yang menggeser tone foto tamu (g) ke arah foto referensi (r). k = kekuatan 0..1. */
export function fitSettings(g, r, k) {
  const ratio = (a, b) => (b > 1e-3 ? a / b : 1);
  const mix = (a, b) => 1 + (ratio(a, b) - 1) * k;
  return {
    brightness: Math.round(clamp(100 * mix(r.L, g.L), 80, 135)),
    contrast: Math.round(clamp(100 * mix(r.S, g.S), 80, 140)),
    saturation: Math.round(clamp(100 * mix(r.Sat, g.Sat), 70, 150)),
    warmth: Math.round(clamp(((r.R - r.B) - (g.R - g.B)) * 0.5 * k, -25, 30)),
    exposure: 0
  };
}

/* Terapkan pengaturan ke ImageData (di tempat). Dihitung per piksel, jadi jalan di semua browser termasuk Safari iPhone. */
export function applySettings(imageData, s) {
  const d = imageData.data;
  const mul = (s.brightness / 100) * Math.pow(2, (s.exposure || 0) / 50);
  const ct = s.contrast / 100;
  const sat = s.saturation / 100;
  const w = s.warmth || 0;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * mul, g = d[i + 1] * mul, b = d[i + 2] * mul;
    r = (r - 128) * ct + 128; g = (g - 128) * ct + 128; b = (b - 128) * ct + 128;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
    d[i] = r + w; d[i + 1] = g + w * 0.15; d[i + 2] = b - w;
  }
  return imageData;
}
