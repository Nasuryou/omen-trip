/* Menerapkan perubahan dari panel admin ke website publik (index.html).
 *
 * Cara kerja: admin menyimpan satu dokumen konfigurasi (Firestore: site/config, atau localStorage di mode demo).
 * Skrip ini membacanya lalu menimpa nilai bawaan di halaman: harga paket (CFG.paket), tanggal Winter Trip
 * (WINTER_DATES), teks dwibahasa (atribut data-id / data-en), dan foto (img src / background-image).
 * Kalau konfigurasi tidak ada atau gagal dimuat, website tetap tampil dengan isi aslinya.
 *
 * Skrip klasik (bukan module) dan harus dimuat SETELAH skrip utama di index.html, supaya CFG dan WINTER_DATES sudah ada.
 * Dengan ?omen-defaults=1 skrip hanya mencatat nilai asli untuk panel admin dan tidak menerapkan apa pun.
 */
(function () {
  'use strict';
  var DEMO_KEY = 'omen_demo_db_v1';
  var onlyDefaults = /[?&]omen-defaults=1/.test(location.search);

  function snapshot() {
    var texts = [], seenT = {}, imgs = [], seenI = {};
    document.querySelectorAll('[data-id]').forEach(function (el) {
      var k = el.getAttribute('data-id');
      if (seenT[k]) return;
      seenT[k] = 1;
      texts.push({ key: k, id: k, en: el.getAttribute('data-en') || '' });
    });
    function addImg(u) { if (u && !seenI[u]) { seenI[u] = 1; imgs.push(u); } }
    document.querySelectorAll('img[src]').forEach(function (i) { addImg(i.getAttribute('src')); });
    document.querySelectorAll('[style*="url("]').forEach(function (el) {
      var m = (el.getAttribute('style') || '').match(/url\((['"]?)(.*?)\1\)/);
      if (m) addImg(m[2]);
    });
    window.__OMEN_DEFAULTS = {
      paket: JSON.parse(JSON.stringify(CFG.paket)),
      winterDates: WINTER_DATES.slice(),
      texts: texts,
      images: imgs
    };
  }

  function replaceInTextNodes(from, to) {
    if (!from || from === to) return;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentNode && n.parentNode.nodeName;
        return p === 'SCRIPT' || p === 'STYLE' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue.indexOf(from) > -1) n.nodeValue = n.nodeValue.split(from).join(to);
    }
    document.querySelectorAll('[data-id],[data-en]').forEach(function (el) {
      ['data-id', 'data-en'].forEach(function (a) {
        var v = el.getAttribute(a);
        if (v && v.indexOf(from) > -1) el.setAttribute(a, v.split(from).join(to));
      });
    });
  }

  function apply(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    var curLang = typeof lang !== 'undefined' ? lang : 'id';

    // 1. teks dwibahasa (dikunci dengan data-id asli)
    if (cfg.texts) {
      document.querySelectorAll('[data-id]').forEach(function (el) {
        var ov = cfg.texts[el.getAttribute('data-id')];
        if (!ov || typeof ov.id !== 'string') return;
        el.setAttribute('data-id', ov.id);
        if (typeof ov.en === 'string') el.setAttribute('data-en', ov.en);
        el.innerHTML = curLang === 'en' && ov.en ? ov.en : ov.id;
      });
    }

    // 2. harga paket: ubah CFG.paket lalu ganti teks harga lama di seluruh halaman
    if (Array.isArray(cfg.paket)) {
      cfg.paket.forEach(function (ov) {
        var p = CFG.paket.filter(function (x) { return x.id === ov.id; })[0];
        if (!p) return;
        var oldTeks = p.teks;
        if (typeof ov.harga === 'number' && ov.harga > 0) p.harga = ov.harga;
        if (typeof ov.dp === 'number' && ov.dp >= 0 && ov.dp <= 100) p.dp = ov.dp;
        if (typeof ov.teks === 'string' && ov.teks) { p.teks = ov.teks; replaceInTextNodes(oldTeks, ov.teks); }
      });
    }

    // 3. tanggal Winter Trip
    if (Array.isArray(cfg.winterDates)) {
      var ok = cfg.winterDates.filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d); }).sort();
      WINTER_DATES.length = 0;
      ok.forEach(function (d) { WINTER_DATES.push(d); });
      try { if (typeof renderCal === 'function') renderCal(); } catch (e) { /* kalender belum dibuka */ }
    }

    // 4. foto
    if (cfg.images) {
      document.querySelectorAll('img[src]').forEach(function (i) {
        var nu = cfg.images[i.getAttribute('src')];
        if (nu && /^(https:|data:image\/)/.test(nu)) i.setAttribute('src', nu);
      });
      document.querySelectorAll('[style*="url("]').forEach(function (el) {
        var st = el.getAttribute('style') || '';
        Object.keys(cfg.images).forEach(function (old) {
          var nu = cfg.images[old];
          if (nu && /^(https:|data:image\/)/.test(nu) && st.indexOf(old) > -1) st = st.split(old).join(nu);
        });
        el.setAttribute('style', st);
      });
    }
  }

  function fetchConfig() {
    return import('./firebase-config.js').then(function (m) {
      var c = m.FIREBASE_CONFIG;
      if (m.IS_CONFIGURED) {
        var url = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(c.projectId) +
          '/databases/(default)/documents/site/config?key=' + encodeURIComponent(c.apiKey);
        return fetch(url).then(function (r) {
          if (!r.ok) return null;
          return r.json().then(function (j) {
            var s = j && j.fields && j.fields.json && j.fields.json.stringValue;
            return s ? JSON.parse(s) : null;
          });
        });
      }
      var h = location.hostname;
      if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') {
        var d = JSON.parse(localStorage.getItem(DEMO_KEY) || 'null');
        return d && d.site ? d.site : null;
      }
      return null;
    });
  }

  if (typeof CFG === 'undefined' || typeof WINTER_DATES === 'undefined') return;
  snapshot();
  if (onlyDefaults) return;
  fetchConfig().then(apply).catch(function () { /* tampilkan isi asli */ });
})();
