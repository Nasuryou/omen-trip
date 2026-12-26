// Worker untuk jalur CPU: menyimpan foto + LUT di memori worker, render tanpa membekukan tampilan.
import { prepareSource, renderPixels } from './cpu-pipeline.js?v=20261206a';
import { HSL_CENTERS } from './settings.js?v=20261206a';

const sources = new Map();
const luts = new Map();
self.onmessage = (e) => {
  const { id, cmd } = e.data;
  try {
    if (cmd === 'load') {
      sources.set(e.data.key, prepareSource(e.data.image));
      self.postMessage({ id, ok: true });
    } else if (cmd === 'free') {
      sources.delete(e.data.key);
      self.postMessage({ id, ok: true });
    } else if (cmd === 'lut') {
      luts.set(e.data.key, e.data.lut);
      self.postMessage({ id, ok: true });
    } else if (cmd === 'render') {
      const S = sources.get(e.data.key);
      if (!S) throw new Error('Foto belum dimuat di worker.');
      const job = e.data.job;
      const px = renderPixels(S, job, job.lutKey ? luts.get(job.lutKey) || null : null, HSL_CENTERS);
      self.postMessage({ id, ok: true, px, w: job.outW, h: job.outH }, [px.buffer]);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
