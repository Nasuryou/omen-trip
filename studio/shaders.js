// Shader WebGL2 Photo Studio. Rumus di sini dicerminkan baris demi baris di cpu-pipeline.js.
// Tekstur diunggah tanpa konversi warna browser, jadi nilai yang dibaca = nilai sRGB terenkode di file.
// LUT diterapkan pada nilai terenkode (sesuai cara LUT dibuat); eksposur, white balance, dan vignette di ruang linear.

export const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
uniform float uFlipY;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, mix(0.5 - aPos.y * 0.5, 0.5 + aPos.y * 0.5, uFlipY));
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Blur Gaussian terpisah (horizontal / vertikal).
export const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uDir;      // langkah satu texel pada arah blur
uniform float uSigma;   // dalam texel
void main() {
  vec4 acc = vec4(0.0); float wsum = 0.0;
  int r = int(ceil(uSigma * 2.5));
  for (int i = -24; i <= 24; i++) {
    if (i < -r || i > r) continue;
    float w = exp(-float(i * i) / (2.0 * uSigma * uSigma));
    acc += texture(uTex, vUv + uDir * float(i)) * w; wsum += w;
  }
  o = acc / wsum;
}`;

// Salin dengan skala (dipakai untuk memperkecil bertahap sebelum blur besar).
export const COPY_FRAG = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uTexel;
void main() {
  // rata-rata 4 titik: anti-aliasing saat memperkecil setengah
  o = 0.25 * (texture(uTex, vUv + uTexel * vec2(-0.5, -0.5)) + texture(uTex, vUv + uTexel * vec2(0.5, -0.5))
            + texture(uTex, vUv + uTexel * vec2(-0.5, 0.5)) + texture(uTex, vUv + uTexel * vec2(0.5, 0.5)));
}`;

export const MAIN_FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 o;
uniform sampler2D uSrc, uBS, uBM, uBL;
uniform sampler3D uLut;
uniform float uLutN;
uniform mat3 uGeo;
uniform vec3 uPreGain; uniform float uPreHl, uPreSh, uLutMix, uSkin;
uniform float uTexture, uClarity, uDehaze, uSharp, uNoise;
uniform vec3 uGain; uniform float uContrast, uBright, uHl, uSh, uWh, uBk, uSat, uVib;
uniform float uHslOn; uniform float uHslH[8]; uniform float uHslS[8]; uniform float uHslL[8]; uniform float uHslC[8];
uniform vec3 uGSh, uGMid, uGHi; uniform float uGBal;
uniform float uVig, uVigStart, uGrain; uniform vec2 uGrainCells;
uniform float uSplit; uniform int uOriginal;

const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
float luma(vec3 c) { return dot(c, LW); }
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float sstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }

float toneY(float Y, float hl, float sh, float wh, float bk) {
  float d = 0.25 * hl * sstep(0.4, 1.0, Y) + 0.3 * sh * (1.0 - sstep(0.0, 0.6, Y))
          + 0.18 * wh * sstep(0.65, 1.0, Y) + 0.12 * bk * (1.0 - sstep(0.0, 0.35, Y));
  return d > 0.0 ? Y + d * (1.0 - Y) : Y + d * Y;
}
vec3 applyTone(vec3 c, float Y2) {
  float Y = luma(c);
  return Y > 1e-4 ? c * (Y2 / Y) : c + (Y2 - Y);
}
float skinMask(vec3 c) {
  float Y = luma(c);
  float cb = -0.1146 * c.r - 0.3854 * c.g + 0.5 * c.b;
  float cr = 0.5 * c.r - 0.4542 * c.g - 0.0458 * c.b;
  return sstep(0.01, 0.04, cr) * (1.0 - sstep(0.16, 0.2, cr)) * sstep(-0.2, -0.15, cb) * (1.0 - sstep(-0.01, 0.02, cb)) * sstep(0.12, 0.22, Y);
}
vec3 rgb2hsv(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn, h = 0.0;
  if (d > 1e-6) {
    if (mx == c.r) h = mod((c.g - c.b) / d, 6.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
  }
  return vec3(h * 60.0, mx > 1e-6 ? d / mx : 0.0, mx);
}
vec3 hsv2rgb(vec3 c) {
  vec3 k = mod(vec3(5.0, 3.0, 1.0) + c.x / 60.0, 6.0);
  return c.z - c.z * c.y * clamp(min(k, 4.0 - k), 0.0, 1.0);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void main() {
  vec2 src = clamp((uGeo * vec3(vUv, 1.0)).xy, 0.0, 1.0);
  vec3 c = texture(uSrc, src).rgb;
  if (uOriginal == 1 || (uSplit >= 0.0 && vUv.x < uSplit)) { o = vec4(c, 1.0); return; }

  // 1. detail dari citra sumber
  vec3 bs = texture(uBS, src).rgb, bm = texture(uBM, src).rgb, bl = texture(uBL, src).rgb;
  float Y = luma(c);
  if (uNoise > 0.0) { float w = uNoise * (1.0 - sstep(0.015, 0.08, abs(Y - luma(bs)))); c = mix(c, bs, w); Y = luma(c); }
  c += uSharp * 1.5 * (Y - luma(bs));
  c += uTexture * 1.2 * (Y - luma(bm));
  c += uClarity * (Y - luma(bl)) * 4.0 * Y * (1.0 - Y);
  if (uDehaze > 0.0) {
    float t = max(1.0 - uDehaze * 0.8 * min(bl.r, min(bl.g, bl.b)), 0.25);
    c = (c - 0.95 * (1.0 - t)) / t;
  } else if (uDehaze < 0.0) {
    c = mix(c, vec3(0.9), -uDehaze * 0.35);
  }
  c = clamp(c, 0.0, 1.0);

  // 2. penyesuaian adaptif (sebelum LUT, supaya LUT bekerja pada eksposur yang mirip foto referensinya)
  c = clamp(toSrgb(toLin(c) * uPreGain), 0.0, 1.0);
  if (uPreHl != 0.0 || uPreSh != 0.0) c = clamp(applyTone(c, toneY(luma(c), uPreHl, uPreSh, 0.0, 0.0)), 0.0, 1.0);

  // 3. LUT preset dengan intensitas; pelindung kulit mempertahankan kroma kulit asli
  if (uLutMix > 0.0) {
    vec3 l = texture(uLut, c * ((uLutN - 1.0) / uLutN) + 0.5 / uLutN).rgb;
    if (uSkin > 0.0) {
      float m = skinMask(c) * 0.6;
      float ly = luma(l);
      l = ly + mix(l - ly, c - luma(c), m);
    }
    c = mix(c, l, uLutMix);
  }

  // 4. eksposur dan white balance (linear), lalu kurva nada
  c = clamp(toSrgb(toLin(c) * uGain), 0.0, 1.0);
  c = c + uContrast * (c * c * (3.0 - 2.0 * c) - c);
  float Y2 = toneY(luma(c), uHl, uSh, uWh, uBk);
  Y2 = pow(clamp(Y2, 0.0, 1.0), exp2(-uBright * 0.7));
  c = clamp(applyTone(c, Y2), 0.0, 1.0);

  // 5. warna
  Y = luma(c);
  float s = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float vib = uVib * (1.0 - sstep(0.0, 0.7, s)) * (1.0 - 0.6 * skinMask(c));
  c = Y + (c - Y) * (1.0 + uSat) * (1.0 + vib);
  c = clamp(c, 0.0, 1.0);
  if (uHslOn > 0.5) {
    vec3 h = rgb2hsv(c);
    float dh = 0.0, ds = 0.0, dl = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = uHslC[i], b = i == 7 ? uHslC[0] + 360.0 : uHslC[i + 1];
      float hh = h.x < uHslC[0] ? h.x + 360.0 : h.x;
      if (hh >= a && hh < b) {
        float t = (hh - a) / (b - a);
        int j = i == 7 ? 0 : i + 1;
        dh = mix(uHslH[i], uHslH[j], t); ds = mix(uHslS[i], uHslS[j], t); dl = mix(uHslL[i], uHslL[j], t);
      }
    }
    float sat0 = h.y;
    h.x = mod(h.x + dh * 30.0, 360.0);
    h.y = clamp(h.y * (1.0 + ds), 0.0, 1.0);
    c = hsv2rgb(h);
    c = clamp(c * (1.0 + dl * 0.5 * sat0), 0.0, 1.0);
  }
  float Yg = clamp(luma(c) + uGBal * 0.3, 0.0, 1.0);
  float ws = (1.0 - Yg) * (1.0 - Yg), wh = Yg * Yg, wm = max(0.0, 1.0 - ws - wh);
  c = clamp(c + 0.25 * (ws * uGSh + wm * uGMid + wh * uGHi), 0.0, 1.0);

  // 6. vignette (linear, mengikuti bingkai akhir) dan grain
  if (uVig != 0.0) {
    float r = length(vUv * 2.0 - 1.0) / sqrt(2.0);
    c = clamp(toSrgb(toLin(c) * (1.0 + uVig * sstep(uVigStart, 1.0, r))), 0.0, 1.0);
  }
  if (uGrain > 0.0) {
    float n = vnoise(vUv * uGrainCells) + 0.5 * vnoise(vUv * uGrainCells * 2.13 + 17.0) - 0.75;
    Y = luma(c);
    c = clamp(c + n * uGrain * 0.14 * (1.0 - 0.5 * abs(2.0 * Y - 1.0)), 0.0, 1.0);
  }
  o = vec4(c, 1.0);
}`;
