// Panel admin: kelola akun staf, lalu ubah harga, tanggal, teks, foto, preset, dan template laporan.
import { api, MODE, friendlyError } from './backend.js?v=20261206a';
import { $, $$, esc, num, debounce, toast, todayISO, loadBitmap, canvasToBlob, compressImage, statsFromImageData } from './common.js?v=20261206a';
import { DEFAULT_REPORT_TEMPLATE, DEFAULT_PRESETS, DEFAULT_WATERMARK } from './site-defaults.js?v=20261206a';
import { lockLang } from './i18n.js?v=20261206a';

// Panel admin belum diterjemahkan: selalu bahasa Indonesia, apa pun pilihan bahasa di halaman staf.
lockLang('id');

const S = { user: null, profile: null, cfg: {}, defaults: null, dirty: false, tab: 'accounts', profiles: null, profilesErr: '', textQ: '', textLimit: 40 };
const TABS = [
  ['accounts', 'Akun Staf'], ['prices', 'Paket & Harga'], ['dates', 'Tanggal Winter Trip'], ['texts', 'Teks Website'],
  ['images', 'Foto Website'], ['presets', 'Preset Foto'], ['template', 'Template Laporan']
];
const PUBLISH_TABS = new Set(['prices', 'dates', 'texts', 'images', 'presets', 'template']);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'p' + Math.random().toString(36).slice(2) + Date.now());

/* ---------------------------------------------------------------- util */
function show(view) {
  for (const id of ['view-loading', 'view-login', 'view-denied', 'view-app']) $('#' + id).hidden = id !== 'view-' + view;
  $('#userbox').hidden = view !== 'app';
}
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
function setDirty(v = true) {
  S.dirty = v;
  $('#dirty-flag').textContent = v ? 'Ada perubahan yang belum diterbitkan' : '';
}
const fmtHarga = (uang, h) => (uang === 'IDR' ? 'Rp ' : '¥') + Number(h).toLocaleString('id-ID');
const baseName = (u) => { try { return decodeURIComponent(u.split('/').pop().split('?')[0]); } catch { return u; } };

function loadDefaults() {
  return new Promise((res, rej) => {
    const f = document.createElement('iframe');
    f.hidden = true;
    f.title = 'Nilai asli website';
    f.src = 'index.html?omen-defaults=1';
    f.onerror = () => rej(new Error('index.html tidak bisa dimuat.'));
    f.onload = () => {
      let tries = 0;
      const t = setInterval(() => {
        const d = f.contentWindow && f.contentWindow.__OMEN_DEFAULTS;
        if (d) { clearInterval(t); res(d); }
        else if (++tries > 50) { clearInterval(t); rej(new Error('Nilai asli website tidak terbaca dari index.html.')); }
      }, 100);
    };
    document.body.appendChild(f);
  });
}

/* ---------------------------------------------------------------- boot */
if (MODE === 'demo') {
  $('#banner').innerHTML = '<div class="banner banner-warn" role="status"><strong>Mode demo lokal.</strong> Firebase belum diisi (firebase-config.js). Perubahan hanya terlihat di browser ini, di http://localhost.</div>';
  $('#demo-box').hidden = false;
} else if (MODE === 'none') {
  $('#banner').innerHTML = `<div class="banner banner-err" role="alert">${esc(api.reason)}</div>`;
}

api.onAuth(async (user) => {
  if (!user) { S.user = null; show('login'); return; }
  show('loading');
  try {
    const profile = await api.getProfile(user.uid);
    if (!profile || profile.active === false) throw new Error('Akun ini tidak aktif atau belum terdaftar. Hubungi admin.');
    S.user = user;
    S.profile = profile;
    if (profile.role !== 'admin') { show('denied'); return; }
    $('#user-name').textContent = profile.name || user.email;
    const [cfg, defaults] = await Promise.all([api.getSite().catch(() => ({})), loadDefaults()]);
    S.cfg = cfg || {};
    S.defaults = defaults;
    setDirty(false);
    buildTabs();
    show('app');
    switchTab(S.tab);
  } catch (e) {
    await api.signOut().catch(() => {});
    show('login');
    showLoginError(friendlyError(e));
  }
});

function showLoginError(msg) { const el = $('#login-err'); el.textContent = msg; el.hidden = !msg; }
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#login-email').value.trim(), pass = $('#login-pass').value;
  if (!email || !pass) { showLoginError('Isi email dan password.'); return; }
  const btn = $('#login-btn');
  btn.disabled = true; btn.textContent = 'Memproses...'; showLoginError('');
  try { await api.signIn(email, pass); } catch (err) { showLoginError(friendlyError(err)); }
  finally { btn.disabled = false; btn.textContent = 'Masuk'; }
});
$$('[data-demo]').forEach((b) => b.addEventListener('click', () => {
  $('#login-email').value = b.dataset.demo; $('#login-pass').value = 'demo1234'; $('#login-form').requestSubmit();
}));
$('#btn-logout').addEventListener('click', async () => {
  if (S.dirty && !(await confirmDlg('Keluar tanpa menerbitkan?', 'Perubahan website yang belum diterbitkan akan hilang.'))) return;
  S.dirty = false;
  await api.signOut();
});
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

$('#btn-publish').addEventListener('click', async () => {
  const btn = $('#btn-publish');
  const json = JSON.stringify(S.cfg);
  if (json.length > 900000) { toast('Konfigurasi terlalu besar untuk disimpan (batas 1 MB). Kurangi preset atau teks yang diubah.', 'err'); return; }
  btn.disabled = true; btn.textContent = 'Menerbitkan...';
  try {
    await api.saveSite(S.cfg);
    setDirty(false);
    toast('Perubahan diterbitkan. Muat ulang website untuk melihatnya.');
  } catch (e) { toast('Gagal menerbitkan: ' + friendlyError(e), 'err'); }
  finally { btn.disabled = false; btn.textContent = 'Terbitkan ke website'; }
});

function buildTabs() {
  const list = $('#tablist');
  list.innerHTML = TABS.map(([id, label]) => `<button class="tab" role="tab" id="tab-${id}" data-tab="${id}" aria-selected="false" aria-controls="panel" tabindex="-1" type="button">${esc(label)}</button>`).join('');
  list.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) switchTab(b.dataset.tab); };
  list.onkeydown = (e) => {
    const btns = $$('[role=tab]', list), i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % btns.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + btns.length) % btns.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = btns.length - 1;
    if (n >= 0) { e.preventDefault(); btns[n].focus(); switchTab(btns[n].dataset.tab); }
  };
}
function switchTab(id) {
  S.tab = id;
  for (const b of $$('[role=tab]')) { const on = b.dataset.tab === id; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
  $('#panel').setAttribute('aria-labelledby', 'tab-' + id);
  $('#btn-publish').hidden = !PUBLISH_TABS.has(id);
  ({ accounts: renderAccounts, prices: renderPrices, dates: renderDates, texts: renderTexts, images: renderImages, presets: renderPresets, template: renderTemplate })[id]();
}

/* ======================================================== AKUN STAF */
async function renderAccounts() {
  const p = $('#panel');
  p.innerHTML = '<div class="state" aria-live="polite"><span class="spinner" aria-hidden="true"></span>Memuat akun...</div>';
  try { S.profiles = await api.listProfiles(); S.profilesErr = ''; } catch (e) { S.profilesErr = friendlyError(e); }
  drawAccounts();
}
function drawAccounts() {
  const p = $('#panel');
  const list = S.profilesErr
    ? `<div class="state state-err" role="alert"><strong>Akun gagal dimuat.</strong>${esc(S.profilesErr)}<br><button class="btn btn-ghost btn-sm" type="button" id="acc-retry" style="margin-top:.6rem">Coba lagi</button></div>`
    : S.profiles.length
      ? `<div class="list">${S.profiles.sort((a, b) => (a.role === 'admin' ? -1 : 1) - (b.role === 'admin' ? -1 : 1) || (a.name || '').localeCompare(b.name || '')).map((u) => {
          const self = u.uid === S.user.uid;
          const admin = u.role === 'admin';
          return `<div class="item" data-uid="${esc(u.uid)}"><div class="item-main"><b>${esc(u.name || u.email)} <span class="chip">${admin ? 'Admin' : 'Tour guide'}</span>${u.active === false ? ' <span class="chip" style="background:var(--bad-bg);color:var(--bad)">Nonaktif</span>' : ''}</b><small>${esc(u.email)}</small></div>
            <div class="btn-row" style="align-items:center">
              <label class="check"><input type="checkbox" data-perm="report" ${u.perms?.report ? 'checked' : ''} ${admin ? 'disabled' : ''}> Laporan</label>
              <label class="check"><input type="checkbox" data-perm="photo" ${u.perms?.photo ? 'checked' : ''} ${admin ? 'disabled' : ''}> Edit foto</label>
              <label class="check"><input type="checkbox" data-perm="schedule" ${admin || u.perms?.schedule ? 'checked' : ''} ${admin ? 'disabled' : ''}> Jadwal</label>
              ${admin ? '' : `<button class="btn btn-ghost btn-sm" type="button" data-toggle-active="${u.active === false ? '1' : '0'}">${u.active === false ? 'Aktifkan' : 'Nonaktifkan'}</button>`}
              ${MODE === 'firebase' ? `<button class="btn btn-ghost btn-sm" type="button" data-reset="${esc(u.email)}">Kirim reset password</button>` : ''}
              ${self ? '<span class="hint">(kamu)</span>' : ''}
            </div></div>`;
        }).join('')}</div>`
      : '<div class="state"><strong>Belum ada akun.</strong>Buat akun tour guide pertama di bawah.</div>';
  p.innerHTML = `
    <div class="card-head"><div><h2>Akun staf</h2>
      <p class="hint">Akses tiap tour guide diatur terpisah. Contoh: Guide A hanya Laporan, Guide B Laporan, Edit foto, dan Jadwal. Perubahan akses langsung berlaku.</p>
      <p class="hint">Jadwal: staf bisa menambah jadwal tamu untuk dirinya sendiri dan melihat jadwal yang ditugaskan kepadanya. Admin melihat semua jadwal dan menetapkan staf yang bertugas.</p></div></div>
    ${list}
    <div class="card" style="margin-top:1rem">
      <h3>Buat akun tour guide</h3>
      <form id="new-guide" class="grid g2" style="margin-top:.8rem" novalidate>
        <div class="field"><label for="ng-name">Nama</label><input id="ng-name" type="text" autocomplete="off" required></div>
        <div class="field"><label for="ng-email">Email</label><input id="ng-email" type="email" autocomplete="off" required></div>
        <div class="field"><label for="ng-pass">Password awal (minimal 8 karakter)</label>
          <div style="display:flex;gap:.4rem"><input id="ng-pass" type="text" autocomplete="off" required><button class="btn btn-ghost btn-sm" type="button" id="ng-gen">Buat acak</button></div>
          <p class="hint">Bagikan ke tour guide lewat jalur pribadi. Password ini tidak ditampilkan lagi setelah akun dibuat.</p></div>
        <div class="field"><label>Akses</label>
          <label class="check"><input type="checkbox" id="ng-report" checked> Laporan keuangan</label>
          <label class="check"><input type="checkbox" id="ng-photo"> Edit foto</label>
          <label class="check"><input type="checkbox" id="ng-schedule"> Jadwal tamu</label></div>
        <p class="msg-err" id="ng-err" role="alert" hidden style="grid-column:1/-1"></p>
        <div style="grid-column:1/-1"><button class="btn" type="submit" id="ng-btn">Buat akun</button></div>
      </form>
    </div>`;
  $('#acc-retry')?.addEventListener('click', renderAccounts);
}
$('#panel').addEventListener('change', async (e) => {
  const t = e.target;
  if (S.tab !== 'accounts' || !t.dataset.perm) return;
  const uidv = t.closest('[data-uid]').dataset.uid;
  const u = S.profiles.find((x) => x.uid === uidv);
  // izin lain yang sudah tersimpan (termasuk yang belum ada di layar ini) tetap dipertahankan
  const perms = { ...(u.perms || {}), report: !!u.perms?.report, photo: !!u.perms?.photo, schedule: !!u.perms?.schedule, [t.dataset.perm]: t.checked };
  try { await api.updateProfile(uidv, { perms }); u.perms = perms; toast('Akses diperbarui.'); }
  catch (err) { t.checked = !t.checked; toast('Gagal memperbarui akses: ' + friendlyError(err), 'err'); }
});

/* ======================================================= PAKET & HARGA */
function effPaket() {
  return S.defaults.paket.map((d) => ({ ...d, ...((S.cfg.paket || []).find((o) => o.id === d.id) || {}) }));
}
function renderPrices() {
  const rows = effPaket();
  $('#panel').innerHTML = `
    <div class="card-head"><div><h2>Paket dan harga</h2>
      <p class="hint">Harga baru dipakai di formulir booking dan menggantikan tulisan harga lama di seluruh halaman. Teks lain yang menyebut harga atau persen DP (misalnya kalimat deskripsi) diubah lewat tab Teks Website.</p></div></div>
    <div class="list">${rows.map((p) => `<div class="card" data-pid="${p.id}">
      <h3>${esc(p.nama)} <span class="chip">${esc(p.uang)}</span></h3>
      <div class="grid g3" style="margin-top:.7rem">
        <div class="field"><label for="p-${p.id}-h">Harga (${p.uang === 'IDR' ? 'Rupiah' : 'Yen'})</label><input id="p-${p.id}-h" type="number" min="1" step="1" inputmode="numeric" data-pk="harga" value="${p.harga}"></div>
        <div class="field"><label for="p-${p.id}-d">Deposit (DP) %</label><input id="p-${p.id}-d" type="number" min="0" max="100" step="1" inputmode="numeric" data-pk="dp" value="${p.dp}"></div>
        <div class="field"><label>Tampil di website</label><p class="item" style="padding:.55rem .75rem;margin:0" data-preview>${esc(fmtHarga(p.uang, p.harga))}</p></div>
      </div></div>`).join('')}</div>`;
}
$('#panel').addEventListener('input', (e) => {
  const t = e.target;
  if (S.tab === 'prices' && t.dataset.pk) {
    const pid = Number(t.closest('[data-pid]').dataset.pid);
    const def = S.defaults.paket.find((x) => x.id === pid);
    if (!S.cfg.paket) S.cfg.paket = [];
    let ov = S.cfg.paket.find((o) => o.id === pid);
    if (!ov) { ov = { id: pid }; S.cfg.paket.push(ov); }
    const v = Number(t.value);
    if (t.dataset.pk === 'harga') {
      if (!Number.isFinite(v) || v <= 0) { t.setAttribute('aria-invalid', 'true'); return; }
      ov.harga = Math.round(v);
      ov.teks = fmtHarga(def.uang, ov.harga);
      t.closest('[data-pid]').querySelector('[data-preview]').textContent = ov.teks;
    } else {
      if (!Number.isFinite(v) || v < 0 || v > 100) { t.setAttribute('aria-invalid', 'true'); return; }
      ov.dp = Math.round(v);
    }
    t.removeAttribute('aria-invalid');
    setDirty();
  }
});

/* ============================================================== TANGGAL */
const effDates = () => (S.cfg.winterDates ? S.cfg.winterDates.slice() : S.defaults.winterDates.slice());
function renderDates() {
  const dates = effDates().sort();
  const today = todayISO();
  $('#panel').innerHTML = `
    <div class="card-head"><div><h2>Tanggal keberangkatan Winter Trip</h2>
      <p class="hint">Hanya tanggal di daftar ini yang bisa dipilih tamu di kalender booking. Tanggal yang sudah lewat otomatis tidak tampil ke tamu.</p></div></div>
    <div class="card">
      <form id="date-form" class="btn-row" style="align-items:end" novalidate>
        <div class="field" style="margin:0"><label for="d-new">Tambah tanggal</label><input id="d-new" type="date" required></div>
        <button class="btn" type="submit">Tambah</button>
        <button class="btn btn-ghost" type="button" id="d-clean">Hapus tanggal yang sudah lewat</button>
      </form>
      <p class="hint" style="margin-top:.6rem">${dates.length} tanggal terdaftar, ${dates.filter((d) => d >= today).length} masih bisa dipesan.</p>
    </div>
    ${dates.length ? `<div class="card" style="margin-top:1rem"><div class="btn-row">${dates.map((d) => `<span class="item" style="padding:.3rem .3rem .3rem .7rem;${d < today ? 'opacity:.55' : ''}"><span>${esc(new Date(d + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</span><button class="btn btn-ghost btn-sm" type="button" data-rm-date="${d}" aria-label="Hapus tanggal ${d}">Hapus</button></span>`).join('')}</div></div>`
      : '<div class="state" style="margin-top:1rem"><strong>Belum ada tanggal.</strong>Kalender booking Winter Trip akan menampilkan "jadwal belum dibuka".</div>'}`;
}
$('#panel').addEventListener('submit', async (e) => {
  if (e.target.id === 'date-form') {
    e.preventDefault();
    const v = $('#d-new').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { toast('Pilih tanggal yang valid.', 'err'); return; }
    const ds = effDates();
    if (ds.includes(v)) { toast('Tanggal itu sudah ada.', 'err'); return; }
    ds.push(v);
    S.cfg.winterDates = ds.sort();
    setDirty(); renderDates(); $('#d-new').focus();
  } else if (e.target.id === 'new-guide') {
    e.preventDefault();
    const name = $('#ng-name').value.trim(), email = $('#ng-email').value.trim(), pass = $('#ng-pass').value;
    const err = $('#ng-err');
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    err.hidden = true;
    if (!name) return fail('Isi nama.');
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail('Format email tidak valid.');
    if (pass.length < 8) return fail('Password minimal 8 karakter.');
    const btn = $('#ng-btn');
    btn.disabled = true; btn.textContent = 'Membuat...';
    try {
      await api.createGuide({ name, email, password: pass, perms: { report: $('#ng-report').checked, photo: $('#ng-photo').checked, schedule: $('#ng-schedule').checked } });
      toast('Akun dibuat. Bagikan email dan password awal ke tour guide.');
      renderAccounts();
    } catch (e2) { fail(friendlyError(e2)); btn.disabled = false; btn.textContent = 'Buat akun'; }
  } else if (e.target.id === 'preset-form') {
    e.preventDefault();
    addPreset();
  }
});

/* ================================================================ TEKS */
const effText = (t) => S.cfg.texts?.[t.key] || { id: t.id, en: t.en };
function renderTexts() {
  $('#panel').innerHTML = `
    <div class="card-head"><div><h2>Teks website (Indonesia dan Inggris)</h2>
      <p class="hint">Edit kalimat yang tampil di website. Tag HTML sederhana seperti &lt;em&gt; dan &lt;br&gt; tetap berfungsi, jangan dihapus kalau tidak perlu. Dikunci pada teks Indonesia aslinya, jadi tombol Kembalikan selalu bisa memulihkan.</p></div>
      <div style="min-width:240px"><label for="t-q">Cari teks</label><input id="t-q" type="search" value="${esc(S.textQ)}" placeholder="Ketik kata kunci"></div></div>
    <p class="hint" id="t-count" aria-live="polite"></p><div id="t-list" class="list"></div><div id="t-more" style="margin-top:.8rem"></div>`;
  drawTexts();
}
function drawTexts() {
  const q = S.textQ.trim().toLowerCase();
  const all = S.defaults.texts.filter((t) => !q || (t.key + ' ' + effText(t).id + ' ' + effText(t).en).toLowerCase().includes(q));
  const shown = all.slice(0, S.textLimit);
  const changed = Object.keys(S.cfg.texts || {}).length;
  $('#t-count').textContent = `${all.length} teks${q ? ' cocok' : ''}, ${changed} sudah diubah.`;
  $('#t-list').innerHTML = shown.length ? shown.map((t) => {
    const e = effText(t), ov = !!S.cfg.texts?.[t.key];
    const ix = S.defaults.texts.indexOf(t);
    return `<div class="card" data-ti="${ix}"><div class="grid g2">
      <div class="field" style="margin:0"><label for="ti-${ix}-id">Indonesia</label><textarea id="ti-${ix}-id" data-tl="id">${esc(e.id)}</textarea></div>
      <div class="field" style="margin:0"><label for="ti-${ix}-en">English</label><textarea id="ti-${ix}-en" data-tl="en">${esc(e.en)}</textarea></div></div>
      ${ov ? `<button class="btn btn-ghost btn-sm" type="button" data-restore-text="${ix}" style="margin-top:.5rem">Kembalikan ke asli</button>` : ''}</div>`;
  }).join('') : '<div class="state"><strong>Tidak ada teks yang cocok.</strong>Coba kata kunci lain.</div>';
  $('#t-more').innerHTML = all.length > shown.length ? `<button class="btn btn-ghost" type="button" id="t-more-btn">Tampilkan lebih banyak (${all.length - shown.length} lagi)</button>` : '';
}
const redrawTexts = debounce(() => drawTexts(), 200);
$('#panel').addEventListener('input', (e) => {
  const t = e.target;
  if (S.tab === 'texts' && t.id === 't-q') { S.textQ = t.value; S.textLimit = 40; redrawTexts(); return; }
  if (S.tab === 'texts' && t.dataset.tl) {
    const card = t.closest('[data-ti]');
    const d = S.defaults.texts[Number(card.dataset.ti)];
    const cur = { ...effText(d), [t.dataset.tl]: t.value };
    S.cfg.texts ||= {};
    if (cur.id === d.id && cur.en === d.en) delete S.cfg.texts[d.key]; else S.cfg.texts[d.key] = cur;
    setDirty();
  }
});

/* ============================================================== FOTO */
const effImg = (u) => S.cfg.images?.[u] || u;
function renderImages() {
  $('#panel').innerHTML = `
    <div class="card-head"><div><h2>Foto website</h2>
      <p class="hint">Ganti foto yang tampil di website tanpa mengubah kode. Foto baru dikecilkan otomatis. Gunakan foto dengan rasio yang mirip aslinya supaya potongan tampilan tetap rapi.</p></div></div>
    <input type="file" id="img-file" accept="image/*" hidden>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(170px,1fr))">${S.defaults.images.map((u, i) => {
      const ov = !!S.cfg.images?.[u];
      return `<div class="card" style="padding:.6rem"><img src="${esc(effImg(u))}" alt="" loading="lazy" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:6px;background:var(--ice-200)">
        <p class="hint" style="overflow-wrap:anywhere;margin:.4rem 0">${esc(baseName(u))}${ov ? ' (diganti)' : ''}</p>
        <div class="btn-row"><button class="btn btn-ghost btn-sm" type="button" data-swap="${i}" aria-label="Ganti foto ${esc(baseName(u))}">Ganti</button>
        ${ov ? `<button class="btn btn-ghost btn-sm" type="button" data-restore-img="${i}" aria-label="Kembalikan foto ${esc(baseName(u))}">Asli</button>` : ''}</div></div>`;
    }).join('')}</div>`;
}
let swapIdx = -1;
$('#panel').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'acc-retry') return;
  if (S.tab === 'images') {
    if (b.dataset.swap !== undefined) { swapIdx = Number(b.dataset.swap); $('#img-file').click(); }
    else if (b.dataset.restoreImg !== undefined) { delete S.cfg.images[S.defaults.images[Number(b.dataset.restoreImg)]]; setDirty(); renderImages(); }
  } else if (S.tab === 'dates') {
    if (b.dataset.rmDate) { S.cfg.winterDates = effDates().filter((d) => d !== b.dataset.rmDate); setDirty(); renderDates(); }
    else if (b.id === 'd-clean') { S.cfg.winterDates = effDates().filter((d) => d >= todayISO()); setDirty(); renderDates(); toast('Tanggal yang sudah lewat dihapus dari daftar.'); }
  } else if (S.tab === 'texts') {
    if (b.id === 't-more-btn') { S.textLimit += 40; drawTexts(); }
    else if (b.dataset.restoreText !== undefined) { delete S.cfg.texts[S.defaults.texts[Number(b.dataset.restoreText)].key]; setDirty(); drawTexts(); }
  } else if (S.tab === 'accounts') {
    const row = b.closest('[data-uid]');
    if (b.id === 'ng-gen') {
      const cs = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const r = crypto.getRandomValues(new Uint32Array(12));
      $('#ng-pass').value = Array.from(r, (n) => cs[n % cs.length]).join('');
    } else if (row && b.dataset.toggleActive !== undefined) {
      const u = S.profiles.find((x) => x.uid === row.dataset.uid);
      const next = b.dataset.toggleActive === '1';
      if (!next && !(await confirmDlg('Nonaktifkan akun?', `${u.name || u.email} tidak akan bisa masuk atau mengakses laporan sampai diaktifkan lagi.`))) return;
      try { await api.updateProfile(u.uid, { active: next }); u.active = next; drawAccounts(); toast(next ? 'Akun diaktifkan.' : 'Akun dinonaktifkan.'); }
      catch (err) { toast('Gagal: ' + friendlyError(err), 'err'); }
    } else if (b.dataset.reset) {
      try { await api.resetPassword(b.dataset.reset); toast('Tautan reset password dikirim ke ' + b.dataset.reset); }
      catch (err) { toast('Gagal: ' + friendlyError(err), 'err'); }
    }
  } else if (S.tab === 'presets') {
    if (b.dataset.rmPreset !== undefined) {
      const ps = effPresets();
      const p = ps[Number(b.dataset.rmPreset)];
      if (!(await confirmDlg('Hapus preset?', `Preset "${p.name}" tidak akan tampil lagi untuk tour guide.`))) return;
      ps.splice(Number(b.dataset.rmPreset), 1);
      S.cfg.presets = ps; setDirty(); renderPresets();
    } else if (b.id === 'pr-default') {
      if (!(await confirmDlg('Kembalikan preset bawaan?', 'Daftar preset kembali ke 6 preset bawaan. Preset yang kamu tambah akan hilang.'))) return;
      delete S.cfg.presets; setDirty(); renderPresets();
    }
  }
});
$('#panel').addEventListener('change', async (e) => {
  if (e.target.id !== 'img-file' || swapIdx < 0) return;
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !file.type.startsWith('image/')) { toast('Pilih file gambar.', 'err'); return; }
  const old = S.defaults.images[swapIdx];
  try {
    toast('Mengunggah foto...');
    const blob = await compressImage(file, MODE === 'demo' ? 1000 : 2000, 0.85);
    const up = await api.uploadImage(`site/img-${Date.now()}.jpg`, blob);
    S.cfg.images ||= {};
    S.cfg.images[old] = up.url;
    setDirty(); renderImages();
    toast('Foto diganti. Tekan Terbitkan untuk menayangkan.');
  } catch (err) { toast('Foto gagal diunggah: ' + friendlyError(err), 'err'); }
});

/* ============================================================ PRESET */
const effPresets = () => (Array.isArray(S.cfg.presets) ? S.cfg.presets : DEFAULT_PRESETS).map((p) => ({ ...p }));
function renderPresets() {
  const ps = effPresets();
  $('#panel').innerHTML = `
    <div class="card-head"><div><h2>Preset foto untuk tour guide</h2>
      <p class="hint">Setiap preset adalah sebuah foto contoh. Warna foto contoh dibaca otomatis (kecerahan, kontras, saturasi, kehangatan). Tour guide yang punya akses Edit foto bisa menerapkannya ke foto tamu.</p></div>
      <button class="btn btn-ghost btn-sm" type="button" id="pr-default">Kembalikan preset bawaan</button></div>
    ${ps.length ? `<div class="list">${ps.map((p, i) => `<div class="item" data-pi="${i}">
      ${p.thumb || p.url ? `<img class="thumb" src="${esc(p.thumb || p.url)}" alt="">` : ''}
      <div class="item-main" style="display:grid;gap:.4rem"><label class="sr-only" for="pn-${i}">Nama preset</label><input id="pn-${i}" type="text" data-pf="name" value="${esc(p.name)}">
      <label class="sr-only" for="pd-${i}">Deskripsi preset</label><input id="pd-${i}" type="text" data-pf="desc" value="${esc(p.desc || '')}"></div>
      <button class="btn btn-danger btn-sm" type="button" data-rm-preset="${i}" aria-label="Hapus preset ${esc(p.name)}">Hapus</button></div>`).join('')}</div>`
      : '<div class="state"><strong>Belum ada preset.</strong>Tambahkan foto contoh di bawah.</div>'}
    <div class="card" style="margin-top:1rem"><h3>Tambah preset dari foto</h3>
      <form id="preset-form" class="grid g2" style="margin-top:.8rem" novalidate>
        <div class="field"><label for="pf-name">Nama preset</label><input id="pf-name" type="text" required></div>
        <div class="field"><label for="pf-desc">Deskripsi singkat</label><input id="pf-desc" type="text"></div>
        <div class="field"><label for="pf-file">Foto contoh (hasil edit yang disukai)</label><input id="pf-file" type="file" accept="image/*" required></div>
        <div class="field" style="align-self:end"><button class="btn" type="submit" id="pf-btn">Tambah preset</button></div>
      </form></div>`;
}
$('#panel').addEventListener('input', (e) => {
  const t = e.target;
  if (S.tab === 'presets' && t.dataset.pf) {
    const i = Number(t.closest('[data-pi]').dataset.pi);
    const ps = effPresets();
    ps[i][t.dataset.pf] = t.value;
    S.cfg.presets = ps;
    setDirty();
  }
});
async function addPreset() {
  const name = $('#pf-name').value.trim(), file = $('#pf-file').files[0];
  if (!name) { toast('Isi nama preset.', 'err'); $('#pf-name').focus(); return; }
  if (!file || !file.type.startsWith('image/')) { toast('Pilih foto contoh.', 'err'); $('#pf-file').focus(); return; }
  const btn = $('#pf-btn');
  btn.disabled = true; btn.textContent = 'Membaca foto...';
  try {
    const c = await loadBitmap(file, 256);
    const stats = statsFromImageData(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
    const small = await loadBitmap(file, 140);
    const ps = effPresets();
    ps.push({ id: 'p-' + uid(), name, desc: $('#pf-desc').value.trim(), stats, thumb: small.toDataURL('image/jpeg', 0.7) });
    S.cfg.presets = ps;
    setDirty(); renderPresets();
    toast('Preset ditambahkan. Tekan Terbitkan agar tersedia untuk tour guide.');
  } catch { toast('Foto contoh tidak bisa dibaca.', 'err'); btn.disabled = false; btn.textContent = 'Tambah preset'; }
}

/* ======================================================= TEMPLATE LAPORAN */
const effTpl = () => ({ ...DEFAULT_REPORT_TEMPLATE, ...(S.cfg.report || {}) });
function renderTemplate() {
  const t = effTpl();
  $('#panel').innerHTML = `
    <div class="card-head"><div><h2>Template laporan keuangan</h2>
      <p class="hint">Nilai awal yang muncul di laporan baru tour guide. Laporan yang sudah tersimpan tidak berubah.</p></div></div>
    <div class="card"><div class="grid g2">
      <div class="field"><label for="tp-group">Nama rute / grup bawaan</label><input id="tp-group" type="text" data-tp="groupName" value="${esc(t.groupName)}"></div>
      <div class="field"><label for="tp-wm">Teks watermark foto</label><input id="tp-wm" type="text" maxlength="60" data-tp="watermark" value="${esc(S.cfg.watermark ?? DEFAULT_WATERMARK)}"></div>
      <div class="field"><label for="tp-sm">Uang modal staff bawaan (¥)</label><input id="tp-sm" type="number" min="0" step="1" data-tp="staffModal" value="${t.staffModal}"></div>
      <div class="field"><label for="tp-dm">Uang modal driver bawaan (¥)</label><input id="tp-dm" type="number" min="0" step="1" data-tp="driverModal" value="${t.driverModal}"></div>
      <div class="field"><label for="tp-si">Kategori pengeluaran staff (satu per baris)</label><textarea id="tp-si" data-tp="staffItems" style="min-height:11rem">${esc(t.staffItems.join('\n'))}</textarea></div>
      <div class="field"><label for="tp-bi">Kategori pengeluaran bus (satu per baris)</label><textarea id="tp-bi" data-tp="busItems" style="min-height:11rem">${esc(t.busItems.join('\n'))}</textarea></div>
    </div></div>`;
}
$('#panel').addEventListener('input', (e) => {
  const t = e.target;
  if (S.tab !== 'template' || !t.dataset.tp) return;
  const k = t.dataset.tp;
  if (k === 'watermark') S.cfg.watermark = t.value;
  else {
    S.cfg.report ||= {};
    if (k === 'staffItems' || k === 'busItems') S.cfg.report[k] = t.value.split('\n').map((s) => s.trim()).filter(Boolean);
    else if (k === 'staffModal' || k === 'driverModal') S.cfg.report[k] = num(t.value);
    else S.cfg.report[k] = t.value;
  }
  setDirty();
});
