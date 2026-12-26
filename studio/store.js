// Penyimpanan lokal di browser ini: preset buatan sendiri (localStorage) dan LUT impor (IndexedDB, karena bisa beberapa MB).
// Tidak ada yang dikirim ke server.
const PRESET_KEY = 'omen_studio_presets_v1';
const DB = 'omen-studio', STORE = 'luts';

export function loadUserPresets() {
  try { const a = JSON.parse(localStorage.getItem(PRESET_KEY)); return Array.isArray(a) ? a : []; } catch { return []; }
}
export function saveUserPresets(list) {
  try { localStorage.setItem(PRESET_KEY, JSON.stringify(list)); return true; } catch { return false; }
}

function open() {
  return new Promise((res, rej) => {
    if (!('indexedDB' in self)) { rej(new Error('Browser ini tidak menyediakan IndexedDB.')); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error('IndexedDB gagal dibuka.'));
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), st = t.objectStore(STORE);
    let out;
    Promise.resolve(fn(st)).then((v) => { out = v; });
    t.oncomplete = () => { db.close(); res(out); };
    t.onerror = () => { db.close(); rej(t.error); };
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export const putLut = (rec) => tx('readwrite', (st) => req(st.put(rec)));
export const listLuts = () => tx('readonly', (st) => req(st.getAll())).catch(() => []);
export const deleteLut = (id) => tx('readwrite', (st) => req(st.delete(id)));
