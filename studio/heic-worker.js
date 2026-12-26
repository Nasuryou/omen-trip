/* Decoder HEIC/HEIF cadangan (libheif, LGPL-3.0, lihat vendor/libheif/README.md).
   Berjalan di worker supaya halaman tidak membeku saat foto besar dibuka.
   Masuk: { id, buf: ArrayBuffer }. Keluar: { id, w, h, data: ArrayBuffer RGBA } atau { id, error }.
   Rotasi dan cermin yang disimpan di dalam HEIF (kotak irot/imir) sudah diterapkan oleh libheif. */
let lib = null;

async function load() {
  if (!lib) {
    const v = new URL(self.location.href).searchParams.get('v') || '';
    importScripts('vendor/libheif/libheif.js' + (v ? '?v=' + v : ''));
    lib = await self.libheif({ locateFile: (p) => new URL('vendor/libheif/' + p + (v ? '?v=' + v : ''), self.location.href).href });
  }
  return lib;
}

self.onmessage = async (e) => {
  const { id, buf } = e.data;
  let images = [];
  try {
    const L = await load();
    images = new L.HeifDecoder().decode(new Uint8Array(buf));
    if (!images || !images.length) throw new Error('isi file HEIF tidak terbaca');
    const im = images.find((x) => x.is_primary && x.is_primary()) || images[0];
    const w = im.get_width(), h = im.get_height();
    if (!w || !h) throw new Error('ukuran foto tidak terbaca');
    const out = await new Promise((res) => im.display({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }, res));
    if (!out) throw new Error('data foto rusak');
    self.postMessage({ id, w, h, data: out.data.buffer }, [out.data.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  } finally {
    for (const x of images || []) { try { x.free && x.free(); } catch { /* sudah dilepas */ } }
  }
};
