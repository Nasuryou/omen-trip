// Photo Studio Omen Trip: pengendali antarmuka.
import { api, MODE, friendlyError } from '../backend.js?v=20261206a';
import { $, $$, esc, debounce, toast, download, canvasToBlob, statsFromImageData, fitSettings } from '../common.js?v=20261206a';
import { DEFAULT_PRESETS, DEFAULT_WATERMARK } from '../site-defaults.js?v=20261206a';
import { BASIC, COLOR, EFFECTS, HSL_BANDS, ASPECTS, defaultSettings, defaultGeometry, sanitize, clone, lookOnly, toParams } from './settings.js?v=20261206a';
import { geometryMatrix, outputSize, frameSize, centeredCrop, aspectRatio } from './geometry.js?v=20261206a';
import { parseCube, lutFromStored } from './lut.js?v=20261206a';
import { analyze, adaptiveParams } from './adaptive.js?v=20261206a';
import { GLEngine } from './gl-engine.js?v=20261206a';
import { CPUEngine } from './cpu-engine.js?v=20261206a';
import { loadUserPresets, saveUserPresets, putLut, listLuts, deleteLut } from './store.js?v=20261206a';
import { prepareFile, releaseDecoder } from './heic.js?v=20261206a';
import { makeZip } from './zip.js?v=20261206a';
import { t, applyI18n, mountLangSwitch, onLangChange } from '../i18n.js?v=20261206a';

const MAX_FILES = 60;
const MAX_BYTES = 80 * 1024 * 1024;
const MAX_PIXELS = 60e6;
const OK_TYPES = /^image\/(jpeg|png|webp|heic|heif|heic-sequence|heif-sequence)$/;
const OK_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;

const S = {
  profile: null, engine: null, site: {},
  photos: [], active: -1,
  src: null, srcId: null, thumbSrc: null,
  presets: [], cat: 'all', luts: new Map(), lutLoading: new Map(), refStats: new Map(),
  view: { split: -1, original: false, crop: false },
  hslBand: 'red', exportBusy: false
};
const cur = () => S.photos[S.active] || null;
const isMobile = () => matchMedia('(max-width: 899px)').matches;

/* ============================================================ akses */
function show(id) {
  for (const v of ['view-loading', 'view-gate']) $('#' + v).hidden = v !== id;
  $('#studio').hidden = id !== 'studio';
  $('#userbox').hidden = id === 'view-loading';
}
function gate(html) { $('#view-gate').innerHTML = `<div class="state">${html}</div>`; show('view-gate'); }

/* Pilihan bahasa bersama dengan halaman staf. Teks dinamis digambar ulang dari state (lihat onLangChange di bawah). */
mountLangSwitch($('#lang-box'));
applyI18n();
function renderBanner() {
  if (MODE === 'demo') $('#banner').innerHTML = `<div class="banner banner-warn" role="status"><strong>${esc(t('Mode demo lokal.'))}</strong> ${esc(t('Login uji coba, foto tetap hanya diproses di perangkat ini.'))}</div>`;
}
renderBanner();
/* Pesan gerbang (belum login / tanpa akses / galat) disimpan sebagai fungsi supaya ikut berganti bahasa. */
let gateFn = null;
function gateMsg(fn) { gateFn = fn; gate(fn()); }

api.onAuth(async (user) => {
  if (!user) {
    $('#userbox').hidden = true;
    gateMsg(() => `<strong>${esc(t('Masuk dulu untuk memakai Photo Studio.'))}</strong>${esc(t('Photo Studio hanya untuk staf Omen Trip yang diberi akses Edit Foto.'))}<br><a class="btn" style="margin-top:.8rem" href="staff.html">${esc(t('Masuk di halaman staf'))}</a>`);
    return;
  }
  try {
    const p = await api.getProfile(user.uid);
    if (!p || p.active === false) throw new Error('Akun ini belum aktif. Hubungi admin.');
    S.profile = p;
    $('#user-name').textContent = p.name || user.email;
    if (p.role !== 'admin' && !p.perms?.photo) {
      gateMsg(() => `<strong>${esc(t('Akun ini belum punya akses Edit Foto.'))}</strong>${esc(t('Minta admin mencentang "Edit foto" di Panel admin, Akun Staf.'))}<br><a class="btn btn-ghost" style="margin-top:.8rem" href="staff.html">${esc(t('Kembali ke ruang kerja'))}</a>`);
      $('#userbox').hidden = false;
      return;
    }
    S.site = await api.getSite().catch(() => ({}));
    await start();
  } catch (e) {
    gateMsg(() => `<strong>${esc(t('Photo Studio tidak bisa dibuka.'))}</strong>${esc(friendlyError(e))}`);
  }
});
$('#btn-logout').addEventListener('click', async () => {
  if (hasUnsaved() && !(await confirmDlg(t('Keluar?'), t('Hasil edit yang belum disimpan sebagai file akan hilang.')))) return;
  await api.signOut();
});

function confirmDlg(title, text) {
  const dlg = $('#confirm-dlg');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  return new Promise((res) => {
    dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
  });
}
const hasUnsaved = () => S.photos.some((p) => p.dirty);
window.addEventListener('beforeunload', (e) => { if (hasUnsaved()) { e.preventDefault(); e.returnValue = ''; } });

/* ============================================================ mulai */
let started = false;
async function start() {
  show('studio');
  gateFn = null;
  if (started) return;
  started = true;
  // mesin: WebGL2 bila ada, selain itu CPU di Web Worker
  const canvas = $('#ps-canvas');
  const forceCpu = new URLSearchParams(location.search).get('engine') === 'cpu';
  S.engine = forceCpu ? null : GLEngine.create(canvas);
  if (!S.engine) {
    const c2 = document.createElement('canvas');
    c2.id = 'ps-canvas'; c2.setAttribute('role', 'img'); c2.setAttribute('aria-label', t('Pratinjau hasil edit'));
    c2.dataset.i18nAttr = 'aria-label'; c2.dataset.i18nSrcAriaLabel = 'Pratinjau hasil edit';
    canvas.replaceWith(c2);
    S.engine = new CPUEngine(c2);
  }
  document.body.dataset.engine = S.engine.kind;
  toolTitles();
  buildControls();
  setCropHint();
  setExMsg(() => t('Foto asli tidak pernah diubah. Hasil disimpan sebagai file baru.'));
  bindUI();
  $('#wm-text').value = S.site.watermark ?? DEFAULT_WATERMARK;
  await loadPresetRegistry();
  renderCats();
  renderStrip();
  syncAll();
}

/* ============================================================ registri preset */
async function loadPresetRegistry() {
  const list = [];
  try {
    const reg = await fetch(new URL('./presets.json', import.meta.url)).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
    for (const p of reg.presets) list.push({ ...p, kind: 'lut', lutUrl: new URL(p.lut, new URL('./presets.json', import.meta.url)).href });
  } catch (e) {
    toast(t('Daftar preset gagal dimuat. Periksa koneksi lalu muat ulang halaman.'), 'err');
  }
  const site = Array.isArray(S.site.presets) ? S.site.presets : DEFAULT_PRESETS;
  for (const p of site) {
    if (!p.url && !p.stats) continue;
    list.push({ id: 'site:' + p.id, name: p.name, desc: p.desc || '', category: 'website', kind: 'ref', url: p.url, stats: p.stats });
  }
  for (const u of loadUserPresets()) list.push({ ...u, category: 'saya', kind: 'user' });
  for (const l of await listLuts()) {
    S.luts.set('lut:' + l.id, lutFromStored(l));
    list.push({ id: 'lut:' + l.id, name: l.title, lutSize: l.size, category: 'impor', kind: 'lut', intensity: 80, look: {} });
  }
  S.presets = list;
}
const presetById = (id) => S.presets.find((p) => p.id === id);
const CATS = [['all', 'Semua'], ['musim', 'Musim'], ['gaya', 'Gaya'], ['saya', 'Preset saya'], ['impor', 'LUT impor'], ['website', 'Dari foto referensi']];
const presetName = (p) => (p.own ? t('Referensi: {name}', { name: p.name }) : p.name);
/* Keterangan preset: teks bawaan diterjemahkan, keterangan yang diisi admin/pengguna tampil apa adanya. */
function presetDesc(p) {
  if (p.kind === 'lut' && p.category === 'impor') return t('LUT impor {n}', { n: `${p.lutSize}x${p.lutSize}x${p.lutSize}` });
  if (p.kind === 'user') return t('Preset saya');
  if (p.own) return t('Foto referensi saya (sesi ini)');
  if (p.kind === 'ref') return p.desc || t('Tone disesuaikan ke foto website ini');
  return p.desc ? t(p.desc) : '';
}

async function ensureLut(id) {
  if (!id) return null;
  if (S.luts.has(id)) { S.engine.setLut(id, S.luts.get(id)); return S.luts.get(id); }
  const p = presetById(id);
  if (!p || !p.lutUrl) return null;
  if (!S.lutLoading.has(id)) {
    S.lutLoading.set(id, fetch(p.lutUrl).then((r) => { if (!r.ok) throw new Error(t('LUT tidak ditemukan')); return r.text(); })
      .then((t) => { const l = parseCube(t, p.name); S.luts.set(id, l); return l; })
      .finally(() => S.lutLoading.delete(id)));
  }
  const l = await S.lutLoading.get(id);
  S.engine.setLut(id, l);
  return l;
}
async function refStatsFor(p) {
  if (p.stats) return p.stats;
  if (S.refStats.has(p.id)) return S.refStats.get(p.id);
  const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(t('Foto referensi tidak bisa dibuka'))); i.src = p.url; });
  const k = 256 / Math.max(im.naturalWidth, im.naturalHeight), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(im, 0, 0, c.width, c.height);
  const st = statsFromImageData(ctx.getImageData(0, 0, c.width, c.height).data);
  S.refStats.set(p.id, st);
  return st;
}

/* Pengaturan lengkap bila preset p dipakai pada foto ph (komposisi & sakelar foto tetap). */
async function lookFor(p, ph, base) {
  const s = defaultSettings();
  s.geometry = clone(base.geometry);
  s.adaptive = base.adaptive; s.skinProtect = base.skinProtect;
  if (!p) return s;
  if (p.kind === 'user') { Object.assign(s, sanitize({ ...p.look, geometry: base.geometry })); s.adaptive = base.adaptive; s.skinProtect = base.skinProtect; return s; }
  if (p.kind === 'ref') {
    const f = fitSettings(ph.legacyStats, await refStatsFor(p), 0.6);
    s.exposure = Math.round(Math.log2(f.brightness / 100) * 100) / 100;
    s.contrast = Math.round((f.contrast - 100) * 1.5);
    s.saturation = f.saturation - 100;
    s.temperature = Math.round(f.warmth * 2);
    return sanitize({ ...s, preset: null });
  }
  s.preset = p.id; s.intensity = p.intensity ?? 80;
  Object.assign(s, sanitize({ ...s, ...(p.look || {}) }));
  s.preset = p.id;
  return s;
}

/* ============================================================ kontrol */
function slider(key, label, min, max, step, unit, opts = {}) {
  const id = 's-' + key.replace(/\./g, '-');
  return `<div class="sl" data-key="${key}" ${opts.hue ? 'data-hue="1"' : ''}>
    <div class="sl-top"><label for="${id}">${esc(label)}</label>
    <button type="button" class="sl-val" data-reset="${key}" aria-label="${esc(t('Kembalikan {label} ke nilai awal', { label }))}"><span data-val></span>${unit ? ' ' + unit : ''}</button></div>
    <input type="range" id="${id}" data-k="${key}" min="${min}" max="${max}" step="${step}"></div>`;
}
function buildControls() {
  // label slider ditulis dalam bahasa Indonesia di settings.js dan diterjemahkan di sini
  const tr = ([k, l, ...rest]) => slider(k, t(l), ...rest);
  const q = $('#ex-q')?.value || '92';
  $('#sl-intensity').innerHTML = slider('intensity', t('Intensitas preset'), 0, 100, 1, '%');
  $('#sl-basic').innerHTML = BASIC.map(tr).join('');
  $('#sl-color').innerHTML = COLOR.map(tr).join('');
  $('#sl-fx').innerHTML = EFFECTS.map(tr).join('');
  $('#hsl-bands').innerHTML = HSL_BANDS.map(([k, l, h]) => `<button type="button" class="ps-chip" data-band="${k}" aria-pressed="${k === S.hslBand}"><i style="background:hsl(${h} 70% 50%)" aria-hidden="true"></i>${esc(t(l))}</button>`).join('');
  renderHslSliders();
  $('#sl-grade').innerHTML = [['shadows', 'Bayangan'], ['midtones', 'Midtone'], ['highlights', 'Highlight']].map(([k, l]) =>
    `<div class="ps-grade">${slider(`grading.${k}.h`, t('{x}: rona', { x: t(l) }), 0, 360, 1, '°', { hue: true })}${slider(`grading.${k}.s`, t('{x}: kekuatan', { x: t(l) }), 0, 100, 1, '')}</div>`).join('')
    + slider('grading.balance', t('Keseimbangan (bayangan ke highlight)'), -100, 100, 1, '');
  $('#sl-straighten').innerHTML = slider('geometry.straighten', t('Luruskan'), -45, 45, 0.5, '°');
  $('#sl-quality').innerHTML = `<div class="sl"><div class="sl-top"><label for="ex-q">${esc(t('Kualitas JPEG / WebP'))}</label><span class="sl-val" id="ex-q-val">${esc(q)}</span></div><input type="range" id="ex-q" min="60" max="100" step="1" value="${esc(q)}"></div>`;
  $('#aspects').innerHTML = ASPECTS.map(([k, l]) => `<button type="button" class="ps-chip" data-aspect="${k}" aria-pressed="false">${esc(/^\d+:\d+$/.test(l) ? l : t(l))}</button>`).join('');
}
function renderHslSliders() {
  const b = S.hslBand, label = t(HSL_BANDS.find((x) => x[0] === b)[1]);
  $('#sl-hsl').innerHTML = slider(`hsl.${b}.h`, t('{x}: rona', { x: label }), -100, 100, 1, '') + slider(`hsl.${b}.s`, t('{x}: saturasi', { x: label }), -100, 100, 1, '') + slider(`hsl.${b}.l`, t('{x}: kecerahan', { x: label }), -100, 100, 1, '');
  syncSliders();
}
/* Judul (tooltip) alat di toolbar mengikuti teks tombolnya. */
function toolTitles() {
  for (const b of $$('.ps-tool')) if (!b.dataset.i18nAttr) b.title = b.querySelector('span').textContent;
}
function setCropHint() {
  $('#crop-hint').textContent = S.view.crop
    ? t('Seret kotak untuk menggeser, seret sudut untuk mengubah ukuran. Panah menggeser, Shift dan panah mengubah ukuran.')
    : t('Tekan Potong di atas untuk mengatur area potong langsung di foto.');
}
/* Pesan hasil simpan disimpan sebagai fungsi supaya ikut berganti bahasa tanpa hilang. */
let exMsgFn = null;
function setExMsg(fn) { exMsgFn = fn; $('#ex-msg').textContent = fn ? fn() : ''; }
/* Keterangan mode adaptif dari adaptive.js (teks Indonesia) diterjemahkan bagian per bagian. */
const tScene = (s) => s.split(' + ').map((x) => t(x)).join(' + ');
const tNote = (n) => { const m = /^eksposur (.+) EV$/.exec(n); return m ? t('eksposur {v} EV', { v: m[1] }) : t(n); };
const getPath = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
function setPath(o, path, v) { const ks = path.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }
function fmt(key, v) {
  if (key === 'exposure') return (v > 0 ? '+' : '') + v.toFixed(2);
  if (key.endsWith('.h') && key.startsWith('grading')) return Math.round(v);
  if (key === 'geometry.straighten') return v.toFixed(1);
  return (v > 0 && !['intensity', 'sharpness', 'noise', 'grain'].includes(key) && !key.endsWith('.s') ? '+' : '') + Math.round(v);
}
function syncSliders() {
  const s = cur()?.settings || defaultSettings();
  for (const el of $$('#studio .sl[data-key]')) {
    const key = el.dataset.key, v = getPath(s, key), inp = el.querySelector('input');
    inp.value = v;
    inp.disabled = !cur() || (key === 'intensity' && !s.preset);
    el.querySelector('[data-val]').textContent = fmt(key, Number(v));
    inp.setAttribute('aria-valuetext', fmt(key, Number(v)));
    if (el.dataset.hue) inp.style.setProperty('--hue', v);
  }
}
function syncAll() {
  const ph = cur(), s = ph?.settings || defaultSettings();
  syncSliders();
  $('#adaptive').checked = s.adaptive; $('#skin').checked = s.skinProtect;
  $('#adaptive').disabled = $('#skin').disabled = !ph;
  const p = s.preset ? presetById(s.preset) : null;
  const rp = ph?.refId ? presetById(ph.refId) : null;
  $('#preset-name').textContent = p ? presetName(p) : rp ? presetName(rp) : (ph?.refName || t('Tanpa preset'));
  const a = ph && s.adaptive ? ph.adapt : null;
  $('#adaptive-info').textContent = !s.adaptive ? t('Mati: preset selalu memberi hasil yang sama di semua foto.')
    : a ? `${t('Terbaca: {scene}.', { scene: tScene(a.scene) })} ${a.notes.length ? t('Koreksi: {list}.', { list: a.notes.map(tNote).join(t(', ')) }) : t('Tidak perlu koreksi.')}` : '';
  for (const b of $$('#aspects [data-aspect]')) b.setAttribute('aria-pressed', String(b.dataset.aspect === s.geometry.aspect));
  $('#flip-h').setAttribute('aria-pressed', String(s.geometry.flipH)); $('#flip-v').setAttribute('aria-pressed', String(s.geometry.flipV));
  const none = !ph;
  for (const id of ['t-split', 't-hold', 't-crop', 't-reset', 't-export', 'ex-one', 'rot-l', 'rot-r', 'flip-h', 'flip-v', 'geo-reset', 'up-save', 'json-export']) $('#' + id).disabled = none;
  $('#ex-all').disabled = $('#apply-all').disabled = S.photos.length < 2;
  $('#ex-all').disabled = S.photos.length < 1;
  $('#t-undo').disabled = !ph || ph.hpos <= 0;
  $('#t-redo').disabled = !ph || ph.hpos >= ph.hist.length - 1;
  for (const b of $$('#strip [data-preset]')) b.setAttribute('aria-pressed', String((b.dataset.preset || null) === (s.preset || ph?.refId || null) || (!b.dataset.preset && !s.preset && !ph?.refId)));
  $('#lib-count').textContent = S.photos.length ? `(${S.photos.length})` : '';
}

/* ============================================================ riwayat */
function commit() {
  const ph = cur();
  if (!ph) return;
  const snap = JSON.stringify({ s: ph.settings, ref: ph.refId || null, refName: ph.refName || null });
  if (ph.hist[ph.hpos] === snap) return;
  ph.hist = ph.hist.slice(0, ph.hpos + 1);
  ph.hist.push(snap);
  if (ph.hist.length > 100) ph.hist.shift();
  ph.hpos = ph.hist.length - 1;
  ph.dirty = true;
  syncAll();
}
function travel(d) {
  const ph = cur();
  if (!ph) return;
  const i = ph.hpos + d;
  if (i < 0 || i >= ph.hist.length) return;
  ph.hpos = i;
  const o = JSON.parse(ph.hist[i]);
  ph.settings = o.s; ph.refId = o.ref; ph.refName = o.refName;
  syncAll();
  requestRender();
  toast(d < 0 ? t('Diurungkan.') : t('Diulangi.'));
}

/* ============================================================ render */
let raf = 0, rendering = false, again = false;
function requestRender() {
  if (raf) return;
  raf = requestAnimationFrame(async () => {
    raf = 0;
    if (rendering) { again = true; return; }
    rendering = true;
    try { await renderNow(); } catch (e) { console.error(e); toast(t('Pratinjau gagal: {msg}', { msg: e.message }), 'err'); }
    rendering = false;
    if (again) { again = false; requestRender(); }
  });
}
function jobFor(ph, srcW, srcH, settings, maxSide, { ignoreCrop = false, view = {} } = {}) {
  const geo = geometryMatrix(srcW, srcH, settings.geometry, ignoreCrop);
  const [outW, outH] = outputSize(srcW, srcH, settings.geometry, maxSide, ignoreCrop);
  return { params: toParams(settings, ph.adapt), lutKey: settings.preset, geo: geo.m, outW, outH, split: view.split ?? -1, original: !!view.original };
}
async function renderNow() {
  const ph = cur();
  if (!ph || !S.src || S.srcId !== ph.id) return;
  const s = ph.settings;
  if (s.preset && !S.engine.hasLut(s.preset)) await ensureLut(s.preset).catch(() => toast(t('LUT preset gagal dimuat.'), 'err'));
  const box = $('#ps-stage').getBoundingClientRect();
  const maxSide = Math.min(S.engine.maxTex, Math.round(Math.max(box.width, box.height) * Math.min(2, devicePixelRatio || 1)), 2400);
  const job = jobFor(ph, S.src.w, S.src.h, s, maxSide, { ignoreCrop: S.view.crop, view: S.view.crop ? {} : S.view });
  await S.engine.render(S.src, job);
  layoutCanvas(job.outW / job.outH);
  $('#stage-tag').textContent = S.view.original ? t('Foto asli') : S.view.split >= 0 ? '' : S.view.crop ? t('Atur area potong') : '';
}
function layoutCanvas(aspect) {
  const box = $('#canvas-box'), stage = $('#ps-stage').getBoundingClientRect();
  const pad = 16, W = stage.width - pad * 2, H = stage.height - pad * 2;
  let w = W, h = W / aspect;
  if (h > H) { h = H; w = H * aspect; }
  box.style.width = Math.max(1, Math.floor(w)) + 'px';
  box.style.height = Math.max(1, Math.floor(h)) + 'px';
  if (S.view.crop) drawCropRect();
}
new ResizeObserver(() => { if (cur()) requestRender(); }).observe(document.documentElement);

/* ============================================================ foto */
async function decodeFile(file, maxSide) {
  // orientasi EXIF dibaca browser (imageOrientation: from-image), lalu diskalakan dengan resampling berkualitas
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    bmp = await new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error(t('format tidak didukung browser ini'))); };
      img.src = url;
    });
  }
  const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight;
  const k = Math.min(1, maxSide / Math.max(w0, h0), Math.sqrt(MAX_PIXELS / (w0 * h0)));
  const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return { canvas: c, fullW: w0, fullH: h0, scaled: k < 1 };
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'p' + Date.now() + Math.random().toString(36).slice(2));

const OPEN_FAIL = 'Foto ini tidak bisa dibuka. Coba pilih foto lain.';
/* Foto yang gagal dibuka tetap terdaftar (nama + pesan) sampai pengguna menutupnya atau memilih foto lagi. */
let openErrNames = [];
function renderOpenErrors(names) {
  openErrNames = names;
  const box = $('#lib-errors');
  box.hidden = !names.length;
  box.innerHTML = names.length ? `<ul>${names.map((n) => `<li><b>${esc(n)}</b><span>${esc(t(OPEN_FAIL))}</span></li>`).join('')}</ul>
    <button type="button" class="ps-x" id="lib-errors-close">${esc(t('Tutup pesan'))}</button>` : '';
}
async function addFiles(files) {
  const list = Array.from(files);
  const bad = [], ok = [], failed = [];
  renderOpenErrors([]);
  for (const f of list) {
    if (!(OK_TYPES.test(f.type) || OK_EXT.test(f.name))) bad.push(`${f.name}: ${t('bukan foto JPEG/PNG/WebP/HEIC')}`);
    else if (f.size > MAX_BYTES) bad.push(`${f.name}: ${t('lebih dari 80 MB')}`);
    else ok.push(f);
  }
  const room = MAX_FILES - S.photos.length;
  if (ok.length > room) bad.push(t('Maksimal {max} foto per sesi. {n} foto tidak dimuat.', { max: MAX_FILES, n: ok.length - Math.max(room, 0) }));
  const take = ok.slice(0, Math.max(room, 0));
  const prog = $('#lib-progress');
  // selama membuka, layar kosong "Belum ada foto" disembunyikan supaya tidak bertentangan dengan pesan ini
  S.opening = take.length > 0;
  if (take.length && !S.photos.length) { busy(true, 'Sedang membuka foto…'); renderLibrary(); }
  for (let i = 0; i < take.length; i++) {
    prog.textContent = take.length > 1 ? t('Sedang membuka foto… ({i} dari {n})', { i: i + 1, n: take.length }) : t('Sedang membuka foto…');
    try {
      // HEIC/HEIF diubah dulu ke bentuk yang bisa dibaca alur editor; file lain diteruskan apa adanya
      const file = (await prepareFile(take[i])).file;
      const d = await decodeFile(file, 320);
      const small = d.canvas.getContext('2d').getImageData(0, 0, d.canvas.width, d.canvas.height);
      const st = analyze(small);
      const s = defaultSettings();
      S.photos.push({
        id: uid(), file, name: take[i].name, fullW: d.fullW, fullH: d.fullH,
        thumb: d.canvas.toDataURL('image/jpeg', 0.8), thumbCanvas: d.canvas, stats: st, adapt: adaptiveParams(st),
        legacyStats: statsFromImageData(small.data), settings: s, hist: [JSON.stringify({ s, ref: null, refName: null })], hpos: 0, dirty: false
      });
    } catch (e) {
      console.warn(take[i].name, e);
      failed.push(take[i].name);
      renderOpenErrors(failed);
    }
    renderLibrary();
  }
  releaseDecoder();
  S.opening = false;
  prog.textContent = '';
  busy(false);
  renderLibrary();
  // di HP daftar foto ada di panel terpisah, jadi foto yang gagal juga diumumkan lewat toast
  if (failed.length) toast(failed.length === 1 ? `${failed[0]}: ${t(OPEN_FAIL)}` : t('{n} foto tidak bisa dibuka ({names}). Coba pilih foto lain.', { n: failed.length, names: failed.slice(0, 2).join(', ') + (failed.length > 2 ? ', ...' : '') }), 'err', { key: 'open-fail' });
  if (bad.length) toast(bad.slice(0, 3).join(' · ') + (bad.length > 3 ? ' ' + t('(+{n} lainnya)', { n: bad.length - 3 }) : ''), 'err');
  if (S.active < 0 && S.photos.length) await selectPhoto(0);
  syncAll();
}
function renderLibrary() {
  $('#lib-list').innerHTML = S.photos.map((p, i) => `<div class="ps-lib-item" role="listitem">
    <button type="button" class="ps-lib-thumb" data-photo="${i}" aria-pressed="${i === S.active}" aria-label="${esc(t('Edit {name}', { name: p.name }))}"><img src="${p.thumb}" alt="" width="64" height="64"></button>
    <div class="ps-lib-meta"><b>${esc(p.name)}</b><small>${p.fullW}x${p.fullH}${p.dirty ? ' · ' + esc(t('diedit')) : ''}</small></div>
    <button type="button" class="ps-x" data-remove="${i}" aria-label="${esc(t('Buang {name} dari daftar', { name: p.name }))}">${esc(t('Buang'))}</button></div>`).join('');
  $('#stage-empty').hidden = S.photos.length > 0 || !!S.opening;
  $('#canvas-box').hidden = !S.photos.length;
  $('#lib-count').textContent = S.photos.length ? `(${S.photos.length})` : '';
}
async function selectPhoto(i) {
  const ph = S.photos[i];
  if (!ph) return;
  if (S.view.crop) exitCrop(false);
  S.active = i;
  renderLibrary();
  syncAll();
  busy(true, 'Memuat foto...');
  try {
    const maxSide = Math.min(S.engine.maxTex, isMobile() ? 1600 : 2048);
    const d = await decodeFile(ph.file, maxSide);
    if (S.active !== i) return;
    const old = S.src, oldThumb = S.thumbSrc;
    S.src = await S.engine.loadSource(d.canvas);
    S.srcId = ph.id;
    S.thumbSrc = await S.engine.loadSource(ph.thumbCanvas);
    S.engine.freeSource(old); S.engine.freeSource(oldThumb);
    requestRender();
    renderStrip();
  } catch (e) {
    toast(t('Foto gagal dimuat: {msg}', { msg: e.message }), 'err');
  } finally { busy(false); }
}
/* text = teks sumber bahasa Indonesia; disimpan supaya bisa diterjemahkan ulang saat bahasa diganti. */
let busySrc = 'Memproses...';
function busy(on, text = 'Memproses...') { busySrc = text; $('#stage-busy').hidden = !on; $('#busy-text').textContent = t(text); }

/* ============================================================ strip preset (thumbnail dari foto pengguna) */
function renderCats() {
  const have = new Set(S.presets.map((p) => p.category));
  $('#cats').innerHTML = CATS.filter(([k]) => k === 'all' || have.has(k)).map(([k, l]) => `<button type="button" class="ps-chip" data-cat="${k}" aria-pressed="${k === S.cat}">${esc(t(l))}</button>`).join('');
}
let thumbToken = 0;
async function renderStrip() {
  const list = S.presets.filter((p) => S.cat === 'all' || p.category === S.cat);
  const items = [{ id: '', name: t('Asli'), plain: true }, ...list];
  $('#strip').innerHTML = items.map((p) => `<button type="button" class="ps-preset" data-preset="${esc(p.id)}" aria-pressed="false" title="${esc(p.plain ? t('Tanpa preset') : presetDesc(p))}">
      <span class="ps-thumb"><canvas width="96" height="96" aria-hidden="true"></canvas></span><span class="ps-pname">${esc(p.plain ? p.name : presetName(p))}</span></button>`).join('');
  syncAll();
  const ph = cur();
  if (!ph || !S.thumbSrc) return;
  const token = ++thumbToken;
  for (const btn of $$('#strip [data-preset]')) {
    if (token !== thumbToken || cur() !== ph) return;
    const p = btn.dataset.preset ? presetById(btn.dataset.preset) : null;
    try {
      const s = await lookFor(p, ph, ph.settings);
      if (s.preset) await ensureLut(s.preset);
      s.geometry = defaultGeometry(); s.geometry.rot = ph.settings.geometry.rot; s.geometry.flipH = ph.settings.geometry.flipH;
      const job = jobFor(ph, S.thumbSrc.w, S.thumbSrc.h, s, 96);
      const im = await S.engine.renderPixels(S.thumbSrc, job);
      if (token !== thumbToken) return;
      const cv = btn.querySelector('canvas');
      cv.width = im.width; cv.height = im.height;
      cv.getContext('2d').putImageData(im, 0, 0);
    } catch (e) { btn.querySelector('.ps-thumb').classList.add('ps-thumb-err'); }
    await new Promise((r) => setTimeout(r, 0)); // beri jeda agar tampilan tetap responsif
  }
}
async function applyPreset(id) {
  const ph = cur();
  if (!ph) return;
  const p = id ? presetById(id) : null;
  busy(true, 'Menerapkan preset...');
  try {
    const s = await lookFor(p, ph, ph.settings);
    if (s.preset) await ensureLut(s.preset);
    ph.settings = s;
    ph.refId = p?.kind === 'ref' ? p.id : null;
    ph.refName = p?.kind === 'ref' ? p.name : null;
    commit();
    requestRender();
  } catch (e) { toast(t('Preset gagal diterapkan: {msg}', { msg: e.message }), 'err'); }
  finally { busy(false); }
}

/* ============================================================ potong */
let cropDraft = null;
function enterCrop() {
  const ph = cur();
  if (!ph) return;
  S.view.crop = true;
  S.view.split = -1; $('#split').hidden = true; $('#t-split').setAttribute('aria-pressed', 'false');
  cropDraft = clone(ph.settings.geometry.crop);
  $('#crop').hidden = false;
  drawCropRect();
  $('#t-crop').setAttribute('aria-pressed', 'true');
  $('#crop-done').hidden = false;
  setCropHint();
  setSection('potong');
  requestRender();
  setTimeout(() => $('#crop-rect').focus(), 50);
}
function exitCrop(apply = true) {
  const ph = cur();
  if (!S.view.crop) return;
  S.view.crop = false;
  $('#crop').hidden = true;
  $('#t-crop').setAttribute('aria-pressed', 'false');
  $('#crop-done').hidden = true;
  setCropHint();
  if (apply && ph && cropDraft) { ph.settings.geometry.crop = cropDraft; commit(); }
  cropDraft = null;
  requestRender();
}
function frameDims() { const ph = cur(); return frameSize(ph.fullW, ph.fullH, ph.settings.geometry.rot); }
function drawCropRect() {
  const c = cropDraft;
  if (!c) return;
  const r = $('#crop-rect');
  r.style.left = c.x * 100 + '%'; r.style.top = c.y * 100 + '%'; r.style.width = c.w * 100 + '%'; r.style.height = c.h * 100 + '%';
}
function clampCrop(c, ratio) {
  // ratio dalam satuan normal bingkai (w/h normal); null = bebas
  c.w = Math.min(1, Math.max(0.05, c.w)); c.h = Math.min(1, Math.max(0.05, c.h));
  if (ratio) { if (c.w / c.h > ratio) c.w = c.h * ratio; else c.h = c.w / ratio; if (c.w > 1) { c.w = 1; c.h = 1 / ratio; } if (c.h > 1) { c.h = 1; c.w = ratio; } }
  c.x = Math.min(1 - c.w, Math.max(0, c.x)); c.y = Math.min(1 - c.h, Math.max(0, c.y));
  return c;
}
function normRatio() {
  const [fw, fh] = frameDims(), r = aspectRatio(cur().settings.geometry.aspect, fw, fh);
  return r ? r / (fw / fh) : null;
}
function setAspect(a) {
  const ph = cur();
  if (!ph) return;
  ph.settings.geometry.aspect = a;
  const [fw, fh] = frameDims(), r = aspectRatio(a, fw, fh);
  const crop = a === 'free' ? (cropDraft || ph.settings.geometry.crop) : centeredCrop(fw, fh, r);
  if (S.view.crop) { cropDraft = crop; drawCropRect(); syncAll(); }
  else { ph.settings.geometry.crop = crop; commit(); requestRender(); }
}
function bindCrop() {
  const rect = $('#crop-rect'), area = $('#crop');
  let drag = null;
  rect.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const b = area.getBoundingClientRect();
    drag = { mode: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, c: clone(cropDraft), bw: b.width, bh: b.height };
    rect.setPointerCapture(e.pointerId);
  });
  rect.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / drag.bw, dy = (e.clientY - drag.y) / drag.bh, c = clone(drag.c), ratio = normRatio();
    if (drag.mode === 'move') { c.x += dx; c.y += dy; }
    else {
      const m = drag.mode, right = c.x + c.w, bottom = c.y + c.h;
      if (m.includes('e')) c.w += dx; if (m.includes('s')) c.h += dy;
      if (m.includes('w')) { c.w -= dx; c.x += dx; } if (m.includes('n')) { c.h -= dy; c.y += dy; }
      if (ratio) { if (Math.abs(dx) > Math.abs(dy)) c.h = c.w / ratio; else c.w = c.h * ratio; }
      if (m.includes('w')) c.x = right - c.w; if (m.includes('n')) c.y = bottom - c.h;
    }
    cropDraft = clampCrop(c, ratio);
    drawCropRect();
  });
  const end = () => { drag = null; };
  rect.addEventListener('pointerup', end); rect.addEventListener('pointercancel', end);
  rect.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'Enter') { e.preventDefault(); exitCrop(true); return; }
    if (e.key === 'Escape') { e.preventDefault(); exitCrop(false); return; }
    if (!k) return;
    e.preventDefault();
    const st = 0.01, c = clone(cropDraft), ratio = normRatio();
    if (e.shiftKey) { c.w += k[0] * st; c.h += ratio ? (k[0] * st) / ratio : k[1] * st; if (ratio && k[1]) { c.h += k[1] * st; c.w = c.h * ratio; } }
    else { c.x += k[0] * st; c.y += k[1] * st; }
    cropDraft = clampCrop(c, ratio);
    drawCropRect();
  });
}

/* ============================================================ bandingkan */
function bindCompare() {
  $('#t-split').addEventListener('click', () => {
    if (S.view.crop) exitCrop(true);
    const on = S.view.split < 0;
    S.view.split = on ? 0.5 : -1;
    $('#split').hidden = !on;
    $('#t-split').setAttribute('aria-pressed', String(on));
    positionSplit();
    requestRender();
  });
  const handle = $('#split-handle'), box = $('#canvas-box');
  let drag = false;
  const move = (x) => {
    const b = box.getBoundingClientRect();
    S.view.split = Math.min(1, Math.max(0, (x - b.left) / b.width));
    positionSplit(); requestRender();
  };
  $('#split').addEventListener('pointerdown', (e) => { drag = true; $('#split').setPointerCapture(e.pointerId); move(e.clientX); });
  $('#split').addEventListener('pointermove', (e) => { if (drag) move(e.clientX); });
  $('#split').addEventListener('pointerup', () => { drag = false; });
  handle.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key];
    if (!d) return;
    e.preventDefault();
    S.view.split = Math.min(1, Math.max(0, S.view.split + d)); positionSplit(); requestRender();
  });
  const hold = (on) => { if (!cur()) return; S.view.original = on; $('#t-hold').classList.toggle('on', on); requestRender(); };
  const th = $('#t-hold');
  th.addEventListener('pointerdown', (e) => { e.preventDefault(); hold(true); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) th.addEventListener(ev, () => S.view.original && hold(false));
  th.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); hold(true); } });
  th.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') hold(false); });
  document.addEventListener('keydown', (e) => { if (e.key === '\\' && !e.repeat && !isTyping(e)) hold(true); });
  document.addEventListener('keyup', (e) => { if (e.key === '\\') hold(false); });
}
function positionSplit() { $('#split').style.setProperty('--x', (Math.max(0, S.view.split) * 100) + '%'); }
const isTyping = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range';

/* ============================================================ ekspor */
async function renderExport(ph, opts) {
  const s = ph.settings;
  if (s.preset) await ensureLut(s.preset);
  // ukuran target, lalu decode sumber secukupnya (tidak lebih besar dari perlu, maksimal batas GPU)
  const [fullOutW, fullOutH] = outputSize(ph.fullW, ph.fullH, s.geometry);
  const want = opts.maxSide ? Math.min(1, opts.maxSide / Math.max(fullOutW, fullOutH)) : 1;
  const srcSide = Math.min(S.engine.maxTex, Math.ceil(Math.max(ph.fullW, ph.fullH) * Math.min(1, want * 1.25)));
  const d = await decodeFile(ph.file, srcSide);
  const src = await S.engine.loadSource(d.canvas);
  d.canvas.width = d.canvas.height = 0; // lepaskan memori kanvas sementara
  try {
    const outMax = Math.round(Math.max(fullOutW, fullOutH) * want);
    const job = jobFor(ph, src.w, src.h, s, outMax);
    const lim = S.engine.kind === 'webgl2' ? Math.min(S.engine.maxTex, S.engine.gl.getParameter(S.engine.gl.MAX_RENDERBUFFER_SIZE)) : 16384;
    if (Math.max(job.outW, job.outH) > lim) { const k = lim / Math.max(job.outW, job.outH); job.outW = Math.floor(job.outW * k); job.outH = Math.floor(job.outH * k); }
    const im = await S.engine.renderPixels(src, job);
    const c = document.createElement('canvas');
    c.width = im.width; c.height = im.height;
    const ctx = c.getContext('2d');
    ctx.putImageData(im, 0, 0);
    if (opts.wm) {
      const fs = Math.max(18, Math.round(c.width * 0.022));
      ctx.font = `600 ${fs}px "DM Sans", sans-serif`;
      ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(255,255,255,.88)';
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = Math.round(fs / 3);
      ctx.fillText(opts.wm, c.width - fs, c.height - fs);
    }
    const blob = await canvasToBlob(c, opts.type, opts.q);
    c.width = c.height = 0;
    return { blob, w: im.width, h: im.height, scaled: d.scaled || job.outW < Math.round(fullOutW * want) - 1 };
  } finally { S.engine.freeSource(src); }
}
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function outName(ph, type) {
  const tag = ph.settings.preset || (ph.refId ? (ph.refId.startsWith('site:own-') ? 'referensi' : ph.refId.replace(/^site:/, '')) : 'edit');
  return `${ph.name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_')}_omentrip_${tag.replace(/[^\w-]+/g, '-')}.${EXT[type] || 'jpg'}`;
}
function exportOpts() {
  return { type: $('#ex-format').value, q: Number($('#ex-q').value) / 100, maxSide: Number($('#ex-size').value) || 0, wm: $('#wm-on').checked ? $('#wm-text').value.trim() : '' };
}
function typeNote(want, blob) {
  return blob.type && blob.type !== want ? ' ' + t('Browser ini tidak bisa membuat {a}, jadi disimpan sebagai {b}.', { a: want.split('/')[1].toUpperCase(), b: blob.type.split('/')[1].toUpperCase() }) : '';
}
async function exportOne() {
  const ph = cur();
  if (!ph || S.exportBusy) return;
  S.exportBusy = true;
  const o = exportOpts();
  busy(true, 'Memproses resolusi penuh...');
  setExMsg(() => t('Memproses resolusi penuh...'));
  try {
    const r = await renderExport(ph, o);
    const type = r.blob.type || o.type;
    download(r.blob, outName(ph, type));
    ph.dirty = false; renderLibrary();
    setExMsg(() => t('Tersimpan {w}x{h} px.', { w: r.w, h: r.h }) + typeNote(o.type, r.blob) + (r.scaled ? ' ' + t('Ukuran dibatasi kemampuan perangkat ini.') : ''));
    toast(t('Foto disimpan.'));
  } catch (e) {
    setExMsg(() => t('Gagal menyimpan: {msg}', { msg: e.message }));
    toast(t('Foto gagal disimpan: {msg}', { msg: e.message }), 'err');
  } finally { busy(false); S.exportBusy = false; }
}
async function exportAll() {
  if (!S.photos.length || S.exportBusy) return;
  S.exportBusy = true;
  const o = exportOpts(), bar = $('#ex-progress'), files = [], names = new Set();
  bar.hidden = false;
  let failed = 0;
  for (let i = 0; i < S.photos.length; i++) {
    const ph = S.photos[i];
    const n = i + 1, tot = S.photos.length;
    setExMsg(() => t('Memproses foto {i} dari {n}...', { i: n, n: tot }));
    try {
      const r = await renderExport(ph, o);
      let name = outName(ph, r.blob.type || o.type), n = 1;
      while (names.has(name)) name = name.replace(/(\.\w+)$/, `_${++n}$1`);
      names.add(name);
      files.push({ name, blob: r.blob });
      ph.dirty = false;
    } catch (e) { failed++; console.warn(ph.name, e); }
    bar.firstElementChild.style.width = Math.round(((i + 1) / S.photos.length) * 100) + '%';
    await new Promise((r) => setTimeout(r, 0));
  }
  if (files.length) download(await makeZip(files), `Omentrip_PhotoStudio_${new Date().toISOString().slice(0, 10)}.zip`);
  const okN = files.length;
  setExMsg(() => (failed ? t('{n} foto disimpan dalam ZIP, {f} gagal.', { n: okN, f: failed }) : t('{n} foto disimpan dalam ZIP.', { n: okN })));
  bar.hidden = true;
  renderLibrary();
  S.exportBusy = false;
}

/* ============================================================ preset saya, JSON, LUT */
function renderUserPresets() {
  const list = S.presets.filter((p) => p.kind === 'user' || p.category === 'impor');
  $('#user-preset-list').innerHTML = list.length
    ? list.map((p) => `<div class="ps-mini"><span>${esc(p.name)}</span><button type="button" class="ps-x" data-del-preset="${esc(p.id)}" aria-label="${esc(t('Hapus {name}', { name: p.name }))}">${esc(t('Hapus'))}</button></div>`).join('')
    : '';
}
async function saveUserPreset() {
  const ph = cur();
  const name = $('#up-name').value.trim();
  if (!ph) return;
  if (!name) { toast(t('Tulis nama preset dulu.'), 'err'); $('#up-name').focus(); return; }
  const list = loadUserPresets();
  const p = { id: 'user:' + uid().slice(0, 12), name, desc: 'Preset saya', look: lookOnly(ph.settings) };
  list.push(p);
  if (!saveUserPresets(list)) { toast(t('Penyimpanan browser penuh.'), 'err'); return; }
  S.presets.push({ ...p, category: 'saya', kind: 'user' });
  $('#up-name').value = '';
  renderCats(); renderStrip(); renderUserPresets();
  toast(t('Preset disimpan di browser ini.'));
}
function exportJson() {
  const ph = cur();
  if (!ph) return;
  const p = ph.settings.preset ? presetById(ph.settings.preset) : null;
  const data = { app: 'Omen Trip Photo Studio', version: 1, presetName: p?.name || null, settings: lookOnly(ph.settings) };
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `pengaturan_${(p?.id || 'edit')}.json`);
}
async function importJson(file) {
  const ph = cur();
  if (!file) return;
  if (file.size > 200000) { toast(t('File JSON terlalu besar.'), 'err'); return; }
  try {
    const o = JSON.parse(await file.text());
    const s = sanitize(o.settings || o);
    if (s.preset && !presetById(s.preset)) { toast(t('Preset di file ini tidak ada di sini. Pengaturan lain tetap dipakai.'), 'err'); s.preset = null; }
    if (!ph) { toast(t('Muat foto dulu, lalu impor pengaturan.'), 'err'); return; }
    s.geometry = ph.settings.geometry;
    ph.settings = s; ph.refId = null; ph.refName = null;
    commit(); requestRender();
    toast(t('Pengaturan diterapkan.'));
  } catch { toast(t('File bukan pengaturan Photo Studio yang valid.'), 'err'); }
}
async function importCube(file) {
  if (!file) return;
  try {
    if (file.size > 40 * 1024 * 1024) throw new Error(t('File LUT terlalu besar (maksimal 40 MB).'));
    const lut = parseCube(await file.text(), file.name.replace(/\.cube$/i, ''));
    const id = uid().slice(0, 12);
    const title = (lut.title || file.name).slice(0, 60);
    await putLut({ id, title, size: lut.size, data: lut.data }).catch(() => toast(t('LUT dipakai, tapi tidak bisa disimpan permanen di browser ini.'), 'err'));
    S.luts.set('lut:' + id, lut);
    S.presets.push({ id: 'lut:' + id, name: title, lutSize: lut.size, category: 'impor', kind: 'lut', intensity: 80, look: {} });
    renderCats(); renderUserPresets();
    S.cat = 'impor'; renderCats(); await renderStrip();
    if (cur()) await applyPreset('lut:' + id);
    toast(t('LUT {n} dimuat.', { n: `${lut.size}x${lut.size}x${lut.size}` }));
  } catch (e) { toast(t('LUT tidak bisa dipakai: {msg}', { msg: e.message }), 'err'); }
}
/* Foto contoh milik sendiri: tone foto tamu digeser ke arah foto ini (berlaku selama tab terbuka). */
async function useOwnReference(file) {
  if (!file) return;
  try {
    const d = await decodeFile((await prepareFile(file)).file, 256);
    releaseDecoder();
    const st = statsFromImageData(d.canvas.getContext('2d').getImageData(0, 0, d.canvas.width, d.canvas.height).data);
    const id = 'site:own-' + uid().slice(0, 8);
    S.presets.push({ id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 24), own: true, category: 'website', kind: 'ref', stats: st });
    S.cat = 'website'; renderCats(); await renderStrip();
    if (cur()) await applyPreset(id);
    toast(t('Foto referensi dibaca. Berlaku selama halaman ini terbuka.'));
  } catch (e) { toast(t('Foto referensi tidak bisa dibuka: {msg}', { msg: e.message }), 'err'); }
}
async function deletePreset(id) {
  const p = presetById(id);
  if (!p || !(await confirmDlg(t('Hapus preset?'), t('"{name}" dihapus dari browser ini.', { name: p.name })))) return;
  if (p.kind === 'user') saveUserPresets(loadUserPresets().filter((x) => x.id !== id));
  else await deleteLut(id.replace(/^lut:/, '')).catch(() => {});
  S.presets = S.presets.filter((x) => x.id !== id);
  for (const ph of S.photos) if (ph.settings.preset === id) { ph.settings.preset = null; }
  if (S.cat !== 'all' && !S.presets.some((x) => x.category === S.cat)) S.cat = 'all';
  renderCats(); renderStrip(); renderUserPresets(); requestRender();
}

/* ============================================================ bagian (HP) */
function setSection(sec) {
  $('#studio').dataset.sec = sec;
  for (const b of $$('#bottombar [data-sec]')) b.setAttribute('aria-current', b.dataset.sec === sec ? 'true' : 'false');
}

/* ============================================================ ikatan event */
function bindUI() {
  const fileIn = $('#file-in');
  fileIn.addEventListener('change', () => { addFiles(fileIn.files); fileIn.value = ''; });
  $('#lib-errors').addEventListener('click', (e) => { if (e.target.id === 'lib-errors-close') { renderOpenErrors([]); fileIn.focus(); } });
  const drop = $('#drop');
  for (const el of [drop, $('#ps-stage')]) {
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
    el.addEventListener('dragleave', () => el.classList.remove('drag'));
    el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drag'); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); });
  }
  $('#lib-list').addEventListener('click', async (e) => {
    const t = e.target.closest('[data-photo]');
    if (t) { await selectPhoto(Number(t.dataset.photo)); if (isMobile()) setSection('preset'); return; }
    const r = e.target.closest('[data-remove]');
    if (r) {
      const i = Number(r.dataset.remove), ph = S.photos[i];
      if (ph.dirty && !(await confirmDlg(t('Buang foto dari daftar?'), t('Hasil edit foto ini belum disimpan sebagai file. Foto asli di perangkatmu tidak terhapus.')))) return;
      S.photos.splice(i, 1);
      if (S.active === i) { S.active = -1; S.engine.freeSource(S.src); S.src = null; S.srcId = null; if (S.photos.length) await selectPhoto(Math.min(i, S.photos.length - 1)); }
      else if (S.active > i) S.active--;
      renderLibrary(); syncAll();
      if (!S.photos.length) renderStrip();
    }
  });
  // slider: input = pratinjau langsung, change = masuk riwayat
  const controls = $('#studio');
  controls.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'ex-q') { $('#ex-q-val').textContent = t.value; return; }
    if (!t.dataset.k || !cur()) return;
    setPath(cur().settings, t.dataset.k, Number(t.value));
    const row = t.closest('.sl');
    row.querySelector('[data-val]').textContent = fmt(t.dataset.k, Number(t.value));
    t.setAttribute('aria-valuetext', fmt(t.dataset.k, Number(t.value)));
    if (row.dataset.hue) t.style.setProperty('--hue', t.value);
    if (t.dataset.k === 'geometry.straighten' && !S.view.crop) { /* luruskan langsung dipotong otomatis */ }
    requestRender();
  });
  controls.addEventListener('change', (e) => { if (e.target.dataset?.k && cur()) commit(); });
  controls.addEventListener('dblclick', (e) => { const t = e.target.closest('input[type=range][data-k]'); if (t) resetKey(t.dataset.k); });
  controls.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.reset) resetKey(b.dataset.reset);
    else if (b.dataset.resetGroup) resetGroup(b.dataset.resetGroup);
    else if (b.dataset.band) { S.hslBand = b.dataset.band; $$('#hsl-bands [data-band]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); renderHslSliders(); }
    else if (b.dataset.cat) { S.cat = b.dataset.cat; renderCats(); renderStrip(); }
    else if (b.dataset.preset !== undefined) applyPreset(b.dataset.preset || null);
    else if (b.dataset.aspect) setAspect(b.dataset.aspect);
    else if (b.dataset.sec) setSection(b.dataset.sec);
    else if (b.dataset.delPreset) deletePreset(b.dataset.delPreset);
  });
  $('#adaptive').addEventListener('change', (e) => { if (!cur()) return; cur().settings.adaptive = e.target.checked; commit(); requestRender(); renderStrip(); });
  $('#skin').addEventListener('change', (e) => { if (!cur()) return; cur().settings.skinProtect = e.target.checked; commit(); requestRender(); });
  $('#t-undo').addEventListener('click', () => travel(-1));
  $('#t-redo').addEventListener('click', () => travel(1));
  $('#t-reset').addEventListener('click', async () => {
    const ph = cur();
    if (!ph || !(await confirmDlg(t('Reset semua pengaturan?'), t('Preset, penyesuaian, dan potongan foto ini kembali ke awal. Bisa dibatalkan dengan Urungkan.')))) return;
    ph.settings = defaultSettings(); ph.refId = null; ph.refName = null;
    commit(); requestRender();
  });
  $('#t-crop').addEventListener('click', () => (S.view.crop ? exitCrop(true) : enterCrop()));
  $('#crop-done').addEventListener('click', () => exitCrop(true));
  $('#t-export').addEventListener('click', () => { setSection('ekspor'); if (!isMobile()) exportOne(); else $('#ex-one').focus(); });
  $('#ex-one').addEventListener('click', exportOne);
  $('#ex-all').addEventListener('click', exportAll);
  $('#apply-all').addEventListener('click', async () => {
    const ph = cur();
    if (!ph || !(await confirmDlg(t('Terapkan ke semua foto?'), t('Preset dan penyesuaian foto ini dipakai di {n} foto lain. Potongan tiap foto tidak berubah.', { n: S.photos.length - 1 })))) return;
    for (const p of S.photos) {
      if (p === ph) continue;
      const geo = p.settings.geometry;
      p.settings = clone(ph.settings); p.settings.geometry = geo; p.refId = ph.refId; p.refName = ph.refName;
      p.hist.push(JSON.stringify({ s: p.settings, ref: p.refId, refName: p.refName })); p.hpos = p.hist.length - 1; p.dirty = true;
    }
    renderLibrary();
    toast(t('Pengaturan diterapkan ke semua foto.'));
  });
  $('#rot-l').addEventListener('click', () => rotate(-90));
  $('#rot-r').addEventListener('click', () => rotate(90));
  $('#flip-h').addEventListener('click', () => { const g = cur().settings.geometry; g.flipH = !g.flipH; commit(); requestRender(); });
  $('#flip-v').addEventListener('click', () => { const g = cur().settings.geometry; g.flipV = !g.flipV; commit(); requestRender(); });
  $('#geo-reset').addEventListener('click', () => { cur().settings.geometry = defaultGeometry(); if (S.view.crop) cropDraft = clone(cur().settings.geometry.crop); commit(); requestRender(); });
  $('#up-save').addEventListener('click', saveUserPreset);
  $('#json-export').addEventListener('click', exportJson);
  $('#json-import-btn').addEventListener('click', () => $('#json-import').click());
  $('#json-import').addEventListener('change', (e) => { importJson(e.target.files[0]); e.target.value = ''; });
  $('#cube-import-btn').addEventListener('click', () => $('#cube-import').click());
  $('#ref-own-btn').addEventListener('click', () => $('#ref-own').click());
  $('#ref-own').addEventListener('change', (e) => { useOwnReference(e.target.files[0]); e.target.value = ''; });
  $('#cube-import').addEventListener('change', (e) => { importCube(e.target.files[0]); e.target.value = ''; });
  document.addEventListener('keydown', (e) => {
    if (isTyping(e) || $('#confirm-dlg').open) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); travel(-1); }
    else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); travel(1); }
  });
  bindCompare();
  bindCrop();
  renderUserPresets();
  setSection('preset');
}
function rotate(d) {
  const ph = cur();
  if (!ph) return;
  const g = ph.settings.geometry;
  g.rot = (g.rot + d + 360) % 360;
  const [fw, fh] = frameSize(ph.fullW, ph.fullH, g.rot);
  g.crop = g.aspect === 'free' ? { x: 0, y: 0, w: 1, h: 1 } : centeredCrop(fw, fh, aspectRatio(g.aspect, fw, fh));
  if (S.view.crop) cropDraft = clone(g.crop);
  commit(); requestRender();
  renderStrip();
}
const GROUPS = { basic: BASIC.map((a) => a[0]), color: [...COLOR.map((a) => a[0]), 'hsl', 'grading'], effects: EFFECTS.map((a) => a[0]) };
function resetKey(key) {
  const ph = cur();
  if (!ph) return;
  const d = defaultSettings();
  const presetDefault = key === 'intensity' && ph.settings.preset ? (presetById(ph.settings.preset)?.intensity ?? 80) : getPath(d, key);
  setPath(ph.settings, key, presetDefault);
  commit(); requestRender();
}
function resetGroup(g) {
  const ph = cur();
  if (!ph) return;
  const d = defaultSettings();
  for (const k of GROUPS[g]) ph.settings[k] = clone(d[k]);
  commit(); requestRender();
}

/* ============================================================ ganti bahasa */
/* Kontrol digambar ulang dari state: foto, pengaturan tiap foto, riwayat, dan pratinjau tidak berubah.
   Nilai kualitas dan watermark dibawa lewat buildControls (ex-q) dan elemen statis (wm-text). */
onLangChange(() => {
  renderBanner();
  if (gateFn) { gate(gateFn()); return; }
  if (!started) return;
  toolTitles();
  buildControls();
  renderCats();
  renderStrip();
  renderLibrary();
  renderUserPresets();
  renderOpenErrors(openErrNames);
  setCropHint();
  if (exMsgFn) setExMsg(exMsgFn);
  if (!$('#stage-busy').hidden) $('#busy-text').textContent = t(busySrc);
  syncAll();
  requestRender();
});

// untuk pengujian otomatis
window.__studio = { S, toParams, travel };
