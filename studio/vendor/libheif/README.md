# libheif (decoder HEIC cadangan)

Isi folder ini adalah salinan tanpa perubahan dari paket npm `libheif-js` versi 1.23.5
(build Emscripten dari [libheif](https://github.com/strukturag/libheif)):

- `libheif.js`: dari `libheif-wasm/libheif.js`
- `libheif.wasm`: dari `libheif-wasm/libheif.wasm`
- `LICENSE-libheif.txt`: lisensi libheif (LGPL-3.0)
- `LICENSE-libheif-js.txt`: lisensi paket libheif-js (LGPL-3.0)

Dipakai oleh `studio/heic-worker.js` hanya saat browser tidak bisa membuka HEIC/HEIF sendiri
(Chrome, Edge, Firefox). Safari memakai kemampuan bawaannya. File dimuat dari situs ini sendiri,
tidak dari CDN, dan foto tetap diproses di perangkat pengguna.

Untuk memperbarui: unduh versi baru `libheif-js`, ganti kedua file di atas dengan file dari
`libheif-wasm/`, lalu naikkan penanda `?v=` di `studio/heic.js`.
