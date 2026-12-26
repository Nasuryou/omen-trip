// Ruang kerja tour leader: login, laporan keuangan, riwayat laporan, jadwal tamu, edit foto.
// Semua teks bawaan lewat t() (Indonesia / 日本語). Isi yang diketik pengguna tidak pernah diterjemahkan.
import { api, MODE, friendlyError, scheduleProblems, reportProblems, paxProblem } from './backend.js?v=20261206a';
import {
  $, $$, esc, num, formatYen, todayISO, formatDate, tokyoToday, debounce, toast, dismissToast, download, csvCell,
  compressImage
} from './common.js?v=20261206a';
import { DEFAULT_REPORT_TEMPLATE } from './site-defaults.js?v=20261206a';
import { t, tFor, lang, onLangChange, applyI18n, mountLangSwitch, jaFontReady, LOCALE } from './i18n.js?v=20261206a';

const PANELS = ['report', 'history', 'schedule', 'photo'];
const S = {
  user: null, profile: null, site: {}, tab: 'report', tabs: [],
  report: null, dirty: false, reports: null, historyError: '', historyQ: '',
  sch: null, loginErr: null, bannerKind: null, step: 1, sub: 'staff'
};
const IS_DEMO = MODE === 'demo';
const isAdmin = () => S.profile?.role === 'admin';
const can = (k) => isAdmin() || S.profile?.perms?.[k] === true;
const fdate = (iso, weekday = true, l = lang()) => formatDate(iso, l, { weekday });

/* ------------------------------------------------------------------ util UI */
function show(view) {
  for (const id of ['view-loading', 'view-login', 'view-app']) $('#' + id).hidden = id !== 'view-' + view;
  $('#userbox').hidden = view !== 'app';
}
function renderBanner() {
  const html = S.bannerKind === 'demo'
    ? `<strong>${esc(t('Mode demo.'))}</strong> ${esc(t('Data hanya tersimpan di browser ini.'))}`
    : S.bannerKind === 'none' ? esc(friendlyError({ message: api.reason })) : '';
  $('#banner').innerHTML = html ? `<div class="banner banner-${S.bannerKind === 'none' ? 'err' : 'warn'}" role="status">${html}</div>` : '';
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
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'k' + Math.random().toString(36).slice(2) + Date.now());

/* Gambar ulang bagian halaman tanpa kehilangan isian yang belum disimpan (teks, pilihan, file yang sudah dipilih)
   dan tanpa memindahkan fokus. Dipakai saat bahasa diganti. */
function keepInputs(root, fn) {
  const saved = $$('input,select,textarea', root).filter((el) => el.id).map((el) => [el.id, el.type === 'file' ? el.files : el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value]);
  const active = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : null;
  fn();
  for (const [id, v] of saved) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (el.type === 'file') { if (v && v.length) { try { el.files = v; } catch { /* browser lama */ } } }
    else if (el.type === 'checkbox' || el.type === 'radio') el.checked = v;
    else el.value = v;
  }
  if (active) document.getElementById(active)?.focus({ preventScroll: true });
}

/* -------------------------------------------------------------------- boot */
mountLangSwitch($('#lang-box'));
applyI18n();
if (MODE === 'demo') { S.bannerKind = 'demo'; $('#demo-box').hidden = false; }
else if (MODE === 'none') S.bannerKind = 'none';
renderBanner();

/* Label kategori struk untuk tampilan. Nilai yang disimpan tetap 'Staff' / 'Bus'. */
const CAT_LABEL = { Staff: 'Pengeluaran staf', Bus: 'Biaya bus' };
const catLabel = (c, l = lang()) => (CAT_LABEL[c] ? t(CAT_LABEL[c], null, l) : c || '-');

api.onAuth(async (user) => {
  if (!user) {
    resetSession();
    show('login');
    return;
  }
  // akun lain masuk di tab yang sama: jangan bawa laporan atau riwayat akun sebelumnya
  if (S.user && S.user.uid !== user.uid) resetSession();
  show('loading');
  try {
    const profile = await api.getProfile(user.uid);
    if (!profile) throw new Error('Akun ini belum didaftarkan sebagai staf. Hubungi admin.');
    if (profile.active === false) throw new Error('Akun ini dinonaktifkan. Hubungi admin.');
    S.user = user;
    S.profile = profile;
    S.site = await api.getSite().catch(() => ({}));
    await startApp();
  } catch (e) {
    await api.signOut().catch(() => {});
    show('login');
    showLoginError(() => friendlyError(e));
  }
});

/* Kosongkan semua data akun sebelumnya dari layar dan memori (HP bisa dipakai bergantian). */
function resetSession() {
  S.user = S.profile = null;
  S.report = null; S.dirty = false; S.reports = null; S.historyError = ''; S.historyQ = ''; S.sch = null; S.tabs = [];
  for (const p of PANELS) { const el = $('#panel-' + p); el.innerHTML = ''; el.hidden = true; }
  $('#tablist').innerHTML = '';
  $('#user-name').textContent = '';
  if ($('#sch-dlg').open) $('#sch-dlg').close();
}

/* Pesan galat login disimpan sebagai fungsi supaya ikut berganti bahasa. */
function showLoginError(fn) {
  S.loginErr = fn || null;
  const el = $('#login-err');
  el.textContent = fn ? fn() : '';
  el.hidden = !fn;
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#login-email').value.trim();
  const pass = $('#login-pass').value;
  if (!email || !pass) { showLoginError(() => t('Isi email dan password.')); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showLoginError(() => t('Format email tidak valid. Contoh: nama@omentrip.com')); $('#login-email').focus(); return; }
  const btn = $('#login-btn');
  btn.disabled = true;
  btn.textContent = t('Memproses...');
  showLoginError(null);
  try {
    await api.signIn(email, pass);
  } catch (err) {
    showLoginError(() => friendlyError(err));
  } finally {
    btn.disabled = false;
    btn.textContent = t('Masuk');
  }
});
$('#forgot-btn').addEventListener('click', async () => {
  const email = $('#login-email').value.trim();
  if (!email) { showLoginError(() => t('Isi email dulu, lalu klik Lupa password.')); return; }
  try {
    await api.resetPassword(email);
    showLoginError(null);
    toast(t('Jika email terdaftar, tautan reset password sudah dikirim.'));
  } catch (err) { showLoginError(() => friendlyError(err)); }
});
$$('[data-demo]').forEach((b) => b.addEventListener('click', () => {
  $('#login-email').value = b.dataset.demo;
  $('#login-pass').value = 'demo1234';
  $('#login-form').requestSubmit();
}));
$('#btn-logout').addEventListener('click', async () => {
  if (S.dirty && !(await confirmDlg(t('Keluar?'), t('Ada perubahan laporan yang belum disimpan ke server. Draf tersimpan di perangkat ini, tapi lebih aman disimpan dulu.')))) return;
  await api.signOut();
});
window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

/* ----------------------------------------------------------------- app + tab */
const TAB_LABEL = {
  report: () => t('Laporan Keuangan'),
  history: () => (isAdmin() ? t('Semua Laporan') : t('Riwayat Laporan')),
  schedule: () => t('Jadwal Tamu'),
  photo: () => t('Edit Foto')
};
function renderUserBox() {
  $('#user-name').textContent = S.profile.name || S.user.email;
  $('#user-role').textContent = isAdmin() ? t('Admin') : t('Tour guide');
  $('#admin-link').hidden = !isAdmin();
  $('#btn-logout').setAttribute('aria-label', t('Keluar ({name})', { name: S.profile.name || S.user.email }));
}
function renderTabs() {
  const list = $('#tablist');
  list.innerHTML = S.tabs.map((id) => `<button class="tab" role="tab" id="tab-${id}" data-tab="${id}" aria-selected="${id === S.tab}" aria-controls="panel-${id}" tabindex="${id === S.tab ? 0 : -1}" type="button">${esc(TAB_LABEL[id]())}</button>`).join('');
}
function renderNoAccess() {
  $('#panel-report').innerHTML = `<div class="state"><strong>${esc(t('Belum ada fitur yang aktif untuk akun ini.'))}</strong>${esc(t('Minta admin mengaktifkan akses Laporan, Jadwal, atau Edit Foto.'))}</div>`;
}
async function startApp() {
  renderUserBox();
  S.tabs = [];
  if (can('report')) S.tabs.push('report', 'history');
  if (can('schedule')) S.tabs.push('schedule');
  if (can('photo')) S.tabs.push('photo');

  const list = $('#tablist');
  if (!S.tabs.length) {
    list.innerHTML = '';
    for (const p of PANELS) $('#panel-' + p).hidden = true;
    $('#panel-report').hidden = false;
    renderNoAccess();
    show('app');
    return;
  }
  renderTabs();
  list.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) switchTab(b.dataset.tab); };
  list.onkeydown = (e) => {
    const btns = $$('[role=tab]', list);
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % btns.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + btns.length) % btns.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = btns.length - 1;
    if (n >= 0) { e.preventDefault(); btns[n].focus(); switchTab(btns[n].dataset.tab); }
  };

  if (can('report')) {
    const wantId = new URLSearchParams(location.search).get('report');
    if (wantId) {
      try {
        const r = await api.getReport(wantId);
        if (r) loadReportIntoForm(r); else toast(t('Laporan tidak ditemukan.'), 'err');
      } catch (e) { toast(friendlyError(e), 'err'); }
    }
    if (!S.report) initReport();
  }
  show('app');
  switchTab(S.tabs[0]);
}

function switchTab(id) {
  S.tab = id;
  // hanya status yang diperbarui (bukan gambar ulang) supaya fokus keyboard tetap di tab
  for (const b of $$('#tablist [role=tab]')) {
    const on = b.dataset.tab === id;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const p of PANELS) $('#panel-' + p).hidden = p !== id;
  if (id === 'report') renderReport();
  if (id === 'history') loadHistory();
  if (id === 'schedule') openSchedule();
  if (id === 'photo') renderPhotoPanel();
}

/* =========================================================== LAPORAN KEUANGAN */
const tpl = () => ({ ...DEFAULT_REPORT_TEMPLATE, ...(S.site.report || {}) });
const draftKey = () => 'omen_draft_' + S.user.uid;

function newReport() {
  const tp = tpl();
  return {
    id: null, key: uid(), ownerUid: S.user.uid, ownerName: S.profile.name || S.user.email,
    date: todayISO(), guideName: S.profile.name || '', driverName: '', groupName: tp.groupName, pax: '', notes: '',
    staffModal: tp.staffModal, staffItems: tp.staffItems.map((label, i) => ({ id: 's' + i, label, amount: '', note: '' })),
    driverModal: tp.driverModal, busItems: tp.busItems.map((label, i) => ({ id: 'b' + i, label, amount: '', note: '', custom: false })),
    receipts: []
  };
}
function initReport() {
  let draft = null;
  try { draft = JSON.parse(localStorage.getItem(draftKey())); } catch { /* abaikan */ }
  if (draft && draft.report) {
    S.report = draft.report;
    S.dirty = true;
    toast(t('Draf laporan yang belum disimpan dipulihkan dari perangkat ini.'));
  } else {
    S.report = newReport();
    S.dirty = false;
  }
}
function loadReportIntoForm(r) {
  S.report = JSON.parse(JSON.stringify(r));
  S.report.key ||= uid();
  S.report.staffItems ||= []; S.report.busItems ||= []; S.report.receipts ||= [];
  S.dirty = false;
  S.step = 1; S.sub = 'staff';
}
const saveDraftLocal = debounce(() => {
  try { localStorage.setItem(draftKey(), JSON.stringify({ report: S.report })); } catch { /* penyimpanan penuh: abaikan */ }
}, 400);
const markDirty = () => { S.dirty = true; saveDraftLocal(); updateSaveHint(); };

/* Nama baris bawaan dari template (Air Mineral, Makan Siang, Parkir ...) diterjemahkan saat bahasa Jepang dipilih.
   Nama yang diubah atau ditambah admin/staf tetap apa adanya. Nilai yang disimpan selalu teks aslinya. */
const BUILTIN_ITEMS = new Set([...DEFAULT_REPORT_TEMPLATE.staffItems, ...DEFAULT_REPORT_TEMPLATE.busItems]);
const itemLabel = (label, l = lang()) => (BUILTIN_ITEMS.has(label) ? t(label, null, l) : label);

/* Nominal yen: kosong boleh (kolom opsional), selain itu harus bilangan bulat 0 atau lebih.
   Teks diperiksa dulu sebagai BigInt sebelum diubah ke Number, karena Number() diam-diam membulatkan
   angka di atas 9.007.199.254.740.991 (contoh: 9007199254740993 menjadi ...992).
   Nilai yang tidak valid tidak ikut dihitung, dan ringkasan memberi tahu jumlahnya. */
const MAX_AMOUNT = 999999999999n; // batas per kolom: ¥999.999.999.999
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const AMOUNT_MSGS = {
  format: 'Masukkan nominal yen bulat, 0 atau lebih.',
  big: 'Nominal terlalu besar. Maksimal ¥999.999.999.999 per kolom.'
};
const GUARD_TOAST = 'amount-guard';
function amountError(v) {
  const s = v == null ? '' : String(v).trim();
  if (s === '') return null;
  if (!/^\d+$/.test(s)) return 'format';
  if (BigInt(s) > MAX_AMOUNT) return 'big';
  return null;
}
const amountOk = (v) => amountError(v) === null;
const amt = (v) => (amountOk(v) ? num(String(v).trim()) : 0);
const fieldAmountErr = (el) => (el.validity.badInput ? 'format' : amountError(el.value));
const fieldAmountOk = (el) => fieldAmountErr(el) === null;
/* err: null/false = valid, true = format salah, atau kunci pesan ('format' | 'big'). */
function setAmountError(el, err) {
  const key = err === true ? 'format' : err || null;
  el.setAttribute('aria-invalid', String(!!key));
  const msg = document.getElementById(el.id + '-err');
  if (msg) { msg.hidden = !key; if (key) msg.textContent = t(AMOUNT_MSGS[key]); }
}
const invalidAmounts = () => $$('#panel-report input[data-amount]').filter((el) => !fieldAmountOk(el));
/* Total dihitung ulang dengan BigInt: kalau melewati batas aman Number, angka ringkasan tidak bisa dipercaya. */
function totalsOverflow(r) {
  const sum = (arr) => arr.reduce((a, i) => a + (amountOk(i.amount) && String(i.amount ?? '').trim() ? BigInt(String(i.amount).trim()) : 0n), 0n);
  const one = (v) => (amountOk(v) && String(v ?? '').trim() ? BigInt(String(v).trim()) : 0n);
  const staff = sum(r.staffItems), bus = sum(r.busItems), modal = one(r.staffModal) + one(r.driverModal);
  return [staff, bus, staff + bus, modal].some((x) => x > MAX_SAFE);
}
const amountErrHTML = (id) => `<p class="field-err" id="${id}-err" hidden>${esc(t(AMOUNT_MSGS.format))}</p>`;

/* Isian info perjalanan yang wajib benar sebelum simpan, cetak, CSV, dan WhatsApp:
   tanggal wajib; jumlah tamu boleh kosong, kalau diisi bilangan bulat minimal 1. */
const INFO_MSGS = {
  date: 'Isi tanggal laporan.',
  min: 'Masukkan jumlah tamu minimal 1 orang.',
  whole: 'Tulis jumlah tamu dengan angka bulat, misalnya 5.',
  max: 'Jumlah tamu terlalu besar. Maksimal 9999 orang.'
};
function infoProblems(r) {
  const out = [];
  if (reportProblems({ date: r.date, pax: '' }).includes('date')) out.push(['f-date', 'date']);
  const pp = paxProblem(r.pax);
  if (pp) out.push(['f-pax', pp]);
  return out;
}
function setInfoError(id, key) {
  const el = document.getElementById(id), msg = document.getElementById(id + '-err');
  if (!el) return;
  el.setAttribute('aria-invalid', String(!!key));
  if (msg) { msg.hidden = !key; msg.textContent = key ? t(INFO_MSGS[key]) : ''; }
}
function showInfoErrors(list) {
  setInfoError('f-date', list.find(([id]) => id === 'f-date')?.[1]);
  setInfoError('f-pax', list.find(([id]) => id === 'f-pax')?.[1]);
}

/* Satu pemeriksaan untuk Simpan, Cetak PDF, Unduh CSV, dan Salin WhatsApp.
   Info perjalanan dulu, lalu nominal. Kolom yang salah ditunjukkan: langkahnya dibuka dan fokus dipindah ke sana. */
function guardReport(what) {
  const info = infoProblems(S.report);
  showInfoErrors(info);
  if (info.length) {
    dismissToast(GUARD_TOAST);
    setStep(1, { focus: false });
    document.getElementById(info[0][0])?.focus();
    return false;
  }
  const bad = invalidAmounts();
  bad.forEach((el) => setAmountError(el, fieldAmountErr(el)));
  const over = totalsOverflow(S.report);
  if (!bad.length && !over) { dismissToast(GUARD_TOAST); return true; }
  const msg = bad.length
    ? t('{what} dibatalkan: {n} nominal belum valid. Perbaiki kolom yang bertanda merah.', { what: t(what), n: bad.length })
    : t('{what} dibatalkan: total nominal terlalu besar untuk dihitung dengan tepat. Periksa kembali angkanya.', { what: t(what) });
  toast(msg, 'err', { key: GUARD_TOAST });
  focusField(bad[0] || $('#f-staffModal'));
  return false;
}
/* Buka langkah (dan bagian di HP) tempat sebuah kolom berada, lalu fokus ke kolom itu. */
function focusField(el) {
  if (!el) return;
  const step = Number(el.closest('[data-step-panel]')?.dataset.stepPanel || 1);
  const sub = el.closest('[data-sub]')?.dataset.sub;
  if (sub) setSub(sub, false);
  setStep(step, { focus: false });
  el.focus();
}

function calc(r) {
  const staffUsed = r.staffItems.reduce((a, i) => a + amt(i.amount), 0);
  const busUsed = r.busItems.reduce((a, i) => a + amt(i.amount), 0);
  const staffSisa = amt(r.staffModal) - staffUsed;
  const busSisa = amt(r.driverModal) - busUsed;
  return {
    staffModal: amt(r.staffModal), staffUsed, staffSisa, driverModal: amt(r.driverModal), busUsed, busSisa,
    grandModal: amt(r.staffModal) + amt(r.driverModal), grandUsed: staffUsed + busUsed, grandSisa: staffSisa + busSisa
  };
}

/* Status draf, tampil di bilah bawah dekat tombol Simpan laporan. */
function saveHintText() {
  const r = S.report;
  if (S.dirty) return t('Draf ada di perangkat ini, belum disimpan.');
  if (!r.id) return t('Laporan baru, belum disimpan.');
  return IS_DEMO ? t('Tersimpan di browser ini (mode demo).') : t('Tersimpan. Admin bisa melihatnya.');
}
function updateSaveHint() {
  const el = $('#save-hint');
  if (el) { el.textContent = saveHintText(); el.dataset.state = S.dirty ? 'draft' : S.report.id ? 'saved' : 'new'; }
}

/* ------------------------------------------------ langkah laporan */
const STEPS = ['Info perjalanan', 'Pengeluaran dan struk', 'Cek dan simpan'];
const SUBS = [['staff', 'Pengeluaran staf'], ['bus', 'Biaya bus'], ['rc', 'Foto struk']];
const narrow = () => matchMedia('(max-width: 699px)').matches;

/* Pindah langkah tanpa menggambar ulang: semua langkah ada di DOM (isian tetap), hanya yang aktif terlihat. */
function setStep(n, { focus = true } = {}) {
  S.step = n;
  for (const p of $$('#panel-report [data-step-panel]')) p.hidden = Number(p.dataset.stepPanel) !== n;
  for (const b of $$('#panel-report [data-step]')) {
    if (Number(b.dataset.step) === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  }
  if (focus) {
    const h = $(`#step-h-${n}`);
    h?.focus({ preventScroll: true });
    $('#report-steps')?.scrollIntoView({ block: 'start' });
  }
}
/* Di HP, langkah 2 dibagi tiga bagian supaya staf langsung ke bagian yang perlu diisi. Di layar lebar semua tampil. */
function setSub(sub, focus = true) {
  S.sub = sub;
  for (const c of $$('#panel-report [data-sub]')) c.classList.toggle('sub-off', c.dataset.sub !== sub);
  for (const b of $$('#panel-report [data-sub-btn]')) b.setAttribute('aria-pressed', String(b.dataset.subBtn === sub));
  const next = $('#sub-next');
  if (next) {
    const i = SUBS.findIndex(([k]) => k === sub);
    const nx = SUBS[i + 1];
    next.dataset.go = nx ? 'sub:' + nx[0] : 'step:3';
    next.textContent = nx ? t('Lanjut ke {x}', { x: t(nx[1]) }) : t('Lanjut ke {x}', { x: t(STEPS[2]) });
  }
  if (focus && narrow()) { $(`#sub-h-${sub}`)?.focus({ preventScroll: true }); $('#sub-nav')?.scrollIntoView({ block: 'start' }); }
}

const rowHTML = (arr, it, i, removable) => `
  <div class="row">
    <div class="row-title">${esc(itemLabel(it.label))}</div>
    <div class="row-amt"><div class="yen"><label class="sr-only" for="${arr}-${i}-a">${esc(t('Nominal {label}', { label: itemLabel(it.label) }))}</label>
      <input id="${arr}-${i}-a" type="text" inputmode="numeric" autocomplete="off" placeholder="0" data-amount data-arr="${arr}" data-i="${i}" data-k="amount" aria-describedby="${arr}-${i}-a-err" value="${esc(it.amount)}"></div>
      ${amountErrHTML(`${arr}-${i}-a`)}</div>
    <div class="row-note"><label class="sr-only" for="${arr}-${i}-n">${esc(t('Catatan {label}', { label: itemLabel(it.label) }))}</label>
      <input id="${arr}-${i}-n" type="text" placeholder="${esc(t('Catatan (opsional)'))}" data-arr="${arr}" data-i="${i}" data-k="note" value="${esc(it.note)}">
      ${removable ? `<button class="btn btn-danger btn-sm" type="button" data-remove-bus="${i}" aria-label="${esc(t('Hapus baris {label}', { label: it.label }))}">${esc(t('Hapus'))}</button>` : ''}</div>
  </div>`;

function renderReport() {
  const r = S.report;
  if (!r) return;
  S.step ||= 1;
  S.sub ||= 'staff';
  const f = (k, label, type = 'text', extra = '', err = false) => `<div class="field"><label for="f-${k}">${esc(t(label))}</label>
      <input id="f-${k}" type="${type}" data-f="${k}" value="${esc(r[k])}" ${err ? `aria-describedby="f-${k}-err"` : ''} ${extra}>
      ${err ? `<p class="field-err" id="f-${k}-err" hidden></p>` : ''}</div>`;
  const stepPanel = (n, body) => `<section class="step" data-step-panel="${n}" aria-labelledby="step-h-${n}" ${S.step === n ? '' : 'hidden'}>${body}</section>`;
  const subCard = (key, body) => `<div class="card sub-card${S.sub === key ? '' : ' sub-off'}" data-sub="${key}">${body}</div>`;
  $('#panel-report').innerHTML = `
    <div class="card-head rp-head"><h2>${esc(t('Laporan Uang Harian'))}</h2><p class="hint">${esc(t('Semua nominal dalam Yen (¥).'))}</p></div>

    <nav class="steps" id="report-steps" aria-label="${esc(t('Langkah laporan'))}"><ol>
      ${STEPS.map((s, i) => `<li><button type="button" class="step-btn" data-step="${i + 1}" ${S.step === i + 1 ? 'aria-current="step"' : ''}>
        <span class="step-n" aria-hidden="true">${i + 1}</span><span class="step-t">${esc(t(s))}</span></button></li>`).join('')}
    </ol></nav>

    ${stepPanel(1, `<div class="card">
        <h3 class="step-h" id="step-h-1" tabindex="-1">${esc(t('Info perjalanan'))}</h3>
        <div class="grid g3">
          ${f('date', 'Tanggal laporan', 'date', 'required', true)}
          ${f('guideName', 'Nama pemandu')}
          ${f('driverName', 'Sopir atau nomor bus')}
          ${f('pax', 'Jumlah tamu (boleh kosong)', 'text', 'inputmode="numeric" autocomplete="off"', true)}
          <div class="field field-wide"><label for="f-groupName">${esc(t('Rute perjalanan'))}</label>
            <textarea id="f-groupName" class="one-line" data-f="groupName" rows="2">${esc(r.groupName)}</textarea></div>
        </div>
      </div>
      <div class="step-foot"><span></span><button class="btn btn-ghost" type="button" data-go="step:2">${esc(t('Lanjut ke {x}', { x: t(STEPS[1]) }))}</button></div>`)}

    ${stepPanel(2, `<div class="step-intro">
        <h3 class="step-h" id="step-h-2" tabindex="-1">${esc(t('Pengeluaran dan struk'))}</h3>
        <p class="rc-guide" id="rc-guide">${esc(t('Catat biayanya di Pengeluaran staf atau Biaya bus. Tambahkan foto struk sebagai bukti bayar.'))}</p>
      </div>
      <div class="sub-nav" id="sub-nav" role="group" aria-label="${esc(t('Bagian pengeluaran'))}">
        ${SUBS.map(([k, label]) => `<button type="button" class="sub-btn" data-sub-btn="${k}" aria-pressed="${S.sub === k}">
          <span>${esc(t(label))}</span><small data-sub-sum="${k}"></small></button>`).join('')}
      </div>
      <div class="step2-grid">
        ${subCard('staff', `
          <h4 class="sub-h" id="sub-h-staff" tabindex="-1">${esc(t('Pengeluaran staf'))}</h4>
          <p class="hint">${esc(t('Uang yang dipakai pemandu untuk staf dan kebutuhan tamu.'))}</p>
          <div class="field" style="margin-top:.8rem"><label for="f-staffModal">${esc(t('Uang dari kantor'))}</label>
            <div class="yen"><input id="f-staffModal" type="text" inputmode="numeric" autocomplete="off" data-amount data-f="staffModal" aria-describedby="f-staffModal-err" value="${esc(r.staffModal)}"></div>
            ${amountErrHTML('f-staffModal')}</div>
          <div class="rows">${r.staffItems.map((it, i) => rowHTML('staffItems', it, i, false)).join('')}</div>
          <div class="totals"><div><span>${esc(t('Total pengeluaran staf'))}</span><span data-bind="staffUsed"></span></div>
            <div class="sisa"><span>${esc(t('Sisa uang staf'))}</span><span data-bind="staffSisa"></span></div></div>`)}
        ${subCard('bus', `
          <h4 class="sub-h" id="sub-h-bus" tabindex="-1">${esc(t('Biaya bus'))}</h4>
          <p class="hint">${esc(t('Uang untuk sopir bus sewa: parkir dan tol.'))}</p>
          <div class="field" style="margin-top:.8rem"><label for="f-driverModal">${esc(t('Uang untuk sopir'))}</label>
            <div class="yen"><input id="f-driverModal" type="text" inputmode="numeric" autocomplete="off" data-amount data-f="driverModal" aria-describedby="f-driverModal-err" value="${esc(r.driverModal)}"></div>
            ${amountErrHTML('f-driverModal')}</div>
          <div class="rows">${r.busItems.map((it, i) => rowHTML('busItems', it, i, it.custom)).join('')}</div>
          <div class="field add-bus"><div><label for="new-bus">${esc(t('Tambah biaya bus'))}</label><input id="new-bus" type="text" placeholder="${esc(t('Contoh: Parkir Takayama'))}"></div>
            <button class="btn btn-ghost" type="button" id="btn-add-bus">${esc(t('Tambah'))}</button></div>
          <div class="totals"><div><span>${esc(t('Total parkir dan tol'))}</span><span data-bind="busUsed"></span></div>
            <div class="sisa"><span>${esc(t('Sisa uang bus'))}</span><span data-bind="busSisa"></span></div></div>`)}
        ${subCard('rc', `
          <h4 class="sub-h" id="sub-h-rc" tabindex="-1">${esc(t('Foto struk'))}</h4>
          <p class="hint">${esc(t('Foto dikecilkan otomatis dan ikut dicetak di PDF.'))}</p>
          <form id="receipt-form" class="grid g3" style="margin-top:.8rem" novalidate aria-describedby="rc-guide">
            <div class="field"><label for="rc-title">${esc(t('Nama pengeluaran'))}</label><input id="rc-title" type="text" placeholder="${esc(t('Contoh: Parkir Shirakawa-go'))}"></div>
            <div class="field"><label for="rc-cat">${esc(t('Bagian'))}</label><select id="rc-cat"><option value="Staff">${esc(catLabel('Staff'))}</option><option value="Bus">${esc(catLabel('Bus'))}</option></select></div>
            <div class="field"><label for="rc-amount">${esc(t('Jumlah di struk (¥, boleh kosong)'))}</label><input id="rc-amount" type="text" inputmode="numeric" autocomplete="off" placeholder="0" aria-describedby="rc-amount-err">
              ${amountErrHTML('rc-amount')}</div>
            <div class="field"><label for="rc-file">${esc(t('Foto struk'))}</label><input id="rc-file" type="file" accept="image/*"></div>
            <div class="field" style="align-self:end"><button class="btn" type="submit" id="rc-btn">${esc(t('Tambah struk'))}</button></div>
          </form>
          <div id="receipt-list" class="list"></div>
          <div class="receipt-check" aria-live="polite"></div>`)}
      </div>
      <div class="step-foot"><button class="btn btn-ghost" type="button" data-go="step:1">${esc(t('Kembali'))}</button>
        <button class="btn btn-ghost m-only" type="button" id="sub-next" data-go="step:3"></button>
        <button class="btn btn-ghost d-only" type="button" data-go="step:3">${esc(t('Lanjut ke {x}', { x: t(STEPS[2]) }))}</button></div>`)}

    ${stepPanel(3, `<div class="card">
        <h3 class="step-h" id="step-h-3" tabindex="-1">${esc(t('Cek dan simpan'))}</h3>
        <div class="sum-warn" id="sum-warn" role="status" hidden></div>
        <div class="summary" aria-label="${esc(t('Ringkasan uang'))}">
          <div class="sum sum-main"><small id="grand-label">${esc(t('Uang pas'))}</small><b data-bind="grandSisa"></b><span class="sum-note" id="grand-note"></span>
            <span>${esc(t('Uang dari kantor'))} <span data-bind="grandModal"></span> · ${esc(t('dipakai'))} <span data-bind="grandUsed"></span></span></div>
          <div class="sum"><small>${esc(t('Sisa uang staf'))}</small><b data-bind="staffSisa"></b><span>${esc(t('Uang dari kantor'))} <span data-bind="staffModal"></span> · ${esc(t('dipakai'))} <span data-bind="staffUsed"></span></span></div>
          <div class="sum"><small>${esc(t('Sisa uang bus'))}</small><b data-bind="busSisa"></b><span>${esc(t('Uang untuk sopir'))} <span data-bind="driverModal"></span> · ${esc(t('parkir dan tol'))} <span data-bind="busUsed"></span></span></div>
        </div>
        <div class="receipt-check" aria-live="polite"></div>
        <p class="hint" id="rc-count"></p>
        <div class="field" style="margin-top:.8rem"><label for="f-notes">${esc(t('Catatan laporan (boleh kosong)'))}</label><textarea id="f-notes" data-f="notes">${esc(r.notes)}</textarea></div>
      </div>
      <div class="step-foot"><button class="btn btn-ghost" type="button" data-go="step:2">${esc(t('Kembali'))}</button><span></span></div>`)}

    <div class="actionbar" id="actionbar">
      <div class="ab-info"><b id="ab-kas" data-kas=""></b><small id="save-hint"></small></div>
      <div class="ab-btns">
        <button class="btn" type="button" id="btn-save">${esc(t('Simpan laporan'))}</button>
        <button class="btn btn-ghost more-toggle" type="button" id="btn-more" aria-expanded="false" aria-controls="more-actions">${esc(t('Aksi lainnya'))}</button>
        <div class="more-actions" id="more-actions" role="group" aria-label="${esc(t('Aksi lainnya'))}">
          <button class="btn btn-ghost" type="button" id="btn-csv">${esc(t('Unduh Excel (.csv)'))}</button>
          <button class="btn btn-ghost" type="button" id="btn-print">${esc(t('Cetak / simpan PDF'))}</button>
          <button class="btn btn-ghost" type="button" id="btn-copy">${esc(t('Salin teks WhatsApp'))}</button>
          <button class="btn btn-danger" type="button" id="btn-new">${esc(t('Laporan baru'))}</button>
        </div>
      </div>
    </div>`;
  setSub(S.sub, false);
  renderReceipts();
  // Draf lama bisa berisi nominal atau jumlah tamu yang tidak valid: tandai sejak awal.
  for (const el of $$('#panel-report input[data-amount]')) if (!fieldAmountOk(el)) setAmountError(el, fieldAmountErr(el));
  if (String(r.pax ?? '').trim()) showInfoErrors(infoProblems(r).filter(([id]) => id === 'f-pax'));
  updateTotals();
  updateSaveHint();
}

function updateTotals() {
  const c = calc(S.report);
  for (const el of $$('#panel-report [data-bind]')) {
    const k = el.dataset.bind;
    el.textContent = formatYen(c[k]);
    if (k.endsWith('Sisa') && !el.closest('.sum-main')) el.classList.toggle('neg', c[k] < 0);
  }
  // saldo akhir ditulis dengan label yang jelas: kembalikan, diganti kantor, atau uang pas (nilai selalu positif)
  const kas = kasInfo(c.grandSisa), gl = $('#grand-label'), gb = $('.sum-main b[data-bind=grandSisa]');
  if (gl) gl.textContent = kas.label;
  if (gb) gb.textContent = formatYen(kas.amount);
  const gn = $('#grand-note');
  if (gn) gn.textContent = kas.note;
  $('.sum-main')?.setAttribute('data-kas', kas.kind);
  const bad = invalidAmounts().length;
  const over = !bad && totalsOverflow(S.report);
  const ab = $('#ab-kas');
  if (ab) {
    ab.textContent = bad || over ? t('Ada nominal yang perlu diperbaiki') : kas.kind === 'zero' ? kas.label : `${kas.label} ${formatYen(kas.amount)}`;
    ab.dataset.kas = bad || over ? 'bad' : kas.kind;
  }
  const subSum = { staff: formatYen(c.staffUsed), bus: formatYen(c.busUsed), rc: t('{n} foto', { n: S.report.receipts.length }) };
  for (const el of $$('#panel-report [data-sub-sum]')) el.textContent = subSum[el.dataset.subSum];
  const warn = $('#sum-warn');
  if (warn) {
    warn.hidden = !bad && !over;
    warn.innerHTML = bad
      ? `<span>${esc(t('{n} nominal perlu diperbaiki. Ringkasan di bawah belum menghitung isian itu, dan laporan belum bisa disimpan.', { n: bad }))}</span>
         <button class="btn btn-ghost btn-sm" type="button" id="btn-goto-invalid">${esc(t('Tunjukkan kolomnya'))}</button>`
      : over ? `<span>${esc(t('Total nominal terlalu besar untuk dihitung dengan tepat, jadi laporan belum bisa disimpan. Periksa kembali angkanya.'))}</span>` : '';
  }
  $('.summary')?.classList.toggle('summary-invalid', bad > 0 || over);
  if (!bad && !over) dismissToast(GUARD_TOAST);
  renderReceiptCheck();
}

/* Menu "Aksi lainnya" (hanya tampil sebagai menu di layar sempit; di desktop tombolnya berjajar). */
function setMore(open, focusToggle = false) {
  const menu = $('#more-actions'), tg = $('#btn-more');
  if (!menu || !tg) return;
  menu.classList.toggle('open', open);
  tg.setAttribute('aria-expanded', String(open));
  if (focusToggle && getComputedStyle(tg).display !== 'none') tg.focus();
}
document.addEventListener('click', (e) => { if (!e.target.closest('#actionbar')) setMore(false); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#more-actions')?.classList.contains('open')) { e.preventDefault(); setMore(false, true); }
});

function renderReceipts() {
  const box = $('#receipt-list');
  if (!box) return;
  const rs = S.report.receipts;
  box.style.marginTop = rs.length ? '1rem' : '0';
  box.innerHTML = rs.length
    ? rs.map((x, i) => `<div class="item"><img class="thumb" src="${esc(x.url)}" alt="${esc(t('Foto struk {title}', { title: x.title }))}">
        <div class="item-main"><b>${esc(x.title)}</b><small>${esc(catLabel(x.category))} · ${x.amount ? formatYen(x.amount) : esc(t('jumlah tidak diisi'))}</small></div>
        <button class="btn btn-danger btn-sm" type="button" data-del-receipt="${i}" aria-label="${esc(t('Hapus struk {title}', { title: x.title }))}">${esc(t('Hapus'))}</button></div>`).join('')
    : `<div class="state" style="margin-top:.8rem"><strong>${esc(t('Belum ada foto struk.'))}</strong>${esc(t('Tambahkan foto struk parkir, tol, atau makan di atas.'))}</div>`;
  const cnt = $('#rc-count');
  if (cnt) cnt.textContent = rs.length ? t('Foto struk: {n}. Hanya bukti bayar, tidak ikut dihitung.', { n: rs.length }) : t('Belum ada foto struk.');
  updateTotals();
}
/* Nominal struk hanya bukti bayar (tidak ikut dihitung). Bandingkan dengan baris pengeluaran supaya yang lupa diisi kelihatan. */
function renderReceiptCheck() {
  const boxes = $$('#panel-report .receipt-check');
  if (!boxes.length) return;
  const rs = S.report.receipts;
  const c = calc(S.report);
  const sum = (cat) => rs.filter((x) => x.category === cat).reduce((a, x) => a + num(x.amount), 0);
  const rows = rs.length ? [['Staff', sum('Staff'), c.staffUsed], ['Bus', sum('Bus'), c.busUsed]].filter(([, r]) => r > 0) : [];
  const html = rows.map(([cat, r, used]) => {
    const short = r > used, sec = catLabel(cat);
    const base = t('Jumlah di struk {sec}: {r}. Yang dicatat di {sec}: {used}.', { sec, r: formatYen(r), used: formatYen(used) });
    const more = short ? ' ' + t('Jumlah di struk lebih besar. Catat biayanya di {sec}. Jumlah di struk tidak ikut dihitung.', { sec }) : '';
    return `<p class="${short ? 'msg-err' : 'hint'}">${esc(base + more)}</p>`;
  }).join('');
  for (const b of boxes) b.innerHTML = html;
}

const panelReport = $('#panel-report');
panelReport.addEventListener('input', (e) => {
  const el = e.target;
  if (!S.report) return;
  if (el.id === 'rc-amount') { setAmountError(el, fieldAmountErr(el)); return; }
  // Rute ditampilkan bertingkat supaya terbaca penuh, tapi isinya tetap satu baris.
  if (el.id === 'f-groupName' && /[\r\n]/.test(el.value)) el.value = el.value.replace(/[\r\n]+/g, ' ');
  if (el.matches('[data-amount]')) setAmountError(el, fieldAmountErr(el));
  if (el.dataset.f) S.report[el.dataset.f] = el.value;
  else if (el.dataset.arr) S.report[el.dataset.arr][Number(el.dataset.i)][el.dataset.k] = el.value;
  else return;
  // pesan tanggal / jumlah tamu hilang begitu isinya benar (pesan baru muncul saat simpan atau ekspor)
  if ((el.id === 'f-date' || el.id === 'f-pax') && el.getAttribute('aria-invalid') === 'true') {
    const p = infoProblems(S.report).find(([id]) => id === el.id);
    setInfoError(el.id, p?.[1]);
  }
  updateTotals();
  markDirty();
});
panelReport.addEventListener('change', (e) => {
  if (e.target.id === 'f-pax' && S.report) setInfoError('f-pax', infoProblems(S.report).find(([id]) => id === 'f-pax')?.[1]);
});
panelReport.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'f-groupName') e.preventDefault();
});
panelReport.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  // Pilihan di menu: tutup menu dan kembalikan fokus ke tombol menu dulu,
  // supaya dialog konfirmasi mengembalikan fokus ke tempat yang masih terlihat.
  if (b.closest('#more-actions')) setMore(false, true);
  if (b.id === 'btn-more') { setMore(b.getAttribute('aria-expanded') !== 'true'); return; }
  if (b.dataset.step) { setStep(Number(b.dataset.step)); return; }
  if (b.dataset.subBtn) { setSub(b.dataset.subBtn); return; }
  if (b.dataset.go) {
    const [kind, v] = b.dataset.go.split(':');
    if (kind === 'sub') setSub(v); else setStep(Number(v));
    return;
  }
  if (b.id === 'btn-goto-invalid') { focusField(invalidAmounts()[0]); return; }
  if (b.id === 'btn-add-bus') {
    const inp = $('#new-bus');
    const label = inp.value.trim();
    if (!label) { toast(t('Tulis nama biaya bus dulu.'), 'err'); inp.focus(); return; }
    S.report.busItems.push({ id: 'b-' + uid(), label, amount: '', note: '', custom: true });
    markDirty(); keepInputs($('#panel-report'), renderReport);
    $('#new-bus').value = '';
    $(`#busItems-${S.report.busItems.length - 1}-a`)?.focus();
    toast(t('"{label}" ditambahkan. Isi nominalnya.', { label }));
  } else if (b.dataset.removeBus !== undefined) {
    const removed = S.report.busItems.splice(Number(b.dataset.removeBus), 1)[0];
    markDirty(); renderReport();
    $('#new-bus')?.focus();
    toast(t('"{label}" dihapus.', { label: removed?.label || '' }));
  } else if (b.dataset.delReceipt !== undefined) {
    S.report.receipts.splice(Number(b.dataset.delReceipt), 1);
    markDirty(); renderReceipts();
    $('#rc-title')?.focus();
  } else if (b.id === 'btn-save') { if (guardReport('Penyimpanan')) saveCloud(b); }
  else if (b.id === 'btn-csv') { if (guardReport('Unduh Excel')) exportCsv(); }
  else if (b.id === 'btn-print') { if (guardReport('Cetak')) askPrintLang(); }
  else if (b.id === 'btn-copy') { if (guardReport('Salin teks')) copyWhatsApp(); }
  else if (b.id === 'btn-new') {
    if (S.dirty && !(await confirmDlg(t('Mulai laporan baru?'), t('Isian yang belum disimpan akan dihapus dari layar ini.')))) return;
    try { localStorage.removeItem(draftKey()); } catch { /* abaikan */ }
    S.report = newReport();
    S.dirty = false; S.step = 1; S.sub = 'staff';
    history.replaceState(null, '', location.pathname);
    renderReport();
  }
});
panelReport.addEventListener('submit', async (e) => {
  if (e.target.id !== 'receipt-form') return;
  e.preventDefault();
  const file = $('#rc-file').files[0];
  if (!file) { toast(t('Pilih foto struk dulu.'), 'err'); $('#rc-file').focus(); return; }
  if (!file.type.startsWith('image/')) { toast(t('File harus berupa gambar.'), 'err'); return; }
  const rcAmount = $('#rc-amount');
  if (!fieldAmountOk(rcAmount)) { setAmountError(rcAmount, fieldAmountErr(rcAmount)); rcAmount.focus(); return; }
  const btn = $('#rc-btn');
  btn.disabled = true;
  btn.textContent = t('Mengunggah...');
  try {
    const blob = await compressImage(file, 1600, 0.78);
    const path = `receipts/${S.user.uid}/${S.report.key}/${Date.now()}.jpg`;
    const up = await api.uploadImage(path, blob);
    S.report.receipts.push({
      id: uid(), title: $('#rc-title').value.trim() || file.name.replace(/\.[^.]+$/, ''), category: $('#rc-cat').value,
      amount: num($('#rc-amount').value), path: up.path, url: up.url
    });
    markDirty();
    $('#receipt-form').reset();
    setAmountError(rcAmount, false);
    renderReceipts();
    toast(t('Struk ditambahkan ke laporan.'));
  } catch (err) {
    toast(t('Struk gagal diunggah: {msg}', { msg: friendlyError(err) }), 'err');
  } finally {
    const b2 = $('#rc-btn');
    if (b2) { b2.disabled = false; b2.textContent = t('Tambah struk'); }
  }
});

async function saveCloud(btn) {
  const r = S.report;
  // jumlah tamu disimpan sebagai angka bulat (atau kosong), bukan teks dari kolom
  const paxText = String(r.pax ?? '').trim();
  r.pax = paxText === '' ? '' : Number(paxText);
  btn.disabled = true;
  btn.textContent = t('Menyimpan...');
  try {
    r.id = await api.saveReport(r);
    S.dirty = false;
    try { localStorage.removeItem(draftKey()); } catch { /* abaikan */ }
    S.reports = null;
    dismissToast('save-fail');
    toast(IS_DEMO ? t('Laporan tersimpan di browser ini (mode demo).') : t('Laporan tersimpan di server. Admin sudah bisa melihatnya.'));
    updateSaveHint();
  } catch (e) {
    toast(t('Laporan gagal disimpan: {msg} Isian tetap aman di layar ini.', { msg: friendlyError(e) }), 'err', { key: 'save-fail' });
  } finally {
    const b2 = $('#btn-save');
    if (b2) { b2.disabled = false; b2.textContent = t('Simpan laporan'); }
  }
}

const paxLabel = (r, T = t) => (String(r.pax ?? '').trim() ? T('{n} orang', { n: r.pax }) : '-');

function exportCsv() {
  const r = S.report, c = calc(r), kas = kasInfo(c.grandSisa);
  const rows = [
    [t('LAPORAN UANG HARIAN - OMENTRIP.COM')],
    [t('Tanggal laporan'), fdate(r.date), r.date],
    [t('Nama pemandu'), r.guideName || '-'], [t('Sopir atau nomor bus'), r.driverName || '-'],
    [t('Rute perjalanan'), r.groupName], [t('Jumlah tamu'), paxLabel(r)], [],
    [t('A. PENGELUARAN STAF')], [t('Untuk apa'), t('Jumlah (JPY)'), t('Catatan')],
    [t('Uang dari kantor'), num(r.staffModal), ''],
    ...r.staffItems.map((i) => [itemLabel(i.label), num(i.amount), i.note || '-']),
    [t('Total pengeluaran staf'), c.staffUsed, ''],
    [t('Sisa uang staf'), c.staffSisa, c.staffSisa >= 0 ? t('Sisa') : t('Kurang')], [],
    [t('B. BIAYA BUS')], [t('Untuk apa'), t('Jumlah (JPY)'), t('Catatan')],
    [t('Uang untuk sopir'), num(r.driverModal), ''],
    ...r.busItems.map((i) => [itemLabel(i.label), num(i.amount), i.note || '-']),
    [t('Total parkir dan tol'), c.busUsed, ''],
    [t('Sisa uang bus'), c.busSisa, c.busSisa >= 0 ? t('Sisa di sopir') : t('Kurang')], [],
    [t('C. RINGKASAN')], [t('Uang dari kantor'), c.grandModal], [t('Uang yang dipakai'), c.grandUsed], [kas.label, kas.amount, kas.note], [t('Selisih (minus = kurang)'), c.grandSisa], [],
    [t('D. FOTO STRUK (hanya bukti bayar, tidak ikut dihitung)')], [t('No'), t('Nama pengeluaran'), t('Bagian'), t('Jumlah di struk (JPY)')],
    ...r.receipts.map((x, i) => [i + 1, x.title, catLabel(x.category), x.amount || 0]),
    [], [t('Catatan'), r.notes || '-']
  ];
  const csv = '﻿' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `Laporan_Keuangan_Omentrip_${r.date || todayISO()}.csv`);
  toast(t('File CSV diunduh. Bisa dibuka di Excel.'));
}

/* Saldo akhir: positif = pemandu mengembalikan sisa, negatif = kantor mengganti, nol = uang pas.
   fmt dipakai supaya PDF memakai tanda yen yang sama dengan bagian lain (pyen). l = bahasa (PDF bisa beda dari web). */
function kasInfo(v, fmt = formatYen, l = lang()) {
  if (v > 0) return { kind: 'pos', label: t('Kembalikan ke kantor', null, l), amount: v, note: t('Pemandu mengembalikan {x} ke kantor.', { x: fmt(v) }, l) };
  if (v < 0) return { kind: 'neg', label: t('Kantor perlu mengganti', null, l), amount: -v, note: t('Kantor mengganti {x} kepada pemandu.', { x: fmt(-v) }, l) };
  return { kind: 'zero', label: t('Uang pas', null, l), amount: 0, note: t('Tidak ada uang yang dikembalikan atau diganti.', null, l) };
}
const sisaLabel = (v, pos, neg) => (v < 0 ? neg : pos);
/* Untuk cetak: tanda yen biasa (¥). Tanda yen lebar penuh dari format bawaan browser tidak ada di font DM Sans
   sehingga muncul dengan font lain dan celah. */
const pyen = (v) => formatYen(v).replace('￥', '¥');

/* Muat satu foto struk. ok=false bila gagal atau terlalu lama. Ukuran dipakai untuk struk tegak atau mendatar. */
function loadImg(url, ms = 10000) {
  return new Promise((res) => {
    if (!url) { res({ ok: false, w: 3, h: 4 }); return; }
    const im = new Image();
    const tm = setTimeout(() => { im.src = ''; res({ ok: false, w: 3, h: 4 }); }, ms);
    im.onload = () => {
      clearTimeout(tm);
      const ok = im.naturalWidth > 0;
      (ok && im.decode ? im.decode().catch(() => {}) : Promise.resolve()).then(() => res({ ok, w: im.naturalWidth || 3, h: im.naturalHeight || 4 }));
    };
    im.onerror = () => { clearTimeout(tm); res({ ok: false, w: 3, h: 4 }); };
    im.src = url;
  });
}

/* Cetak: pilih bahasa PDF dulu (bawaan = bahasa web). Pilihan hanya untuk PDF ini. */
function askPrintLang() {
  const dlg = $('#print-dlg');
  for (const r of $$('input[name=plang]', dlg)) r.checked = r.value === lang();
  dlg.returnValue = '';
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'ok') return;
    const l = $('input[name=plang]:checked', dlg)?.value || lang();
    startPrint(l);
  }, { once: true });
  dlg.showModal();
  $('input[name=plang]:checked', dlg)?.focus();
}

/* Sebelum pratinjau cetak: periksa setiap foto struk. Kalau ada yang gagal, staf memilih Coba lagi,
   Cetak tanpa foto ini (PDF memberi tanda "Foto tidak tersedia"), atau Batal. */
function receiptFailDlg(names) {
  const dlg = $('#rcfail-dlg');
  $('#rcfail-list').innerHTML = names.map((n) => `<li>${esc(n)}</li>`).join('');
  $('#rcfail-text').textContent = names.length > 1
    ? t('{n} foto struk tidak bisa dimuat. Periksa koneksi lalu coba lagi, atau cetak tanpa foto ini.', { n: names.length })
    : t('Foto struk ini tidak bisa dimuat. Periksa koneksi lalu coba lagi, atau cetak tanpa foto ini.');
  return new Promise((res) => {
    dlg.addEventListener('close', () => res(dlg.returnValue || 'cancel'), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
    $('#rcfail-retry')?.focus();
  });
}
async function startPrint(l) {
  const rs = S.report.receipts;
  let res = [];
  if (rs.length) {
    const btn = $('#btn-print');
    if (btn) btn.disabled = true;
    toast(t('Memeriksa foto struk...'), 'ok', { key: 'rc-check' });
    res = await Promise.all(rs.map((x) => loadImg(x.url)));
    for (;;) {
      const failed = rs.map((x, i) => [x, i]).filter(([, i]) => !res[i].ok);
      if (!failed.length) break;
      dismissToast('rc-check');
      const choice = await receiptFailDlg(failed.map(([x, i]) => `${i + 1}. ${x.title || t('Tanpa nama')}`));
      if (choice === 'skip') break;
      if (choice !== 'retry') { if (btn) btn.disabled = false; return; }
      toast(t('Memeriksa foto struk...'), 'ok', { key: 'rc-check' });
      // URL sama dengan penanda baru supaya browser tidak memakai hasil gagal dari cache
      const again = await Promise.all(failed.map(([x]) => loadImg(retryUrl(x.url))));
      failed.forEach(([x, i], k) => { if (again[k].ok) { res[i] = again[k]; res[i].url = retryUrl(x.url); } });
    }
    dismissToast('rc-check');
    if (btn) btn.disabled = false;
  }
  await printReport(l, res);
}
const retryUrl = (u) => (/^(data|blob):/.test(u) ? u : u + (u.includes('?') ? '&' : '?') + 'retry=' + Date.now());

async function printReport(l = lang(), checked = null) {
  const T = tFor(l);
  const r = S.report, c = calc(r), kas = kasInfo(c.grandSisa, pyen, l);
  const row = (label, v, cls = '') => `<tr class="${cls}"><th scope="row">${esc(label)}</th><td>${pyen(v)}</td></tr>`;
  const tbl = (title, modalLabel, modal, items, totLabel, tot, sisa, pos, neg) => `<section class="pr-sec">
    <h2>${esc(T(title))}</h2>
    <table class="pr-tbl"><thead><tr><th scope="col">${esc(T('Untuk apa'))}</th><th scope="col">${esc(T('Jumlah'))}</th></tr></thead><tbody>
    ${row(T(modalLabel), modal, 'pr-modal')}
    ${items.map((i) => `<tr><th scope="row">${esc(itemLabel(i.label, l))}${i.note ? `<small>${esc(i.note)}</small>` : ''}</th><td>${amountOk(i.amount) && String(i.amount ?? '').trim() ? pyen(num(i.amount)) : '<span class="pr-empty">-</span>'}</td></tr>`).join('')}
    ${row(T(totLabel), tot, 'pr-total')}
    ${row(T(sisaLabel(sisa, pos, neg)), Math.abs(sisa), 'pr-sisa' + (sisa < 0 ? ' pr-minus' : ''))}
    </tbody></table></section>`;
  const meta = [[T('Tanggal'), fdate(r.date, true, l)], [T('Pemandu'), r.guideName || '-'], [T('Rute perjalanan'), r.groupName || '-'],
    [T('Sopir atau nomor bus'), r.driverName || '-'], [T('Jumlah tamu'), paxLabel(r, T)]];
  const sheet = $('#print-sheet');
  sheet.lang = l;
  sheet.innerHTML = `
    <header class="pr-head">
      <div class="pr-word" lang="en" aria-label="Omen Trip">Omen<i>Trip</i></div>
      <div class="pr-doc"><h1>${esc(T('Laporan Uang Harian'))}</h1><p>${esc(T('Uang pemandu dan bus sewa · omentrip.com'))}</p></div>
    </header>
    <dl class="pr-meta">${meta.map(([k, v], i) => `<div class="${i === 2 ? 'pr-wide' : ''}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    <section class="pr-balance pr-${kas.kind}">
      <div><p class="pr-bal-label">${esc(kas.label)}</p><p class="pr-bal-note">${esc(kas.note)}</p></div>
      <p class="pr-bal-amount">${pyen(kas.amount)}</p>
      <p class="pr-bal-calc">${esc(T('Uang dari kantor {a} · uang yang dipakai {b}', { a: pyen(c.grandModal), b: pyen(c.grandUsed) }))}</p>
    </section>
    <div class="pr-two">
      ${tbl('A. Pengeluaran staf', 'Uang dari kantor', c.staffModal, r.staffItems, 'Total pengeluaran staf', c.staffUsed, c.staffSisa, 'Sisa uang staf', 'Uang staf kurang')}
      ${tbl('B. Biaya bus', 'Uang untuk sopir', c.driverModal, r.busItems, 'Total parkir dan tol', c.busUsed, c.busSisa, 'Sisa uang bus', 'Uang bus kurang')}
    </div>
    <table class="pr-tbl pr-sum"><tbody>
      ${row(T('Uang dari kantor'), c.grandModal)}${row(T('Uang yang dipakai'), c.grandUsed)}
      ${row(kas.label, kas.amount, 'pr-sisa' + (kas.kind === 'neg' ? ' pr-minus' : ''))}
    </tbody></table>
    ${r.notes ? `<p class="pr-notes"><b>${esc(T('Catatan:'))}</b> ${esc(r.notes)}</p>` : ''}
    <div class="pr-sign"><div><span>${esc(T('Pemandu'))}</span><b>${esc(r.guideName || '')}</b></div><div><span>${esc(T('Diperiksa (admin)'))}</span><b></b></div></div>
    <div id="pr-att"></div>`;
  await renderReceiptPages(l, checked);
  if (l === 'ja') await jaFontReady();
  window.print();
}

/* Lampiran mengalir antarhalaman: dibagi per baris (2 foto), tiap baris tidak dipotong halaman.
   Judul ikut di baris pertama. Struk tegak mendapat baris tinggi supaya rinciannya terbaca di A4.
   Foto yang gagal dimuat tidak diberi kotak gambar: namanya masuk daftar "Foto tidak tersedia". */
async function renderReceiptPages(l = lang(), checked = null) {
  const T = tFor(l);
  const box = $('#pr-att');
  const rs = S.report.receipts;
  if (!box || !rs.length) return;
  const info = checked && checked.length === rs.length ? checked : await Promise.all(rs.map((x) => loadImg(x.url)));
  const okIdx = rs.map((_, i) => i).filter((i) => info[i].ok);
  const missIdx = rs.map((_, i) => i).filter((i) => !info[i].ok);
  const rows = [];
  for (const i of okIdx) {
    const tall = info[i].h / info[i].w > 1.25;
    const last = rows[rows.length - 1];
    if (last && last.tall === tall && last.items.length < 2) last.items.push(i);
    else rows.push({ tall, items: [i] });
  }
  const capText = (x) => `${catLabel(x.category, l)} · ${x.amount ? T('di struk {x}', { x: pyen(x.amount) }) : T('jumlah tidak diisi')}`;
  const fig = (i) => {
    const x = rs[i];
    return `<figure class="pr-rc"><img src="${esc(info[i].url || x.url)}" alt="${esc(T('Foto struk {n}: {title}', { n: i + 1, title: x.title }))}" width="${info[i].w}" height="${info[i].h}">
      <figcaption><b>${i + 1}. ${esc(x.title)}</b><span>${esc(capText(x))}</span></figcaption></figure>`;
  };
  const head = `<h2 class="pr-att-h">${esc(T('Foto struk ({n})', { n: rs.length }))} <small>${esc(T('Hanya bukti bayar. Uang yang dihitung ada di bagian A dan B.'))}</small></h2>`;
  const missing = missIdx.length ? `<div class="pr-row pr-miss-row">${rows.length ? '' : head}
    <ul class="pr-missing">${missIdx.map((i) => `<li><b>${i + 1}. ${esc(rs[i].title)}</b><span>${esc(capText(rs[i]))}</span><em>${esc(T('Foto tidak tersedia'))}</em></li>`).join('')}</ul></div>` : '';
  box.innerHTML = rows.map((rw, k) => `<div class="pr-row ${rw.tall ? 'pr-tall' : ''}">
    ${k === 0 ? head : ''}${rw.items.map(fig).join('')}</div>`).join('') + missing;
  const imgs = $$('#pr-att img');
  await Promise.race([
    Promise.all(imgs.map((im) => (im.complete ? 0 : new Promise((res) => { im.onload = im.onerror = res; })))),
    new Promise((res) => setTimeout(res, 4000))
  ]);
}

async function copyWhatsApp() {
  const r = S.report, c = calc(r), kas = kasInfo(c.grandSisa);
  const lines = (items) => items.filter((i) => num(i.amount) > 0).map((i) => `  - ${itemLabel(i.label)}: ${formatYen(i.amount)}${i.note ? ` (${i.note})` : ''}`).join('\n');
  const text = `*${t('LAPORAN UANG HARIAN - OMENTRIP')}*
${t('Tanggal')}: ${fdate(r.date)}
${t('Pemandu')}: ${r.guideName || '-'}
${t('Rute perjalanan')}: ${r.groupName || '-'} (${paxLabel(r)})

*${t('A. PENGELUARAN STAF')}*
${t('Uang dari kantor')}: ${formatYen(c.staffModal)}
${lines(r.staffItems)}
${t('Total pengeluaran staf')}: ${formatYen(c.staffUsed)}
*${t('Sisa uang staf')}: ${formatYen(c.staffSisa)}*

*${t('B. BIAYA BUS')}*
${t('Uang untuk sopir')}: ${formatYen(c.driverModal)}
${lines(r.busItems)}
${t('Total parkir dan tol')}: ${formatYen(c.busUsed)}
*${t('Sisa uang bus')}: ${formatYen(c.busSisa)}*

${t('Uang dari kantor')}: ${formatYen(c.grandModal)}
${t('Uang yang dipakai')}: ${formatYen(c.grandUsed)}
*${kas.label.toUpperCase()}: ${formatYen(kas.amount)}*
${kas.note}
${t('Foto struk: {n} berkas (hanya bukti bayar)', { n: r.receipts.length })}${r.notes ? `\n${t('Catatan')}: ${r.notes}` : ''}`;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand && document.execCommand('copy');
    ta.remove();
    if (!ok) { toast(t('Browser menolak menyalin. Gunakan tombol Unduh Excel atau Cetak.'), 'err'); return; }
  }
  toast(t('Teks laporan disalin. Tempel ke WhatsApp.'));
}

/* ================================================================== RIWAYAT */
const historyTitle = () => (isAdmin() ? t('Semua laporan staf') : t('Riwayat laporan saya'));
async function loadHistory() {
  const panel = $('#panel-history');
  S.reports = null;
  panel.innerHTML = `<div class="card-head"><div><h2>${esc(historyTitle())}</h2></div></div><div class="state" aria-live="polite"><span class="spinner" aria-hidden="true"></span>${esc(t('Memuat laporan...'))}</div>`;
  try {
    S.reports = await api.listReports(isAdmin() ? {} : { ownerUid: S.user.uid });
    S.historyError = '';
  } catch (e) {
    S.historyError = e;
  }
  renderHistory(S.historyQ);
}
function renderHistory(q) {
  S.historyQ = q;
  const panel = $('#panel-history');
  const head = `<div class="card-head"><div><h2>${esc(historyTitle())}</h2></div>
    <div style="min-width:220px"><label class="sr-only" for="hist-q">${esc(t('Cari laporan'))}</label><input id="hist-q" type="search" placeholder="${esc(t('Cari laporan'))}" value="${esc(q)}"></div></div>`;
  if (S.historyError) {
    panel.innerHTML = head + `<div class="state state-err" role="alert"><strong>${esc(t('Laporan gagal dimuat.'))}</strong>${esc(friendlyError(S.historyError))}<br><button class="btn btn-ghost btn-sm" type="button" id="hist-retry" style="margin-top:.6rem">${esc(t('Coba lagi'))}</button></div>`;
    $('#hist-retry').onclick = loadHistory;
    return;
  }
  if (!S.reports) return;
  const needle = q.trim().toLowerCase();
  const rows = S.reports.filter((r) => !needle || [r.date, r.groupName, r.ownerName, r.guideName].join(' ').toLowerCase().includes(needle));
  panel.innerHTML = head + (rows.length
    ? `<div class="list">${rows.map((r) => {
        const c = calc({ staffItems: r.staffItems || [], busItems: r.busItems || [], staffModal: r.staffModal, driverModal: r.driverModal });
        const kas = kasInfo(c.grandSisa);
        return `<div class="item"><div class="item-main"><b>${esc(fdate(r.date, false))} · ${esc(r.groupName || t('Tanpa rute'))}</b>
          <small>${isAdmin() ? esc(r.ownerName || '-') + ' · ' : ''}${esc(kas.label)} ${formatYen(kas.amount)} · ${esc(t('{n} foto struk', { n: (r.receipts || []).length }))}</small></div>
          <div class="btn-row"><button class="btn btn-ghost btn-sm" type="button" data-open="${esc(r.id)}">${esc(t('Buka'))}</button>
          <button class="btn btn-danger btn-sm" type="button" data-del="${esc(r.id)}" aria-label="${esc(t('Hapus laporan {d}', { d: fdate(r.date, false) }))}">${esc(t('Hapus'))}</button></div></div>`;
      }).join('')}</div>`
    : `<div class="state"><strong>${esc(needle ? t('Tidak ada laporan yang cocok.') : t('Belum ada laporan tersimpan.'))}</strong>${esc(needle ? t('Coba kata kunci lain.') : t('Laporan yang kamu simpan di tab Laporan Keuangan akan muncul di sini.'))}</div>`);
  const qi = $('#hist-q');
  qi.oninput = debounce(() => { renderHistory(qi.value); $('#hist-q').focus(); const v = $('#hist-q'); v.setSelectionRange(v.value.length, v.value.length); }, 250);
}
$('#panel-history').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.open) {
    const r = S.reports.find((x) => x.id === b.dataset.open);
    if (!r) return;
    if (S.dirty && !(await confirmDlg(t('Buka laporan ini?'), t('Isian di tab Laporan Keuangan yang belum disimpan akan diganti.')))) return;
    loadReportIntoForm(r);
    switchTab('report');
  } else if (b.dataset.del) {
    if (!(await confirmDlg(t('Hapus laporan ini?'), t('Laporan dihapus dari server dan tidak bisa dikembalikan.')))) return;
    try {
      await api.deleteReport(b.dataset.del);
      if (S.report?.id === b.dataset.del) { S.report.id = null; }
      toast(t('Laporan dihapus.'));
      loadHistory();
    } catch (err) { toast(t('Gagal menghapus: {msg}', { msg: friendlyError(err) }), 'err'); }
  }
});

/* ============================================================== JADWAL TAMU */
/* Kalender bulanan bergaya kalender biasa (Minggu di kiri), tanggal disimpan sebagai tanggal kalender Jepang
   'YYYY-MM-DD'. Semua hitungan tanggal memakai UTC supaya tidak pernah bergeser hari di zona waktu mana pun. */
const ymd = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return x.toISOString().slice(0, 10); };
const parts = (iso) => iso.split('-').map(Number);
const addDays = (iso, n) => { const [y, m, d] = parts(iso); return ymd(y, m, d + n); };
const monthOf = (iso) => iso.slice(0, 7);
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); return ymd(y, m + n, 1).slice(0, 7); };
const dow = (iso) => { const [y, m, d] = parts(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const monthTitle = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(LOCALE[lang()], { timeZone: 'UTC', year: 'numeric', month: 'long' }); };
const weekdayNames = () => Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2023, 0, 1 + i)).toLocaleDateString(LOCALE[lang()], { timeZone: 'UTC', weekday: 'short' }));
const normName = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const normPhone = (s) => String(s || '').replace(/\D/g, '');
const telHref = (s) => 'tel:' + String(s || '').replace(/[^\d+]/g, '');
const groupsText = (n) => t('{n} grup', { n });
const paxText = (n) => t('{n} tamu', { n });

function openSchedule() {
  if (!S.sch) {
    const today = tokyoToday();
    S.sch = { list: null, err: null, month: monthOf(today), sel: today, staff: [], form: null };
  }
  loadSchedules();
}
async function loadSchedules() {
  S.sch.err = null;
  if (!S.sch.list) renderSchedule();
  try {
    const [list, profiles] = await Promise.all([
      api.listSchedules(isAdmin() ? {} : { assignedUid: S.user.uid }),
      isAdmin() ? api.listProfiles().catch(() => []) : Promise.resolve([])
    ]);
    S.sch.list = list;
    S.sch.staff = profiles.filter((p) => p.active !== false && (p.role === 'admin' || p.perms?.schedule))
      .sort((a, b) => (a.name || a.email || '').localeCompare(b.name || b.email || ''));
  } catch (e) {
    S.sch.err = e;
  }
  renderSchedule();
}

/* Kelompok per tanggal, diurutkan dari tanggal paling awal. */
function byDate(list) {
  const map = new Map();
  for (const x of [...list].sort((a, b) => a.date.localeCompare(b.date) || normName(a.guestName).localeCompare(normName(b.guestName)))) {
    if (!map.has(x.date)) map.set(x.date, []);
    map.get(x.date).push(x);
  }
  return map;
}
const sumPax = (arr) => arr.reduce((a, x) => a + (Number(x.pax) || 0), 0);

function entryHTML(x) {
  const mine = x.assignedUid === S.user.uid;
  return `<li class="sch-entry">
    <div class="sch-entry-main"><b>${esc(x.guestName)}</b>
      <span>${esc(paxText(x.pax))} · <a href="${esc(telHref(x.phone))}">${esc(x.phone)}</a></span>
      ${isAdmin() ? `<small>${esc(t('Bertugas: {name}', { name: x.assignedName || '-' }))}${mine ? ' ' + esc(t('(kamu)')) : ''}</small>` : ''}</div>
    <button class="btn btn-ghost btn-sm" type="button" data-sch-edit="${esc(x.id)}" aria-label="${esc(t('Ubah jadwal {name}', { name: x.guestName }))}">${esc(t('Ubah'))}</button></li>`;
}

function renderSchedule() {
  const panel = $('#panel-schedule');
  const sc = S.sch;
  const head = `<div class="card-head"><div><h2>${esc(t('Jadwal Tamu'))}</h2>
      <p class="hint">${esc(isAdmin() ? t('Semua jadwal tamu. Pilih tanggal untuk melihat daftar tamu atau menambah jadwal.') : t('Jadwal yang ditugaskan kepada kamu. Pilih tanggal untuk melihat daftar tamu atau menambah jadwal.'))}</p></div>
    <button class="btn" type="button" id="sch-add">${esc(t('Tambah jadwal'))}</button></div>`;
  if (sc.err) {
    panel.innerHTML = head + `<div class="state state-err" role="alert"><strong>${esc(t('Jadwal gagal dimuat.'))}</strong>${esc(friendlyError(sc.err))}<br><button class="btn btn-ghost btn-sm" type="button" id="sch-retry" style="margin-top:.6rem">${esc(t('Coba lagi'))}</button></div>`;
    return;
  }
  if (!sc.list) {
    panel.innerHTML = head + `<div class="state" aria-live="polite"><span class="spinner" aria-hidden="true"></span>${esc(t('Memuat jadwal...'))}</div>`;
    return;
  }
  const groups = byDate(sc.list);
  const today = tokyoToday();

  // kalender: 6 minggu x 7 hari mulai hari Minggu sebelum tanggal 1
  const first = sc.month + '-01';
  const start = addDays(first, -dow(first));
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const weeks = [];
  for (let w = 0; w < 6; w++) weeks.push(days.slice(w * 7, w * 7 + 7));
  const focusDate = monthOf(sc.sel) === sc.month ? sc.sel : first;
  const cell = (d) => {
    const items = groups.get(d) || [];
    const out = monthOf(d) !== sc.month;
    const label = [fdate(d), items.length ? `${groupsText(items.length)}, ${paxText(sumPax(items))}` : t('belum ada jadwal')].join(' · ');
    return `<td><button type="button" class="cal-day${out ? ' out' : ''}${d === today ? ' today' : ''}${d === sc.sel ? ' sel' : ''}${items.length ? ' has' : ''}"
      data-date="${d}" tabindex="${d === focusDate ? 0 : -1}" aria-pressed="${d === sc.sel}" ${d === today ? 'aria-current="date"' : ''} aria-label="${esc(label)}">
      <span class="cal-num" aria-hidden="true">${Number(d.slice(8))}</span>
      ${items.length ? `<span class="cal-evs" aria-hidden="true">${items.slice(0, 2).map((x) => `<span class="cal-ev">${esc(x.guestName)} · ${esc(String(x.pax))}</span>`).join('')}${items.length > 2 ? `<span class="cal-more">${esc(t('+{n} lagi', { n: items.length - 2 }))}</span>` : ''}</span>
        <span class="cal-count" aria-hidden="true">${esc(groupsText(items.length)).replace(String(items.length), `<b>${items.length}</b><span class="cal-unit">`)}</span></span>` : ''}
    </button></td>`;
  };

  // daftar tanggal terpilih
  const selItems = groups.get(sc.sel) || [];
  const day = `<h3 tabindex="-1">${esc(fdate(sc.sel))}</h3>
    ${selItems.length
      ? `<p class="sch-sum"><b>${esc(groupsText(selItems.length))}</b> · <b>${esc(paxText(sumPax(selItems)))}</b></p><ul class="sch-entries">${selItems.map(entryHTML).join('')}</ul>`
      : `<p class="sch-empty">${esc(t('Belum ada jadwal di tanggal ini.'))}</p>`}
    <button class="btn btn-ghost" type="button" data-sch-add-on="${sc.sel}">${esc(t('Tambah jadwal di tanggal ini'))}</button>`;

  // rekap bulan: satu baris per tanggal (jumlah grup dan tamu), tanpa mengulang daftar tamu di atas.
  // Tanggal terdekat (hari ini ke depan) dulu, tanggal yang sudah lewat di akhir.
  const inMonth = [...groups.entries()].filter(([d]) => monthOf(d) === sc.month);
  const upcoming = inMonth.filter(([d]) => d >= today), past = inMonth.filter(([d]) => d < today);
  const recapRow = ([d, arr]) => `<li class="sch-rrow${d === sc.sel ? ' is-sel' : ''}" data-group="${d}">
      <button type="button" class="sch-date-btn" data-sch-pick="${d}" ${d === sc.sel ? 'aria-current="date"' : ''}>${esc(fdate(d))}</button>
      <span class="sch-rnum">${esc(groupsText(arr.length))} · ${esc(paxText(sumPax(arr)))}</span></li>`;
  const total = inMonth.reduce((a, [, arr]) => a + arr.length, 0);
  const totalPax = inMonth.reduce((a, [, arr]) => a + sumPax(arr), 0);
  const monthList = inMonth.length
    ? `<ul class="sch-recap">${upcoming.map(recapRow).join('')}</ul>` + (past.length
      ? `<details class="sch-past"${upcoming.length ? '' : ' open'}><summary>${esc(t('Sudah lewat ({n} tanggal)', { n: past.length }))}</summary><ul class="sch-recap">${past.map(recapRow).join('')}</ul></details>` : '')
      + `<p class="sch-total">${esc(t('Total bulan ini'))}: <b>${esc(groupsText(total))} · ${esc(paxText(totalPax))}</b></p>`
    : `<p class="sch-empty">${esc(t('Belum ada jadwal di bulan ini.'))}</p>`;

  panel.innerHTML = head + `<div class="sch-layout">
    <section class="card cal" aria-labelledby="cal-title">
      <div class="cal-head">
        <h3 id="cal-title" aria-live="polite">${esc(monthTitle(sc.month))}</h3>
        <div class="cal-nav">
          <button class="btn btn-ghost btn-sm" type="button" id="cal-today">${esc(t('Hari ini'))}</button>
          <button class="btn btn-ghost btn-sm cal-arrow" type="button" id="cal-prev" aria-label="${esc(t('Bulan sebelumnya'))}"><span aria-hidden="true">‹</span></button>
          <button class="btn btn-ghost btn-sm cal-arrow" type="button" id="cal-next" aria-label="${esc(t('Bulan berikutnya'))}"><span aria-hidden="true">›</span></button>
        </div>
      </div>
      <table class="cal-grid" aria-labelledby="cal-title">
        <thead><tr>${weekdayNames().map((w, i) => `<th scope="col" class="${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${esc(w)}</th>`).join('')}</tr></thead>
        <tbody>${weeks.map((wk) => `<tr>${wk.map(cell).join('')}</tr>`).join('')}</tbody>
      </table>
      <p class="hint cal-help">${esc(t('Panah keyboard memindah tanggal. Page Up dan Page Down mengganti bulan.'))}</p>
    </section>
    <div class="sch-side">
      <section class="card sch-day" id="sch-day" aria-live="polite">${day}</section>
      <section class="card sch-month" aria-labelledby="sch-month-h">
        <h3 id="sch-month-h">${esc(t('Rekap {m}', { m: monthTitle(sc.month) }))}</h3>
        ${monthList}
      </section>
    </div>
  </div>`;
}

function selectDate(d, focus = false) {
  S.sch.sel = d;
  S.sch.month = monthOf(d);
  renderSchedule();
  if (focus) $(`#panel-schedule .cal-day[data-date="${d}"]`)?.focus();
}

const panelSchedule = $('#panel-schedule');
panelSchedule.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !S.sch) return;
  if (b.id === 'sch-retry') loadSchedules();
  else if (b.id === 'sch-add') openSchForm({ date: S.sch.sel });
  else if (b.dataset.schAddOn) openSchForm({ date: b.dataset.schAddOn });
  else if (b.dataset.schEdit) openSchForm({ id: b.dataset.schEdit });
  else if (b.dataset.schPick) { selectDate(b.dataset.schPick); $('#sch-day h3')?.focus(); $('#sch-day')?.scrollIntoView({ block: 'start' }); }
  else if (b.dataset.date) {
    selectDate(b.dataset.date, true);
    // layar satu kolom: daftar tamu tanggal terpilih ada di atas kalender, tampilkan tanpa memindah fokus
    if (matchMedia('(max-width: 959px)').matches) $('#sch-day')?.scrollIntoView({ block: 'start' });
  }
  else if (b.id === 'cal-prev' || b.id === 'cal-next') {
    S.sch.month = addMonths(S.sch.month, b.id === 'cal-prev' ? -1 : 1);
    renderSchedule();
    $('#' + b.id)?.focus();
  } else if (b.id === 'cal-today') selectDate(tokyoToday(), true);
});
panelSchedule.addEventListener('keydown', (e) => {
  const b = e.target.closest('.cal-day');
  if (!b) return;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  let d = null;
  if (step) d = addDays(b.dataset.date, step);
  else if (e.key === 'Home') d = addDays(b.dataset.date, -dow(b.dataset.date));
  else if (e.key === 'End') d = addDays(b.dataset.date, 6 - dow(b.dataset.date));
  else if (e.key === 'PageUp' || e.key === 'PageDown') {
    const [y, m, dd] = parts(b.dataset.date), k = e.key === 'PageUp' ? -1 : 1;
    const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
    d = ymd(y, m + k, Math.min(dd, last));
  }
  if (!d) return;
  e.preventDefault();
  selectDate(d, true);
});

/* ---------- formulir jadwal ---------- */
const SCH_ERR = { date: 'sch-date', guestName: 'sch-name', pax: 'sch-pax', phone: 'sch-phone' };
function schFormTexts() {
  const f = S.sch?.form;
  if (!f) return;
  $('#sch-title').textContent = f.id ? t('Ubah jadwal') : t('Tambah jadwal');
  $('#sch-save').textContent = f.dupOk ? t('Tetap simpan') : f.id ? t('Simpan perubahan') : t('Simpan jadwal');
  if (f.dup) {
    $('#sch-dup').innerHTML = `<strong>${esc(t('Kemungkinan data ganda'))}</strong>${esc(t('{name} dengan No. HP {phone} sudah ada di jadwal {date}. Periksa lagi. Tekan Tetap simpan bila ini memang jadwal lain.', { name: f.dup.guestName, phone: f.dup.phone, date: fdate(f.dup.date, false) }))}`;
  }
}
function openSchForm({ date, id }) {
  const x = id ? S.sch.list.find((s) => s.id === id) : null;
  if (id && !x) return;
  S.sch.form = { id: x?.id || null, base: x, dup: null, dupOk: false };
  $('#sch-date').value = x?.date || date || S.sch.sel;
  $('#sch-name').value = x?.guestName || '';
  $('#sch-pax').value = x ? String(x.pax) : '';
  $('#sch-phone').value = x?.phone || '';
  for (const k of Object.keys(SCH_ERR)) markSchErr(k, false);
  $('#sch-dup').hidden = true;
  const admin = isAdmin();
  $('#sch-assign-box').hidden = !admin;
  $('#sch-self-note').hidden = admin || !!x;
  if (admin) {
    const opts = [...S.sch.staff];
    const keep = x?.assignedUid || S.user.uid;
    if (!opts.some((p) => p.uid === keep)) opts.unshift({ uid: keep, name: x?.assignedName || S.profile.name || S.user.email });
    $('#sch-assign').innerHTML = opts.map((p) => `<option value="${esc(p.uid)}">${esc(p.name || p.email)}${p.uid === S.user.uid ? ' ' + esc(t('(kamu)')) : ''}</option>`).join('');
    $('#sch-assign').value = keep;
  }
  $('#sch-del').hidden = !(admin && x);
  schFormTexts();
  $('#sch-dlg').showModal();
  (x ? $('#sch-name') : $('#sch-date').value ? $('#sch-name') : $('#sch-date')).focus();
}
function markSchErr(k, on) {
  const el = $('#' + SCH_ERR[k]);
  el.setAttribute('aria-invalid', String(!!on));
  $('#' + SCH_ERR[k] + '-err').hidden = !on;
}
function readSchForm() {
  const paxRaw = $('#sch-pax').value.trim();
  return {
    date: $('#sch-date').value,
    guestName: $('#sch-name').value.trim().replace(/\s+/g, ' '),
    pax: /^\d+$/.test(paxRaw) ? Number(paxRaw) : NaN,
    phone: $('#sch-phone').value.trim()
  };
}
$('#sch-form').addEventListener('input', (e) => {
  const f = S.sch?.form;
  if (!f) return;
  // isian berubah: peringatan data ganda lama tidak berlaku lagi
  if (f.dup || f.dupOk) { f.dup = null; f.dupOk = false; $('#sch-dup').hidden = true; schFormTexts(); }
  const k = Object.keys(SCH_ERR).find((key) => SCH_ERR[key] === e.target.id);
  if (k && e.target.getAttribute('aria-invalid') === 'true') markSchErr(k, scheduleProblems(readSchForm()).includes(k));
});
$('#sch-cancel').addEventListener('click', () => $('#sch-dlg').close());
$('#sch-dlg').addEventListener('close', () => { if (S.sch) S.sch.form = null; });
$('#sch-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = S.sch?.form;
  if (!f) return;
  const v = readSchForm();
  const bad = scheduleProblems(v);
  for (const k of Object.keys(SCH_ERR)) markSchErr(k, bad.includes(k));
  if (bad.length) { $('#' + SCH_ERR[bad[0]]).focus(); return; }
  // tanggal, nama, dan No. HP sama = kemungkinan data ganda (tanggal sama saja tetap boleh)
  const dup = S.sch.list.find((s) => s.id !== f.id && s.date === v.date && normName(s.guestName) === normName(v.guestName) && normPhone(s.phone) === normPhone(v.phone));
  if (dup && !f.dupOk) {
    f.dup = dup; f.dupOk = true;
    $('#sch-dup').hidden = false;
    schFormTexts();
    $('#sch-dup').focus?.();
    return;
  }
  const now = Date.now(), base = f.base;
  let assignedUid, assignedName;
  if (isAdmin()) {
    assignedUid = $('#sch-assign').value;
    const p = S.sch.staff.find((s) => s.uid === assignedUid);
    assignedName = p ? (p.name || p.email) : (base?.assignedUid === assignedUid ? base.assignedName : S.profile.name || S.user.email);
  } else {
    assignedUid = base ? base.assignedUid : S.user.uid;
    assignedName = base ? base.assignedName : (S.profile.name || S.user.email);
  }
  const doc = {
    id: f.id || undefined, ...v, assignedUid, assignedName: String(assignedName || '').slice(0, 80),
    createdBy: base?.createdBy || S.user.uid, createdAt: base?.createdAt || now, updatedBy: S.user.uid, updatedAt: now
  };
  if (!doc.id) delete doc.id;
  const btn = $('#sch-save');
  btn.disabled = true;
  btn.textContent = t('Menyimpan...');
  try {
    const id = await api.saveSchedule(doc);
    const saved = { ...doc, id };
    const i = S.sch.list.findIndex((s) => s.id === id);
    if (i >= 0) S.sch.list[i] = saved; else S.sch.list.push(saved);
    // staf biasa: jadwal yang tidak lagi ditugaskan kepadanya tidak ditampilkan
    if (!isAdmin()) S.sch.list = S.sch.list.filter((s) => s.assignedUid === S.user.uid);
    $('#sch-dlg').close();
    selectDate(v.date, true);
    toast(f.id ? t('Jadwal diperbarui.') : t('Jadwal disimpan untuk {d}.', { d: fdate(v.date, false) }));
  } catch (err) {
    toast(t('Jadwal gagal disimpan: {msg}', { msg: friendlyError(err) }), 'err', { key: 'sch-fail' });
  } finally {
    btn.disabled = false;
    schFormTexts();
  }
});
$('#sch-del').addEventListener('click', async () => {
  const f = S.sch?.form;
  if (!f?.id) return;
  const name = f.base.guestName;
  $('#sch-dlg').close();
  if (!(await confirmDlg(t('Hapus jadwal ini?'), t('Jadwal {name} pada {d} dihapus dan tidak bisa dikembalikan.', { name, d: fdate(f.base.date, false) })))) return;
  try {
    await api.deleteSchedule(f.id);
    S.sch.list = S.sch.list.filter((s) => s.id !== f.id);
    renderSchedule();
    toast(t('Jadwal dihapus.'));
  } catch (err) { toast(t('Gagal menghapus: {msg}', { msg: friendlyError(err) }), 'err'); }
});

/* =================================================================== FOTO */
// Editor foto pindah ke Photo Studio (photo-studio.html). Tab ini hanya pintu masuknya.
function renderPhotoPanel() {
  $('#panel-photo').innerHTML = `
    <div class="card-head"><h2>${esc(t('Edit Foto Tamu'))}</h2></div>
    <div class="card photo-start">
      <h3>${esc(t('Pilih foto untuk mulai mengedit'))}</h3>
      <p class="hint">${esc(t('Atur cahaya dan warna, potong, lalu simpan satu foto atau semua sekaligus. Foto diproses di perangkat ini dan tidak diunggah.'))}</p>
      <a class="btn" href="photo-studio.html">${esc(t('Buka editor foto'))}</a>
    </div>`;
}

/* ============================================================ GANTI BAHASA */
/* Semua isi digambar ulang dari data di memori (S). Isian yang sedang diketik, pilihan, dan file yang sudah dipilih
   dipertahankan lewat keepInputs; formulir jadwal ada di dialog statis sehingga isinya tidak tersentuh. */
onLangChange(() => {
  renderBanner();
  if (S.loginErr) showLoginError(S.loginErr);
  const lb = $('#login-btn');
  if (lb && !lb.disabled) lb.textContent = t('Masuk');
  if (!S.profile) return;
  renderUserBox();
  if (!S.tabs.length) { renderNoAccess(); return; }
  const tabFocus = document.activeElement?.closest?.('#tablist [role=tab]')?.dataset.tab;
  renderTabs();
  if (tabFocus) $('#tab-' + tabFocus)?.focus();
  const p = $('#panel-' + S.tab);
  if (S.tab === 'report' && S.report) keepInputs(p, renderReport);
  else if (S.tab === 'history') keepInputs(p, () => renderHistory($('#hist-q')?.value ?? S.historyQ));
  else if (S.tab === 'schedule' && S.sch) keepInputs(p, renderSchedule);
  else if (S.tab === 'photo') renderPhotoPanel();
  if (S.sch?.form) schFormTexts();
});

// untuk pengujian otomatis
window.__staff = { S, kasInfo, calc };
