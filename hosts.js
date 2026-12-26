// Alamat terpisah untuk website publik, ruang kerja staf, dan panel admin.
// Isi alamat lengkap tanpa garis miring di akhir. Biarkan '' kalau satu domain dipakai bersama
// (semua tautan tetap relatif, seperti sebelumnya).
// Contoh: staff: 'https://staff.omentrip.com', admin: 'https://admin.omentrip.com'
window.OMEN_HOSTS = {
  public: 'https://omentrip.com',
  staff: '',
  admin: ''
};

// Tautan bertanda data-xhost="public|staff|admin" diarahkan ke alamat yang sesuai
// kalau alamat itu diisi dan berbeda dari halaman yang sedang dibuka.
(function () {
  var H = window.OMEN_HOSTS || {};
  function apply() {
    var links = document.querySelectorAll('a[data-xhost]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i], base = H[a.getAttribute('data-xhost')];
      if (!base || base.indexOf('https://') !== 0) continue;
      var path = a.getAttribute('data-xpath') || '';
      var target = base + '/' + path;
      if (location.origin === base) { if (path) a.setAttribute('href', path); continue; }
      a.setAttribute('href', target);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
})();
