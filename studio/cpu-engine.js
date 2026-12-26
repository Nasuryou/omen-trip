// Mesin CPU: antarmuka sama dengan GLEngine, pekerjaan berat di Web Worker.
let seq = 0;
export class CPUEngine {
  constructor(canvas) {
    this.kind = 'cpu';
    this.canvas = canvas;
    this.maxTex = 8192;
    this.luts = new Set();
    this.pending = new Map();
    this.worker = new Worker(new URL('./cpu-worker.js?v=20261206a', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      e.data.ok ? p.res(e.data) : p.rej(new Error(e.data.error));
    };
    this.worker.onerror = (e) => { for (const p of this.pending.values()) p.rej(new Error(e.message || 'Worker gagal')); this.pending.clear(); };
  }
  #call(msg, transfer = []) {
    const id = ++seq;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.worker.postMessage({ ...msg, id }, transfer); });
  }
  async loadSource(img) {
    let data = img;
    if (!(img instanceof ImageData)) {
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      data = ctx.getImageData(0, 0, c.width, c.height);
    }
    const key = 'src' + (++seq);
    await this.#call({ cmd: 'load', key, image: { width: data.width, height: data.height, data: data.data } });
    return { key, w: data.width, h: data.height };
  }
  freeSource(src) { if (src) this.#call({ cmd: 'free', key: src.key }).catch(() => {}); }
  setLut(key, lut) {
    if (this.luts.has(key)) return;
    this.luts.add(key);
    this.#call({ cmd: 'lut', key, lut: { size: lut.size, data: lut.data } }).catch(() => this.luts.delete(key));
  }
  hasLut(key) { return this.luts.has(key); }
  async renderPixels(src, job) {
    const r = await this.#call({ cmd: 'render', key: src.key, job: { ...job, lutKey: job.lutKey && this.luts.has(job.lutKey) ? job.lutKey : null } });
    return new ImageData(new Uint8ClampedArray(r.px.buffer), r.w, r.h);
  }
  async render(src, job) {
    const im = await this.renderPixels(src, job);
    if (this.canvas.width !== im.width || this.canvas.height !== im.height) { this.canvas.width = im.width; this.canvas.height = im.height; }
    this.canvas.getContext('2d').putImageData(im, 0, 0);
  }
}
