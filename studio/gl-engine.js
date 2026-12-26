// Mesin render WebGL2. Satu "source" = foto di GPU + tiga versi blur (kecil, sedang, besar) untuk efek detail.
import { VERT, BLUR_FRAG, COPY_FRAG, MAIN_FRAG } from './shaders.js?v=20261206a';
import { HSL_CENTERS } from './settings.js?v=20261206a';

const BLUR_FRACTION = { s: 0.0012, m: 0.006, l: 0.03 }; // sigma relatif sisi terpendek, sama dengan CPU

export class GLEngine {
  static create(canvas) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: false, antialias: false });
    if (!gl) return null;
    try { return new GLEngine(canvas, gl); } catch (e) { console.warn('WebGL2 gagal disiapkan:', e); return null; }
  }
  constructor(canvas, gl) {
    this.kind = 'webgl2';
    this.canvas = canvas;
    this.gl = gl;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const vs = this.#shader(gl.VERTEX_SHADER, VERT);
    this.pMain = this.#program(vs, MAIN_FRAG);
    this.pBlur = this.#program(vs, BLUR_FRAG);
    this.pCopy = this.#program(vs, COPY_FRAG);
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.luts = new Map();
    this.unis = new Map();
    this.identity = this.#lutTexture({ size: 2, data: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]) });
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
  }
  #shader(type, src) {
    const gl = this.gl, s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  #program(vs, fsSrc) {
    const gl = this.gl, p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, this.#shader(gl.FRAGMENT_SHADER, fsSrc));
    gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  #u(p, name) {
    const key = p === this.pMain ? name : name + '#' + (p === this.pBlur ? 'b' : 'c');
    if (!this.unis.has(key)) this.unis.set(key, this.gl.getUniformLocation(p, name));
    return this.unis.get(key);
  }
  #tex(w, h, src = null) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  #target(w, h) {
    const gl = this.gl, tex = this.#tex(w, h), fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  }
  #free(t) { if (t) { this.gl.deleteTexture(t.tex || t); if (t.fb) this.gl.deleteFramebuffer(t.fb); } }
  #draw(prog, target, flip = 0) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, target ? target.w : gl.drawingBufferWidth, target ? target.h : gl.drawingBufferHeight);
    gl.useProgram(prog);
    gl.uniform1f(this.#u(prog, 'uFlipY'), flip);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  #blur(srcTex, w, h, sigma) {
    // perkecil bertahap sampai sigma <= 6 texel, lalu Gaussian dua arah
    const gl = this.gl, temps = [];
    let cur = { tex: srcTex, w, h }, s = sigma;
    while (s > 6 && cur.w > 8 && cur.h > 8) {
      const nxt = this.#target(Math.max(1, cur.w >> 1), Math.max(1, cur.h >> 1));
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cur.tex);
      gl.useProgram(this.pCopy);
      gl.uniform1i(this.#u(this.pCopy, 'uTex'), 0);
      gl.uniform2f(this.#u(this.pCopy, 'uTexel'), 1 / cur.w, 1 / cur.h);
      this.#draw(this.pCopy, nxt);
      if (cur.fb) temps.push(cur);
      cur = nxt; s /= 2;
    }
    const a = this.#target(cur.w, cur.h), b = this.#target(cur.w, cur.h);
    gl.useProgram(this.pBlur);
    gl.uniform1i(this.#u(this.pBlur, 'uTex'), 0);
    gl.uniform1f(this.#u(this.pBlur, 'uSigma'), Math.max(0.5, s));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cur.tex);
    gl.uniform2f(this.#u(this.pBlur, 'uDir'), 1 / cur.w, 0); this.#draw(this.pBlur, a);
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    gl.uniform2f(this.#u(this.pBlur, 'uDir'), 0, 1 / cur.h); this.#draw(this.pBlur, b);
    temps.forEach((t) => this.#free(t));
    if (cur.fb) this.#free(cur);
    this.#free(a);
    gl.deleteFramebuffer(b.fb);
    return b.tex;
  }

  /* img: canvas / ImageBitmap / ImageData dengan lebar w dan tinggi h. */
  async loadSource(img) {
    const w = img.width, h = img.height;
    if (Math.max(w, h) > this.maxTex) throw new Error(`Foto terlalu besar untuk GPU perangkat ini (maks ${this.maxTex}px).`);
    const tex = this.#tex(w, h, img);
    const short = Math.min(w, h);
    const src = { w, h, tex, bs: this.#blur(tex, w, h, Math.max(0.8, short * BLUR_FRACTION.s)),
      bm: this.#blur(tex, w, h, short * BLUR_FRACTION.m), bl: this.#blur(tex, w, h, short * BLUR_FRACTION.l) };
    return src;
  }
  freeSource(src) { if (!src) return; for (const k of ['tex', 'bs', 'bm', 'bl']) this.gl.deleteTexture(src[k]); }

  #lutTexture(lut) {
    const gl = this.gl, t = gl.createTexture(), n = lut.size;
    gl.bindTexture(gl.TEXTURE_3D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, n, n, n, 0, gl.RGB, gl.FLOAT, lut.data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    return { tex: t, size: n };
  }
  setLut(key, lut) {
    if (this.luts.has(key)) return;
    this.luts.set(key, this.#lutTexture(lut));
  }
  hasLut(key) { return this.luts.has(key); }

  #uniforms(src, job) {
    const gl = this.gl, p = this.pMain, P = job.params, u = (n) => this.#u(p, n);
    gl.useProgram(p);
    [['uSrc', src.tex], ['uBS', src.bs], ['uBM', src.bm], ['uBL', src.bl]].forEach(([n, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u(n), i);
    });
    const lut = (job.lutKey && this.luts.get(job.lutKey)) || this.identity;
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_3D, lut.tex); gl.uniform1i(u('uLut'), 4);
    gl.uniform1f(u('uLutN'), lut.size);
    const m = job.geo;
    gl.uniformMatrix3fv(u('uGeo'), false, [m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]]);
    gl.uniform3fv(u('uPreGain'), P.preGain); gl.uniform1f(u('uPreHl'), P.preHl); gl.uniform1f(u('uPreSh'), P.preSh);
    gl.uniform1f(u('uLutMix'), job.lutKey && this.luts.has(job.lutKey) ? P.lutMix : 0); gl.uniform1f(u('uSkin'), P.skin);
    gl.uniform1f(u('uTexture'), P.texture); gl.uniform1f(u('uClarity'), P.clarity); gl.uniform1f(u('uDehaze'), P.dehaze);
    gl.uniform1f(u('uSharp'), P.sharpness); gl.uniform1f(u('uNoise'), P.noise);
    gl.uniform3fv(u('uGain'), P.gain); gl.uniform1f(u('uContrast'), P.contrast); gl.uniform1f(u('uBright'), P.brightness);
    gl.uniform1f(u('uHl'), P.highlights); gl.uniform1f(u('uSh'), P.shadows); gl.uniform1f(u('uWh'), P.whites); gl.uniform1f(u('uBk'), P.blacks);
    gl.uniform1f(u('uSat'), P.saturation); gl.uniform1f(u('uVib'), P.vibrance);
    gl.uniform1f(u('uHslOn'), P.hslOn);
    gl.uniform1fv(u('uHslH'), P.hslH); gl.uniform1fv(u('uHslS'), P.hslS); gl.uniform1fv(u('uHslL'), P.hslL); gl.uniform1fv(u('uHslC'), HSL_CENTERS);
    gl.uniform3fv(u('uGSh'), P.gradeSh); gl.uniform3fv(u('uGMid'), P.gradeMid); gl.uniform3fv(u('uGHi'), P.gradeHi); gl.uniform1f(u('uGBal'), P.gradeBal);
    gl.uniform1f(u('uVig'), P.vignette); gl.uniform1f(u('uVigStart'), P.vigStart); gl.uniform1f(u('uGrain'), P.grain);
    const cells = 700 / Math.min(job.outW, job.outH);
    gl.uniform2f(u('uGrainCells'), job.outW * cells, job.outH * cells);
    gl.uniform1f(u('uSplit'), job.split ?? -1);
    gl.uniform1i(u('uOriginal'), job.original ? 1 : 0);
  }

  /* Gambar ke kanvas yang terlihat. */
  render(src, job) {
    if (this.lost) return;
    if (this.canvas.width !== job.outW || this.canvas.height !== job.outH) { this.canvas.width = job.outW; this.canvas.height = job.outH; }
    this.#uniforms(src, job);
    this.#draw(this.pMain, null, 0);
  }

  /* Render ke memori dan kembalikan ImageData (baris dari atas). Dipakai untuk thumbnail dan ekspor. */
  renderPixels(src, job) {
    const gl = this.gl;
    const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    if (Math.max(job.outW, job.outH) > Math.min(maxRb, this.maxTex)) throw new Error('Ukuran ekspor melebihi batas GPU perangkat ini.');
    const t = this.#target(job.outW, job.outH);
    this.#uniforms(src, job);
    this.#draw(this.pMain, t, 1);
    const px = new Uint8ClampedArray(job.outW * job.outH * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.readPixels(0, 0, job.outW, job.outH, gl.RGBA, gl.UNSIGNED_BYTE, px);
    this.#free(t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return new ImageData(px, job.outW, job.outH);
  }
}
