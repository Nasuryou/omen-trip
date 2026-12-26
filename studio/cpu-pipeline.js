// Jalur CPU (cadangan untuk perangkat tanpa WebGL2). Cermin dari MAIN_FRAG di shaders.js, langkah demi langkah.
// Dijalankan di Web Worker (cpu-worker.js) supaya tampilan tidak membeku.

const BLUR_FRACTION = { s: 0.0012, m: 0.006, l: 0.03 };
const LW = [0.2126, 0.7152, 0.0722];
const luma = (r, g, b) => r * LW[0] + g * LW[1] + b * LW[2];
const toLin = (c) => (c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c) => (c <= 0 ? 0 : c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const cl = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a, b, x) => { const t = cl((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// ---------- gambar float (RGB) dengan sampling bilinear seperti tekstur GPU (CLAMP_TO_EDGE, pusat texel)
function img(w, h, data) { return { w, h, data }; }
function sample(im, u, v, out) {
  const x = u * im.w - 0.5, y = v * im.h - 0.5;
  let x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const X0 = Math.min(im.w - 1, Math.max(0, x0)), X1 = Math.min(im.w - 1, Math.max(0, x0 + 1));
  const Y0 = Math.min(im.h - 1, Math.max(0, y0)), Y1 = Math.min(im.h - 1, Math.max(0, y0 + 1));
  const d = im.data, a = (Y0 * im.w + X0) * 3, b = (Y0 * im.w + X1) * 3, c = (Y1 * im.w + X0) * 3, e = (Y1 * im.w + X1) * 3;
  for (let k = 0; k < 3; k++) {
    out[k] = (d[a + k] * (1 - fx) + d[b + k] * fx) * (1 - fy) + (d[c + k] * (1 - fx) + d[e + k] * fx) * fy;
  }
  return out;
}
function half(im) {
  const w = Math.max(1, im.w >> 1), h = Math.max(1, im.h >> 1), o = new Float32Array(w * h * 3), tmp = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // sama dengan COPY_FRAG: rata-rata 4 titik di sekitar pusat texel baru
    const u = (x + 0.5) / w, v = (y + 0.5) / h, du = 0.5 / im.w, dv = 0.5 / im.h, i = (y * w + x) * 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      sample(im, u + sx * du, v + sy * dv, tmp);
      o[i] += tmp[0] * 0.25; o[i + 1] += tmp[1] * 0.25; o[i + 2] += tmp[2] * 0.25;
    }
  }
  return img(w, h, o);
}
function gauss1d(im, sigma, horiz) {
  const r = Math.ceil(sigma * 2.5), k = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) { const w = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(w); sum += w; }
  const o = new Float32Array(im.data.length), { w, h, data } = im;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a0 = 0, a1 = 0, a2 = 0;
    for (let i = -r; i <= r; i++) {
      const xx = horiz ? Math.min(w - 1, Math.max(0, x + i)) : x, yy = horiz ? y : Math.min(h - 1, Math.max(0, y + i));
      const j = (yy * w + xx) * 3, kw = k[i + r];
      a0 += data[j] * kw; a1 += data[j + 1] * kw; a2 += data[j + 2] * kw;
    }
    const j = (y * w + x) * 3; o[j] = a0 / sum; o[j + 1] = a1 / sum; o[j + 2] = a2 / sum;
  }
  return img(w, h, o);
}
function blur(im, sigma) {
  let cur = im, s = sigma;
  while (s > 6 && cur.w > 8 && cur.h > 8) { cur = half(cur); s /= 2; }
  s = Math.max(0.5, s);
  return gauss1d(gauss1d(cur, s, true), s, false);
}

/* imageData: ImageData atau {width,height,data(Uint8)}. */
export function prepareSource(imageData) {
  const { width: w, height: h, data } = imageData, f = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) { f[j] = data[i] / 255; f[j + 1] = data[i + 1] / 255; f[j + 2] = data[i + 2] / 255; }
  const src = img(w, h, f), short = Math.min(w, h);
  return { src, bs: blur(src, Math.max(0.8, short * BLUR_FRACTION.s)), bm: blur(src, short * BLUR_FRACTION.m), bl: blur(src, short * BLUR_FRACTION.l) };
}

function lutSample(lut, r, g, b, out) {
  const n = lut.size, d = lut.data, s = n - 1;
  const x = cl(r) * s, y = cl(g) * s, z = cl(b) * s;
  const x0 = Math.min(Math.floor(x), s - 1), y0 = Math.min(Math.floor(y), s - 1), z0 = Math.min(Math.floor(z), s - 1);
  const fx = x - x0, fy = y - y0, fz = z - z0;
  for (let k = 0; k < 3; k++) {
    const at = (xi, yi, zi) => d[((zi * n + yi) * n + xi) * 3 + k];
    const c00 = at(x0, y0, z0) * (1 - fx) + at(x0 + 1, y0, z0) * fx, c10 = at(x0, y0 + 1, z0) * (1 - fx) + at(x0 + 1, y0 + 1, z0) * fx;
    const c01 = at(x0, y0, z0 + 1) * (1 - fx) + at(x0 + 1, y0, z0 + 1) * fx, c11 = at(x0, y0 + 1, z0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1) * fx;
    out[k] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
  }
  return out;
}
function toneY(Y, hl, sh, wh, bk) {
  const d = 0.25 * hl * sstep(0.4, 1, Y) + 0.3 * sh * (1 - sstep(0, 0.6, Y)) + 0.18 * wh * sstep(0.65, 1, Y) + 0.12 * bk * (1 - sstep(0, 0.35, Y));
  return d > 0 ? Y + d * (1 - Y) : Y + d * Y;
}
function applyTone(c, Y2) {
  const Y = luma(c[0], c[1], c[2]);
  if (Y > 1e-4) { const k = Y2 / Y; c[0] *= k; c[1] *= k; c[2] *= k; } else { c[0] += Y2 - Y; c[1] += Y2 - Y; c[2] += Y2 - Y; }
}
function skinMask(r, g, b) {
  const Y = luma(r, g, b), cb = -0.1146 * r - 0.3854 * g + 0.5 * b, cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
  return sstep(0.01, 0.04, cr) * (1 - sstep(0.16, 0.2, cr)) * sstep(-0.2, -0.15, cb) * (1 - sstep(-0.01, 0.02, cb)) * sstep(0.12, 0.22, Y);
}
function rgb2hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 1e-6) {
    if (mx === r) h = (((g - b) / d) % 6 + 6) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  }
  return [h * 60, mx > 1e-6 ? d / mx : 0, mx];
}
function hsv2rgb(h, s, v) {
  const f = (n) => { const k = (((n + h / 60) % 6) + 6) % 6; return v - v * s * cl(Math.min(k, 4 - k)); };
  return [f(5), f(3), f(1)];
}
const hash = (x, y) => { const t = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return t - Math.floor(t); };
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/* job: { params, geo(3x3), outW, outH, split, original }, lut: {size,data} atau null. Hasil: Uint8ClampedArray RGBA. */
export function renderPixels(S, job, lut, centers) {
  const P = job.params, m = job.geo, W = job.outW, H = job.outH, out = new Uint8ClampedArray(W * H * 4);
  const c = [0, 0, 0], bs = [0, 0, 0], bm = [0, 0, 0], bl = [0, 0, 0], l = [0, 0, 0];
  const lutMix = lut ? P.lutMix : 0;
  const cellsK = 700 / Math.min(W, H), gcx = W * cellsK, gcy = H * cellsK;
  for (let py = 0; py < H; py++) {
    const v = (py + 0.5) / H;
    for (let px = 0; px < W; px++) {
      const u = (px + 0.5) / W;
      const su = cl(m[0][0] * u + m[0][1] * v + m[0][2]), sv = cl(m[1][0] * u + m[1][1] * v + m[1][2]);
      sample(S.src, su, sv, c);
      const o = (py * W + px) * 4;
      out[o + 3] = 255;
      if (job.original || (job.split >= 0 && u < job.split)) { out[o] = c[0] * 255 + 0.5; out[o + 1] = c[1] * 255 + 0.5; out[o + 2] = c[2] * 255 + 0.5; continue; }
      // 1. detail
      sample(S.bs, su, sv, bs); sample(S.bm, su, sv, bm); sample(S.bl, su, sv, bl);
      let Y = luma(c[0], c[1], c[2]);
      if (P.noise > 0) {
        const w = P.noise * (1 - sstep(0.015, 0.08, Math.abs(Y - luma(bs[0], bs[1], bs[2]))));
        for (let k = 0; k < 3; k++) c[k] = c[k] * (1 - w) + bs[k] * w;
        Y = luma(c[0], c[1], c[2]);
      }
      const det = P.sharpness * 1.5 * (Y - luma(bs[0], bs[1], bs[2])) + P.texture * 1.2 * (Y - luma(bm[0], bm[1], bm[2]))
        + P.clarity * (Y - luma(bl[0], bl[1], bl[2])) * 4 * Y * (1 - Y);
      c[0] += det; c[1] += det; c[2] += det;
      if (P.dehaze > 0) {
        const t = Math.max(1 - P.dehaze * 0.8 * Math.min(bl[0], bl[1], bl[2]), 0.25);
        for (let k = 0; k < 3; k++) c[k] = (c[k] - 0.95 * (1 - t)) / t;
      } else if (P.dehaze < 0) {
        const w = -P.dehaze * 0.35; for (let k = 0; k < 3; k++) c[k] = c[k] * (1 - w) + 0.9 * w;
      }
      for (let k = 0; k < 3; k++) c[k] = cl(c[k]);
      // 2. adaptif
      for (let k = 0; k < 3; k++) c[k] = cl(toSrgb(toLin(c[k]) * P.preGain[k]));
      if (P.preHl || P.preSh) { applyTone(c, toneY(luma(c[0], c[1], c[2]), P.preHl, P.preSh, 0, 0)); for (let k = 0; k < 3; k++) c[k] = cl(c[k]); }
      // 3. LUT
      if (lutMix > 0) {
        lutSample(lut, c[0], c[1], c[2], l);
        if (P.skin > 0) {
          const mk = skinMask(c[0], c[1], c[2]) * 0.6, ly = luma(l[0], l[1], l[2]), cy = luma(c[0], c[1], c[2]);
          for (let k = 0; k < 3; k++) l[k] = ly + (l[k] - ly) * (1 - mk) + (c[k] - cy) * mk;
        }
        for (let k = 0; k < 3; k++) c[k] = c[k] * (1 - lutMix) + l[k] * lutMix;
      }
      // 4. nada
      for (let k = 0; k < 3; k++) {
        let x = cl(toSrgb(toLin(c[k]) * P.gain[k]));
        c[k] = x + P.contrast * (x * x * (3 - 2 * x) - x);
      }
      let Y2 = toneY(luma(c[0], c[1], c[2]), P.highlights, P.shadows, P.whites, P.blacks);
      Y2 = Math.pow(cl(Y2), Math.pow(2, -P.brightness * 0.7));
      applyTone(c, Y2); for (let k = 0; k < 3; k++) c[k] = cl(c[k]);
      // 5. warna
      Y = luma(c[0], c[1], c[2]);
      const s = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
      const vib = P.vibrance * (1 - sstep(0, 0.7, s)) * (1 - 0.6 * skinMask(c[0], c[1], c[2]));
      for (let k = 0; k < 3; k++) c[k] = cl(Y + (c[k] - Y) * (1 + P.saturation) * (1 + vib));
      if (P.hslOn) {
        const h = rgb2hsv(c[0], c[1], c[2]);
        let dh = 0, ds = 0, dl = 0;
        for (let i = 0; i < 8; i++) {
          const a = centers[i], b = i === 7 ? centers[0] + 360 : centers[i + 1], hh = h[0] < centers[0] ? h[0] + 360 : h[0];
          if (hh >= a && hh < b) {
            const t = (hh - a) / (b - a), j = i === 7 ? 0 : i + 1;
            dh = P.hslH[i] + (P.hslH[j] - P.hslH[i]) * t; ds = P.hslS[i] + (P.hslS[j] - P.hslS[i]) * t; dl = P.hslL[i] + (P.hslL[j] - P.hslL[i]) * t;
          }
        }
        const sat0 = h[1], rgb = hsv2rgb((((h[0] + dh * 30) % 360) + 360) % 360, cl(h[1] * (1 + ds)), h[2]);
        for (let k = 0; k < 3; k++) c[k] = cl(rgb[k] * (1 + dl * 0.5 * sat0));
      }
      const Yg = cl(luma(c[0], c[1], c[2]) + P.gradeBal * 0.3), ws = (1 - Yg) * (1 - Yg), wh = Yg * Yg, wm = Math.max(0, 1 - ws - wh);
      for (let k = 0; k < 3; k++) c[k] = cl(c[k] + 0.25 * (ws * P.gradeSh[k] + wm * P.gradeMid[k] + wh * P.gradeHi[k]));
      // 6. vignette, grain
      if (P.vignette) {
        const r = Math.hypot(u * 2 - 1, v * 2 - 1) / Math.SQRT2, g = 1 + P.vignette * sstep(P.vigStart, 1, r);
        for (let k = 0; k < 3; k++) c[k] = cl(toSrgb(toLin(c[k]) * g));
      }
      if (P.grain > 0) {
        const n = vnoise(u * gcx, v * gcy) + 0.5 * vnoise(u * gcx * 2.13 + 17, v * gcy * 2.13 + 17) - 0.75;
        Y = luma(c[0], c[1], c[2]);
        const a = n * P.grain * 0.14 * (1 - 0.5 * Math.abs(2 * Y - 1));
        for (let k = 0; k < 3; k++) c[k] = cl(c[k] + a);
      }
      out[o] = c[0] * 255 + 0.5; out[o + 1] = c[1] * 255 + 0.5; out[o + 2] = c[2] * 255 + 0.5;
    }
  }
  return out;
}
