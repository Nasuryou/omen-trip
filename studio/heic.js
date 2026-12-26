/* Foto HEIC/HEIF dari iPhone.
   - Isi file dikenali dari kepalanya (kotak ftyp), jadi tetap jalan walau browser tidak memberi tipe file
     atau ekstensinya huruf besar (.HEIC).
   - Browser yang bisa membuka HEIC sendiri (Safari) memakai cara bawaan, file asli tidak diubah.
   - Browser lain memakai libheif di worker. Hasilnya diubah sekali menjadi JPEG kualitas 0.95 di memori,
     lalu diteruskan ke alur editor yang sudah ada (pratinjau, preset, watermark, simpan JPG/ZIP).
   - Arah foto: rotasi di dalam HEIF (irot/imir) diterapkan libheif. Bila foto utama tidak punya rotasi itu,
     orientasi EXIF dipakai (contoh: foto iPhone 7 yang tersimpan mendatar dengan EXIF orientation 6). */
const V = new URL(import.meta.url).searchParams.get('v') || '';
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'mif2']);
const DECODE_TIMEOUT = 90000;
export const HEIF_EXT = /\.(heic|heif)$/i;

const str = (dv, o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(o + i)); return s; };

/* Kepala file: apakah ini wadah HEIF? (JPEG yang diberi nama .heic tetap dibuka sebagai JPEG.) */
export async function isHeif(file) {
  const b = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (b.length < 16) return false;
  const dv = new DataView(b.buffer);
  if (str(dv, 4, 4) !== 'ftyp') return false;
  const size = Math.min(dv.getUint32(0), b.length);
  const brands = [str(dv, 8, 4)];
  for (let o = 16; o + 4 <= size; o += 4) brands.push(str(dv, o, 4));
  if (brands[0] === 'avif' || brands[0] === 'avis') return false; // AVIF dibuka browser sendiri
  return brands.some((x) => HEIF_BRANDS.has(x));
}

/* ------------------------------------------------------------ metadata: rotasi HEIF dan orientasi EXIF */
function boxes(dv, start, end) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = dv.getUint32(o), hdr = 8;
    const type = str(dv, o + 4, 4);
    if (size === 1) { size = Number(dv.getBigUint64(o + 8)); hdr = 16; } else if (size === 0) size = end - o;
    if (size < hdr || o + size > end) break;
    out.push({ type, s: o + hdr, e: o + size });
    o += size;
  }
  return out;
}
const child = (list, t) => list.find((b) => b.type === t);
function uintN(dv, o, n) { return n === 0 ? 0 : n === 2 ? dv.getUint16(o) : n === 4 ? dv.getUint32(o) : n === 8 ? Number(dv.getBigUint64(o)) : NaN; }

function exifOrientation(dv, s, e) {
  // muatan item Exif: 4 byte offset ke header TIFF, lalu TIFF
  if (s + 4 > e) return 1;
  let t = s + 4 + dv.getUint32(s);
  if (str(dv, t, 4) === 'Exif') t += 6; // sebagian file menyimpan "Exif\0\0" lebih dulu
  if (t + 8 > e) return 1;
  const le = str(dv, t, 2) === 'II';
  const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le);
  const ifd = t + u32(t + 4);
  if (ifd + 2 > e) return 1;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const en = ifd + 2 + i * 12;
    if (en + 12 > e) break;
    if (u16(en) === 0x0112) { const v = u16(en + 8); return v >= 1 && v <= 8 ? v : 1; }
  }
  return 1;
}

/* File terpotong (salin/unduh tidak selesai): data foto yang tercatat di iloc atau kotak terakhir
   melewati akhir file. libheif tetap bisa "membuka" file seperti ini dan mengisi bagian yang hilang
   dengan warna hijau, jadi ditolak sebelum didekode. */
export function isTruncated(buf) {
  try {
    const dv = new DataView(buf), n = dv.byteLength;
    let o = 0;
    while (o + 8 <= n) {
      let size = dv.getUint32(o);
      if (size === 1) size = Number(dv.getBigUint64(o + 8)); else if (size === 0) size = n - o;
      if (size < 8 || o + size > n) return true;
      o += size;
    }
    if (o !== n) return true;
    const meta = child(boxes(dv, 0, n), 'meta');
    const iloc = meta && child(boxes(dv, meta.s + 4, meta.e), 'iloc');
    if (!iloc) return false;
    const lv = dv.getUint8(iloc.s);
    let p = iloc.s + 4;
    const b1 = dv.getUint8(p), b2 = dv.getUint8(p + 1); p += 2;
    const offS = b1 >> 4, lenS = b1 & 15, baseS = b2 >> 4, idxS = lv === 1 || lv === 2 ? b2 & 15 : 0;
    const items = lv < 2 ? dv.getUint16(p) : dv.getUint32(p); p += lv < 2 ? 2 : 4;
    for (let i = 0; i < items && p < iloc.e; i++) {
      p += lv < 2 ? 2 : 4;
      let method = 0;
      if (lv === 1 || lv === 2) { method = dv.getUint16(p) & 15; p += 2; }
      p += 2;
      const base = uintN(dv, p, baseS); p += baseS;
      const ext = dv.getUint16(p); p += 2;
      for (let k = 0; k < ext; k++) {
        p += idxS;
        const off = uintN(dv, p, offS); p += offS;
        const len = uintN(dv, p, lenS); p += lenS;
        if (method === 0 && base + off + len > n) return true;
      }
    }
  } catch { return true; }
  return false;
}

/* Orientasi yang masih perlu diterapkan setelah libheif (1 = tidak perlu). */
export function pendingOrientation(buf) {
  try {
    const dv = new DataView(buf);
    const meta = child(boxes(dv, 0, dv.byteLength), 'meta');
    if (!meta) return 1;
    const mb = boxes(dv, meta.s + 4, meta.e);
    const pitm = child(mb, 'pitm');
    if (!pitm) return 1;
    const primary = dv.getUint8(pitm.s) === 0 ? dv.getUint16(pitm.s + 4) : dv.getUint32(pitm.s + 4);

    // properti foto utama: kalau ada irot/imir, libheif sudah memutarnya dan EXIF diabaikan (aturan HEIF)
    const iprp = child(mb, 'iprp');
    if (iprp) {
      const ib = boxes(dv, iprp.s, iprp.e), ipco = child(ib, 'ipco'), ipma = child(ib, 'ipma');
      if (ipco && ipma) {
        const props = boxes(dv, ipco.s, ipco.e);
        const ver = dv.getUint8(ipma.s), wide = dv.getUint32(ipma.s) & 1;
        let o = ipma.s + 4;
        const cnt = dv.getUint32(o); o += 4;
        for (let i = 0; i < cnt && o < ipma.e; i++) {
          const id = ver < 1 ? dv.getUint16(o) : dv.getUint32(o); o += ver < 1 ? 2 : 4;
          const n = dv.getUint8(o); o += 1;
          for (let k = 0; k < n; k++) {
            const idx = wide ? dv.getUint16(o) & 0x7fff : dv.getUint8(o) & 0x7f; o += wide ? 2 : 1;
            if (id === primary && props[idx - 1] && /^(irot|imir)$/.test(props[idx - 1].type)) return 1;
          }
        }
      }
    }

    // cari item Exif lalu lokasinya (iloc)
    const iinf = child(mb, 'iinf'), iloc = child(mb, 'iloc');
    if (!iinf || !iloc) return 1;
    const iv = dv.getUint8(iinf.s);
    let exifId = null;
    for (const b of boxes(dv, iinf.s + 4 + (iv === 0 ? 2 : 4), iinf.e)) {
      if (b.type !== 'infe') continue;
      const v = dv.getUint8(b.s);
      if (v < 2) continue;
      const id = v === 2 ? dv.getUint16(b.s + 4) : dv.getUint32(b.s + 4);
      const type = str(dv, b.s + 4 + (v === 2 ? 2 : 4) + 2, 4);
      if (type === 'Exif') { exifId = id; break; }
    }
    if (exifId == null) return 1;
    const lv = dv.getUint8(iloc.s);
    let o = iloc.s + 4;
    const b1 = dv.getUint8(o), b2 = dv.getUint8(o + 1); o += 2;
    const offS = b1 >> 4, lenS = b1 & 15, baseS = b2 >> 4, idxS = lv === 1 || lv === 2 ? b2 & 15 : 0;
    const items = lv < 2 ? dv.getUint16(o) : dv.getUint32(o); o += lv < 2 ? 2 : 4;
    for (let i = 0; i < items && o < iloc.e; i++) {
      const id = lv < 2 ? dv.getUint16(o) : dv.getUint32(o); o += lv < 2 ? 2 : 4;
      let method = 0;
      if (lv === 1 || lv === 2) { method = dv.getUint16(o) & 15; o += 2; }
      o += 2; // data_reference_index
      const base = uintN(dv, o, baseS); o += baseS;
      const ext = dv.getUint16(o); o += 2;
      let first = null;
      for (let k = 0; k < ext; k++) {
        o += idxS;
        const off = uintN(dv, o, offS); o += offS;
        const len = uintN(dv, o, lenS); o += lenS;
        if (!first) first = { off, len };
      }
      if (id === exifId && first && method === 0) {
        const s = base + first.off, e = first.len ? s + first.len : dv.byteLength;
        if (e <= dv.byteLength) return exifOrientation(dv, s, e);
      }
    }
  } catch { /* metadata tidak lengkap: biarkan apa adanya */ }
  return 1;
}

/* ------------------------------------------------------------ worker libheif */
let worker = null, seq = 0, idleTimer = 0;
const waiting = new Map();
function getWorker() {
  clearTimeout(idleTimer);
  if (!worker) {
    worker = new Worker(new URL('./heic-worker.js' + (V ? '?v=' + V : ''), import.meta.url));
    worker.onmessage = (e) => {
      const job = waiting.get(e.data.id);
      if (!job) return;
      waiting.delete(e.data.id);
      clearTimeout(job.t);
      if (e.data.error) job.rej(new Error(e.data.error)); else job.res(e.data);
    };
    worker.onerror = (e) => { e.preventDefault(); stopWorker(new Error('decoder HEIC tidak bisa dimuat')); };
  }
  return worker;
}
function stopWorker(err) {
  if (worker) worker.terminate();
  worker = null;
  for (const job of waiting.values()) { clearTimeout(job.t); job.rej(err); }
  waiting.clear();
}
function decodeInWorker(buf) {
  return new Promise((res, rej) => {
    const id = ++seq;
    const t = setTimeout(() => stopWorker(new Error('membuka foto terlalu lama')), DECODE_TIMEOUT);
    waiting.set(id, { res, rej, t });
    getWorker().postMessage({ id, buf }, [buf]);
  });
}
/* Memori decoder (bisa ratusan MB) dilepas setelah tidak dipakai sebentar. */
export function releaseDecoder() { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!waiting.size) stopWorker(new Error('dihentikan')); }, 15000); }

/* Matriks untuk orientasi EXIF 2-8 saat menggambar foto berukuran w x h. */
function orient(o, w, h) {
  return ({ 2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h], 5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, h, 0], 7: [0, -1, -1, 0, h, w], 8: [0, -1, 1, 0, 0, w] })[o];
}

async function nativeOk(file) {
  try {
    const b = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const ok = b.width > 0 && b.height > 0;
    b.close();
    return ok;
  } catch { return false; }
}

/* Kembalikan file yang bisa dibuka alur editor: file asli (bukan HEIF / browser mendukung HEIF),
   atau JPEG hasil dekode libheif dengan nama yang sama. */
export async function prepareFile(file) {
  if (!(await isHeif(file))) return { file, via: 'asli' };
  const buf = await file.arrayBuffer();
  if (isTruncated(buf)) throw new Error('file HEIF terpotong atau rusak');
  if (await nativeOk(file)) return { file, via: 'browser' };
  const o = pendingOrientation(buf);
  const r = await decodeInWorker(buf);
  const src = document.createElement('canvas');
  src.width = r.w; src.height = r.h;
  src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.data), r.w, r.h), 0, 0);
  let c = src;
  const m = o > 1 && orient(o, r.w, r.h);
  if (m) {
    c = document.createElement('canvas');
    c.width = o >= 5 ? r.h : r.w; c.height = o >= 5 ? r.w : r.h;
    const ctx = c.getContext('2d');
    ctx.setTransform(...m);
    ctx.drawImage(src, 0, 0);
    src.width = src.height = 0;
  }
  const blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('foto tidak bisa diubah ke JPEG'))), 'image/jpeg', 0.95));
  c.width = c.height = 0;
  return { file: new File([blob], file.name, { type: 'image/jpeg', lastModified: file.lastModified }), via: 'libheif', orientation: o };
}
