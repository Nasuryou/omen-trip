// Lapisan data untuk staff.html dan admin.html.
// Dua implementasi dengan antarmuka yang sama:
//  - Firebase (Auth + Firestore + Storage): dipakai kalau firebase-config.js sudah diisi
//  - Demo lokal (localStorage): hanya aktif di localhost kalau Firebase belum diisi, untuk uji coba tampilan
import { FIREBASE_CONFIG, IS_CONFIGURED } from './firebase-config.js?v=20261206a';
import { tx } from './i18n.js?v=20261206a';

const host = location.hostname;
const LOCAL = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
export const MODE = IS_CONFIGURED ? 'firebase' : (LOCAL ? 'demo' : 'none');
export const DEMO_DB_KEY = 'omen_demo_db_v1';

const ERR = {
  'auth/invalid-credential': 'Email atau password salah.',
  'auth/wrong-password': 'Email atau password salah.',
  'auth/user-not-found': 'Email atau password salah.',
  'auth/invalid-email': 'Format email tidak valid.',
  'auth/user-disabled': 'Akun ini dinonaktifkan. Hubungi admin.',
  'auth/too-many-requests': 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.',
  'auth/network-request-failed': 'Tidak ada koneksi internet. Periksa jaringan lalu coba lagi.',
  'auth/email-already-in-use': 'Email ini sudah terdaftar.',
  'auth/weak-password': 'Password terlalu lemah (minimal 8 karakter).',
  'permission-denied': 'Akun ini tidak punya izin untuk tindakan tersebut.',
  'unavailable': 'Server tidak bisa dihubungi. Periksa koneksi internet.',
  'storage/unauthorized': 'Akun ini tidak punya izin mengunggah file.',
  'storage/quota-exceeded': 'Kuota penyimpanan Firebase penuh.',
  'invalid-argument': 'Data belum lengkap atau formatnya salah. Periksa isian lalu coba lagi.'
};
export function friendlyError(e) {
  const code = (e && e.code) || '';
  const short = code.includes('/') ? code : code.replace(/^firestore\//, '');
  return tx(ERR[code] || ERR[short] || (e && e.message) || 'Terjadi kesalahan. Coba lagi.');
}

/* Jadwal tamu. Disimpan di koleksi sendiri ('schedules'), terpisah dari konfigurasi website publik.
   Aturan yang sama dicek di sini (demo dan sebelum kirim) dan di firestore.rules (server).
   Mengembalikan daftar kolom yang salah: date, guestName, pax, phone. */
export const SCHEDULE_FIELDS = ['date', 'guestName', 'pax', 'phone', 'assignedUid', 'assignedName', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'];
export function scheduleProblems(d) {
  const bad = [];
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.date || '');
  const real = m && (() => { const x = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return x.getUTCFullYear() === +m[1] && x.getUTCMonth() === +m[2] - 1 && x.getUTCDate() === +m[3]; })();
  if (!real) bad.push('date');
  if (typeof d.guestName !== 'string' || !d.guestName.trim() || d.guestName.length > 80) bad.push('guestName');
  if (!Number.isInteger(d.pax) || d.pax < 1 || d.pax > 999) bad.push('pax');
  if (typeof d.phone !== 'string' || !/^\+?[0-9 ()-]{6,24}$/.test(d.phone) || d.phone.replace(/\D/g, '').length < 6) bad.push('phone');
  return bad;
}
/* Laporan uang: tanggal wajib (YYYY-MM-DD), jumlah tamu boleh kosong, kalau diisi bilangan bulat 1-9999.
   Dicek di staff.js sebelum simpan/cetak/CSV/WhatsApp, di sini sebelum kirim, dan di firestore.rules. */
export function paxProblem(v) {
  const s = v == null ? '' : String(v).trim();
  if (s === '') return null;
  if (!/^-?\d+$/.test(s)) return 'whole';
  const n = Number(s);
  return n < 1 ? 'min' : n > 9999 ? 'max' : null;
}
export function reportProblems(r) {
  const bad = [];
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.date || '');
  const real = m && (() => { const x = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return x.getUTCMonth() === +m[2] - 1 && x.getUTCDate() === +m[3]; })();
  if (!real) bad.push('date');
  if (paxProblem(r.pax) || (r.pax !== '' && r.pax != null && !Number.isInteger(r.pax))) bad.push('pax');
  return bad;
}
const invalidArg = () => Object.assign(new Error('invalid-argument'), { code: 'invalid-argument' });
const denied = () => Object.assign(new Error('permission-denied'), { code: 'permission-denied' });

/* ------------------------------------------------------------------ FIREBASE */
async function buildFirebase() {
  const V = '10.14.1';
  const base = `https://www.gstatic.com/firebasejs/${V}/`;
  const [appM, A, F, S] = await Promise.all([
    import(base + 'firebase-app.js'),
    import(base + 'firebase-auth.js'),
    import(base + 'firebase-firestore.js'),
    import(base + 'firebase-storage.js')
  ]);
  const app = appM.initializeApp(FIREBASE_CONFIG);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const st = S.getStorage(app);
  const clean = (o) => JSON.parse(JSON.stringify(o));

  return {
    mode: 'firebase',
    onAuth(cb) {
      return A.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: u.email } : null));
    },
    signIn: (email, pw) => A.signInWithEmailAndPassword(auth, email, pw),
    signOut: () => A.signOut(auth),
    resetPassword: (email) => A.sendPasswordResetEmail(auth, email),

    async getProfile(uid) {
      const s = await F.getDoc(F.doc(db, 'users', uid));
      return s.exists() ? { uid, ...s.data() } : null;
    },
    async listProfiles() {
      const s = await F.getDocs(F.collection(db, 'users'));
      return s.docs.map((d) => ({ uid: d.id, ...d.data() }));
    },
    // Membuat akun lewat aplikasi Firebase kedua supaya admin tidak ikut ter-logout.
    async createGuide({ email, password, name, perms }) {
      const app2 = appM.initializeApp(FIREBASE_CONFIG, 'secondary-' + Date.now());
      try {
        const a2 = A.getAuth(app2);
        const cred = await A.createUserWithEmailAndPassword(a2, email, password);
        await A.signOut(a2);
        const profile = { name, email, role: 'guide', perms, active: true, createdAt: Date.now() };
        await F.setDoc(F.doc(db, 'users', cred.user.uid), profile);
        return { uid: cred.user.uid, ...profile };
      } finally {
        appM.deleteApp(app2).catch(() => {});
      }
    },
    updateProfile: (uid, patch) => F.updateDoc(F.doc(db, 'users', uid), clean(patch)),

    async getSite() {
      const s = await F.getDoc(F.doc(db, 'site', 'config'));
      if (!s.exists()) return {};
      try { return JSON.parse(s.data().json || '{}'); } catch { return {}; }
    },
    saveSite: (cfg) => F.setDoc(F.doc(db, 'site', 'config'), { json: JSON.stringify(cfg), updatedAt: Date.now() }),

    async saveReport(r) {
      const { id, ...data } = clean(r);
      if (reportProblems(data).length) throw invalidArg();
      data.updatedAt = Date.now();
      if (id) { await F.updateDoc(F.doc(db, 'reports', id), data); return id; }
      data.createdAt = Date.now();
      const ref = await F.addDoc(F.collection(db, 'reports'), data);
      return ref.id;
    },
    async getReport(id) {
      const s = await F.getDoc(F.doc(db, 'reports', id));
      return s.exists() ? { id, ...s.data() } : null;
    },
    async listReports({ ownerUid } = {}) {
      const q = ownerUid
        ? F.query(F.collection(db, 'reports'), F.where('ownerUid', '==', ownerUid))
        : F.query(F.collection(db, 'reports'), F.orderBy('updatedAt', 'desc'), F.limit(300));
      const s = await F.getDocs(q);
      return s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    },
    deleteReport: (id) => F.deleteDoc(F.doc(db, 'reports', id)),

    // Staf hanya boleh membaca jadwal yang ditugaskan kepadanya (rules menolak kueri lain); admin membaca semua.
    async listSchedules({ assignedUid } = {}) {
      const col = F.collection(db, 'schedules');
      const s = await F.getDocs(assignedUid ? F.query(col, F.where('assignedUid', '==', assignedUid)) : col);
      return s.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async saveSchedule(x) {
      const { id, ...data } = clean(x);
      if (scheduleProblems(data).length) throw Object.assign(new Error('invalid-argument'), { code: 'invalid-argument' });
      if (id) { await F.setDoc(F.doc(db, 'schedules', id), data); return id; }
      return (await F.addDoc(F.collection(db, 'schedules'), data)).id;
    },
    deleteSchedule: (id) => F.deleteDoc(F.doc(db, 'schedules', id)),

    async uploadImage(path, blob) {
      const r = S.ref(st, path);
      await S.uploadBytes(r, blob, { contentType: blob.type || 'image/jpeg' });
      return { path, url: await S.getDownloadURL(r) };
    }
  };
}

/* ---------------------------------------------------------------------- DEMO */
function buildDemo() {
  const listeners = [];
  const loadDb = () => {
    try {
      const d = JSON.parse(localStorage.getItem(DEMO_DB_KEY));
      if (d && d.users) return migrate(d);
    } catch { /* abaikan, buat baru */ }
    const d = {
      users: {
        'demo-admin': { name: 'Admin Demo', email: 'admin@demo.local', password: 'demo1234', role: 'admin', perms: { report: true, photo: true }, active: true },
        'demo-guide-a': { name: 'Tour Guide A (laporan saja)', email: 'guide-a@demo.local', password: 'demo1234', role: 'guide', perms: { report: true, photo: false }, active: true },
        'demo-guide-b': { name: 'Tour Guide B (laporan + foto)', email: 'guide-b@demo.local', password: 'demo1234', role: 'guide', perms: { report: true, photo: true }, active: true }
      },
      reports: {}, site: {}, schedules: {}, v: 2
    };
    d.users['demo-admin'].perms.schedule = true;
    d.users['demo-guide-b'].perms.schedule = true;
    saveDb(d);
    return d;
  };
  /* Database demo lama (sebelum fitur Jadwal): tambahkan tempat jadwal, dan izin Jadwal untuk akun contoh
     Admin dan Guide B. Guide A tetap tanpa izin supaya bisa dipakai menguji akses yang ditolak. */
  const migrate = (d) => {
    if (d.v >= 2) return d;
    d.schedules ||= {};
    for (const id of ['demo-admin', 'demo-guide-b']) if (d.users[id] && d.users[id].perms && d.users[id].perms.schedule === undefined) d.users[id].perms.schedule = true;
    d.v = 2;
    saveDb(d);
    return d;
  };
  const saveDb = (d) => {
    try { localStorage.setItem(DEMO_DB_KEY, JSON.stringify(d)); }
    catch { throw new Error('Penyimpanan demo penuh. Hapus beberapa laporan atau foto struk lalu coba lagi.'); }
  };
  const current = () => {
    const uid = sessionStorage.getItem('omen_demo_uid');
    const u = uid && loadDb().users[uid];
    return u ? { uid, email: u.email } : null;
  };
  const notify = () => listeners.forEach((cb) => cb(current()));
  const me = () => { const c = current(); const u = c && loadDb().users[c.uid]; if (!u || u.active === false) throw denied(); return { uid: c.uid, ...u }; };
  const isAdm = (u) => u.role === 'admin';
  const canSch = (u) => isAdm(u) || u.perms?.schedule === true;
  const pub = (uid, u) => { const { password, ...rest } = u; return { uid, ...rest }; };
  const authErr = (code) => Object.assign(new Error(code), { code });
  const blobToDataUrl = (blob) => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });

  return {
    mode: 'demo',
    onAuth(cb) { listeners.push(cb); setTimeout(() => cb(current()), 0); return () => listeners.splice(listeners.indexOf(cb), 1); },
    async signIn(email, pw) {
      const d = loadDb();
      const hit = Object.entries(d.users).find(([, u]) => u.email === String(email).trim().toLowerCase() && u.password === pw);
      if (!hit) throw authErr('auth/invalid-credential');
      sessionStorage.setItem('omen_demo_uid', hit[0]);
      notify();
    },
    async signOut() { sessionStorage.removeItem('omen_demo_uid'); notify(); },
    async resetPassword() { throw new Error('Reset password lewat email hanya tersedia setelah Firebase dikonfigurasi.'); },

    async getProfile(uid) { const u = loadDb().users[uid]; return u ? pub(uid, u) : null; },
    async listProfiles() { return Object.entries(loadDb().users).map(([uid, u]) => pub(uid, u)); },
    async createGuide({ email, password, name, perms }) {
      const d = loadDb();
      const mail = email.trim().toLowerCase();
      if (Object.values(d.users).some((u) => u.email === mail)) throw authErr('auth/email-already-in-use');
      if (password.length < 8) throw authErr('auth/weak-password');
      const uid = 'demo-' + Math.random().toString(36).slice(2, 10);
      d.users[uid] = { name, email: mail, password, role: 'guide', perms, active: true, createdAt: Date.now() };
      saveDb(d);
      return pub(uid, d.users[uid]);
    },
    async updateProfile(uid, patch) {
      const d = loadDb();
      if (!d.users[uid]) throw new Error('Akun tidak ditemukan.');
      Object.assign(d.users[uid], patch);
      saveDb(d);
      notify();
    },

    async getSite() { return loadDb().site || {}; },
    async saveSite(cfg) { const d = loadDb(); d.site = cfg; saveDb(d); },

    async saveReport(r) {
      const d = loadDb();
      const { id, ...data } = JSON.parse(JSON.stringify(r));
      if (reportProblems(data).length) throw invalidArg();
      data.updatedAt = Date.now();
      const rid = id || 'rep-' + Date.now().toString(36);
      if (!id) data.createdAt = Date.now();
      d.reports[rid] = { ...(d.reports[rid] || {}), ...data };
      saveDb(d);
      return rid;
    },
    async getReport(id) { const r = loadDb().reports[id]; return r ? { id, ...r } : null; },
    async listReports({ ownerUid } = {}) {
      return Object.entries(loadDb().reports)
        .map(([id, r]) => ({ id, ...r }))
        .filter((r) => !ownerUid || r.ownerUid === ownerUid)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    },
    async deleteReport(id) { const d = loadDb(); delete d.reports[id]; saveDb(d); },

    // Demo meniru firestore.rules supaya akses bisa diuji tanpa server.
    async listSchedules({ assignedUid } = {}) {
      const u = me();
      if (!canSch(u) || (!isAdm(u) && assignedUid !== u.uid)) throw denied();
      return Object.entries(loadDb().schedules || {}).map(([id, x]) => ({ id, ...x }))
        .filter((x) => !assignedUid || x.assignedUid === assignedUid);
    },
    async saveSchedule(x) {
      const u = me(), d = loadDb();
      d.schedules ||= {};
      const { id, ...data } = JSON.parse(JSON.stringify(x));
      if (scheduleProblems(data).length || Object.keys(data).some((k) => !SCHEDULE_FIELDS.includes(k))) throw Object.assign(new Error('invalid-argument'), { code: 'invalid-argument' });
      if (!canSch(u) || data.updatedBy !== u.uid) throw denied();
      if (id) {
        const old = d.schedules[id];
        if (!old) throw denied();
        if (data.createdBy !== old.createdBy || data.createdAt !== old.createdAt) throw denied();
        if (!isAdm(u) && (old.assignedUid !== u.uid || data.assignedUid !== old.assignedUid || data.assignedName !== old.assignedName)) throw denied();
        d.schedules[id] = data;
        saveDb(d);
        return id;
      }
      if (data.createdBy !== u.uid || (!isAdm(u) && data.assignedUid !== u.uid)) throw denied();
      const nid = 'sch-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      d.schedules[nid] = data;
      saveDb(d);
      return nid;
    },
    async deleteSchedule(id) { const u = me(); if (!isAdm(u)) throw denied(); const d = loadDb(); delete d.schedules[id]; saveDb(d); },

    async uploadImage(path, blob) { return { path, url: await blobToDataUrl(blob) }; }
  };
}

/* --------------------------------------------------------------------- NONE */
function buildNone(reason) {
  const fail = async () => { throw new Error(reason); };
  return {
    mode: 'none', reason,
    onAuth(cb) { setTimeout(() => cb(null), 0); return () => {}; },
    signIn: fail, signOut: async () => {}, resetPassword: fail, getProfile: fail, listProfiles: fail,
    createGuide: fail, updateProfile: fail, getSite: async () => ({}), saveSite: fail, saveReport: fail,
    getReport: fail, listReports: fail, deleteReport: fail, uploadImage: fail,
    listSchedules: fail, saveSchedule: fail, deleteSchedule: fail
  };
}

let api;
try {
  if (MODE === 'firebase') api = await buildFirebase();
  else if (MODE === 'demo') api = buildDemo();
  else api = buildNone('Firebase belum dikonfigurasi. Isi firebase-config.js (lihat STAFF-SETUP.md).');
} catch (e) {
  api = buildNone('Gagal memuat Firebase. Periksa koneksi internet lalu muat ulang halaman.');
}
export { api };
