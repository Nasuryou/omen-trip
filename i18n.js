// Pilihan bahasa bersama untuk halaman staf dan Photo Studio (Indonesia / 日本語).
// - Teks sumber ditulis dalam bahasa Indonesia; t('teks') mengembalikan terjemahan Jepang bila bahasa aktif 'ja'.
// - Satu preferensi di localStorage ('omen_lang') dipakai semua halaman, juga setelah dimuat ulang.
// - Isi yang diketik pengguna (nama tamu, rute, catatan, nama file) tidak pernah lewat t().
import { JA } from './i18n-ja.js?v=20261206a';

export const LANG_KEY = 'omen_lang';
const read = () => { try { return localStorage.getItem(LANG_KEY) === 'ja' ? 'ja' : 'id'; } catch { return 'id'; } };
let cur = read();
let locked = false;
const listeners = new Set();
const missing = new Set();

export const lang = () => cur;
export const LOCALE = { id: 'id-ID', ja: 'ja-JP' };

/* Halaman yang belum diterjemahkan (panel admin) memakai bahasa Indonesia apa pun preferensinya. */
export function lockLang(l = 'id') { locked = true; cur = l; document.documentElement.lang = l; }

/* Terjemahkan. vars mengganti {nama} di teks. l memaksa bahasa tertentu (dipakai untuk PDF). */
export function t(src, vars, l = cur) {
  let out = src;
  if (l === 'ja') {
    out = JA[src];
    if (out === undefined) { out = src; if (!missing.has(src)) { missing.add(src); console.warn('[i18n] terjemahan Jepang belum ada:', src); } }
  }
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return out;
}
/* Terjemahkan hanya bila teksnya dikenal (pesan galat dari server bisa berupa teks bebas). */
export const tx = (src, l = cur) => (l === 'ja' && JA[src] !== undefined ? JA[src] : src);
/* Penerjemah untuk satu bahasa tetap (contoh: PDF dalam bahasa yang dipilih, bukan bahasa web). */
export const tFor = (l) => (src, vars) => t(src, vars, l);
export const missingKeys = () => [...missing];

/* Teks statis di HTML:
   <span data-i18n>Teks</span>                     isi teks diterjemahkan
   <input data-i18n-attr="placeholder,aria-label">  atribut diterjemahkan
   Teks asli disimpan di data-i18n-src supaya bisa dibolak-balik tanpa kehilangan sumbernya. */
export function applyI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    if (el.dataset.i18nSrc === undefined) el.dataset.i18nSrc = el.textContent.trim();
    el.textContent = t(el.dataset.i18nSrc);
  }
  for (const el of root.querySelectorAll('[data-i18n-attr]')) {
    for (const a of el.dataset.i18nAttr.split(',').map((x) => x.trim()).filter(Boolean)) {
      const key = 'i18nSrc' + a.replace(/(^|-)(\w)/g, (m, p, c) => c.toUpperCase());
      if (el.dataset[key] === undefined) el.dataset[key] = el.getAttribute(a) || '';
      el.setAttribute(a, t(el.dataset[key]));
    }
  }
  if (root === document) {
    const ti = document.querySelector('title');
    if (ti) { ti.dataset.i18nSrc ??= ti.textContent; ti.textContent = t(ti.dataset.i18nSrc); }
  }
}

/* Font Jepang dimuat hanya saat diperlukan (UI Jepang atau PDF Jepang), supaya halaman bahasa Indonesia tetap ringan.
   Bila tidak ada internet, CSS sudah menyiapkan font sistem (Hiragino, Yu Gothic, Meiryo, Noto CJK). */
let jaFont = null;
export function ensureJaFont() {
  if (!jaFont) {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;600&family=Noto+Serif+JP:wght@500;600&display=swap';
    document.head.appendChild(l);
    jaFont = new Promise((res) => { l.onload = l.onerror = res; setTimeout(res, 3000); });
  }
  return jaFont;
}
/* Tunggu glyph Jepang benar-benar siap (sebelum mencetak PDF Jepang). */
export async function jaFontReady() {
  await ensureJaFont();
  try {
    await Promise.race([
      Promise.all(['400 12px "Noto Sans JP"', '600 12px "Noto Serif JP"'].map((f) => document.fonts.load(f, '日本語の報告書'))),
      new Promise((r) => setTimeout(r, 3000))
    ]);
    await document.fonts.ready;
  } catch { /* font sistem tetap dipakai */ }
}

export function setLang(l) {
  const next = l === 'ja' ? 'ja' : 'id';
  if (locked) return;
  try { localStorage.setItem(LANG_KEY, next); } catch { /* mode privat: tetap berlaku di halaman ini */ }
  if (next === cur) return;
  cur = next;
  sync();
}
function sync() {
  document.documentElement.lang = cur;
  if (cur === 'ja') ensureJaFont();
  applyI18n();
  for (const b of document.querySelectorAll('[data-set-lang]')) b.setAttribute('aria-pressed', String(b.dataset.setLang === cur));
  for (const cb of listeners) cb(cur);
}
export function onLangChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }

/* Tombol Indonesia / 日本語. Dipasang di header; tombol diberi lang sendiri supaya pembaca layar melafalkannya benar. */
export function mountLangSwitch(box) {
  box.innerHTML = `<div class="lang-switch" role="group" aria-label="Bahasa / 言語">
    <button type="button" data-set-lang="id" lang="id" aria-pressed="${cur === 'id'}">Indonesia</button>
    <button type="button" data-set-lang="ja" lang="ja" aria-pressed="${cur === 'ja'}">日本語</button></div>`;
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-set-lang]'); if (b) setLang(b.dataset.setLang); });
}

/* Preferensi diganti di tab lain: ikuti juga di tab ini. */
window.addEventListener('storage', (e) => { if (e.key === LANG_KEY && !locked) { const n = read(); if (n !== cur) { cur = n; sync(); } } });

document.documentElement.lang = cur;
if (cur === 'ja') ensureJaFont();
