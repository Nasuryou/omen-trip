# Photo Studio Omen Trip

Editor foto untuk tour guide dan admin. Halaman: `photo-studio.html` (di GitHub Pages juga bisa dibuka lewat `/photo-studio`).
Foto diproses di browser perangkat itu sendiri. Tidak ada foto yang diunggah ke server atau dikirim ke layanan luar.

## Cara membuka

1. Masuk di `staff.html` dengan akun yang punya izin **Edit foto** (admin selalu boleh).
2. Buka tab **Edit Foto**, lalu tekan **Buka Photo Studio**. Halaman terbuka di tab yang sama.
3. Akun tanpa izin Edit foto akan melihat pesan untuk minta akses ke admin.

Uji lokal: jalankan `python -m http.server 8000` di folder website, lalu buka `http://localhost:8000/staff.html` dan pilih **Guide B** atau **Admin** di kotak mode demo.

## Isi folder

| File | Fungsi |
|---|---|
| `app.js` | Antarmuka: pustaka foto, preset, slider, urungkan/ulangi, bandingkan, potong, ekspor, batch |
| `settings.js` | Skema pengaturan (nilai awal, batas, label), pembersih JSON, dan `toParams()` yang dipakai GPU dan CPU |
| `shaders.js` | Shader WebGL2 (blur, salin, pipeline utama) |
| `gl-engine.js` | Mesin GPU: tekstur foto, tiga versi blur, LUT 3D, render ke layar dan ke memori |
| `cpu-pipeline.js`, `cpu-worker.js`, `cpu-engine.js` | Jalur cadangan tanpa WebGL2, rumus sama persis, berjalan di Web Worker |
| `geometry.js` | Putar 90°, balik, luruskan, potong, dalam satu matriks |
| `lut.js` | Pembaca `.cube` (LUT 3D 2 sampai 65 titik, DOMAIN_MIN/MAX) dan sampling trilinear |
| `adaptive.js` | Analisis foto untuk mode adaptif |
| `store.js` | Preset saya (localStorage) dan LUT impor (IndexedDB) |
| `zip.js` | Pembuat ZIP kecil untuk simpan semua foto |
| `presets.json` | Daftar preset bawaan |
| `luts/*.cube` | 10 LUT 33x33x33 |
| `tools/` | Skrip Python untuk membuat ulang LUT (tidak dipakai website) |

## Alur pengolahan per piksel

Urutannya sama di shader (`MAIN_FRAG`) dan di `cpu-pipeline.js`:

1. **Komposisi**: koordinat output dipetakan ke foto sumber lewat satu matriks (potong, luruskan, balik, putar).
2. **Detail** dari foto sumber: kurangi noise, ketajaman, tekstur, clarity, dehaze. Memakai tiga blur Gaussian yang jari-jarinya relatif terhadap sisi terpendek foto (0,12%, 0,6%, 3%), jadi tampilan pratinjau dan hasil resolusi penuh sama.
3. **Adaptif** (kalau dinyalakan): eksposur dan white balance di ruang linear, lalu tahan highlight dan angkat bayangan.
4. **LUT preset** dengan intensitas 0 sampai 100% (bawaan 80%). Opsi "Jaga warna kulit" mempertahankan sebagian kroma kulit asli.
5. **Cahaya**: eksposur dan suhu/tint di ruang linear, kontras, highlight, bayangan, putih, hitam, kecerahan.
6. **Warna**: vibrance (melindungi kulit), saturasi, campuran HSL 8 warna, color grading bayangan, midtone, dan highlight.
7. **Vignette** (ruang linear, mengikuti bingkai akhir) dan **grain** (ukuran butir relatif terhadap foto).

### Ruang warna

- Foto diunggah ke GPU dengan `UNPACK_COLORSPACE_CONVERSION_WEBGL = NONE` dan tekstur `RGBA8` biasa (bukan `SRGB8`). Nilai yang dibaca shader sama persis dengan nilai sRGB di file, jadi gamma tidak pernah dikonversi dua kali.
- LUT diterapkan pada nilai sRGB terenkode, sesuai cara LUT dibuat (input dan output sRGB).
- Eksposur, white balance, dan vignette dikonversi ke linear lalu kembali ke sRGB dengan rumus sRGB resmi.
- LUT disimpan di GPU sebagai tekstur 3D `RGB16F`. Interpolasi trilinear dikerjakan GPU dengan sampling di pusat texel.

### Pratinjau dan ekspor

- Pratinjau memakai salinan foto berukuran sisi terpanjang 2048 px (1600 px di HP). Slider memicu render paling banyak satu kali per frame.
- Saat disimpan, foto di-decode lagi dari file aslinya. Hasilnya dirender di GPU pada ukuran target lalu dibaca ke memori (atau lewat Worker CPU). Kalau ukuran target lebih kecil, sumber diperkecil dulu dengan resampling berkualitas tinggi supaya tidak bergerigi.
- Foto asli tidak pernah diubah. Hasil diberi nama baru: `namafoto_omentrip_<preset>.jpg`.
- Batas: 60 foto per sesi, 80 MB per file, 60 megapiksel (lebih besar dari itu diperkecil), dan ukuran tekstur maksimum GPU perangkat.

## Preset

### Japanese Winter: Soft Icy Blue (dari foto referensi)

- Titik awal: LUT 33 yang diberikan pemilik.
- Hasil analisis: perbedaan sisa LUT itu berpola menurut posisi (pusat foto kurang terang 6 poin, sudut kelebihan 12 poin). Artinya editor aslinya memakai **vignette**. LUT dan vignette lalu dicocokkan bersama.
- Pencocokan: kuadrat terkecil pada 33³ titik LUT dengan regularisasi kehalusan (Laplacian). Untuk warna yang tidak ada di foto referensi dipakai model global: kurva nada per kanal ditambah penguatan kroma yang menurun pada warna yang sudah jenuh. Tujuannya supaya hijau dan merah di foto lain ikut tergrade dengan halus dan tidak berlebihan.
- Dinilai pada 20% piksel yang tidak dipakai untuk pencocokan (holdout). Hasil ekspor sungguhan dari browser:

| Dibanding foto edit referensi | ΔE2000 rata-rata | ΔE2000 p95 | RMSE (0-255) |
|---|---|---|---|
| Foto asli tanpa edit | 4,65 | 13,66 | 16,23 |
| LUT yang diberikan, 100% | 1,86 | 3,53 | 6,68 |
| Photo Studio GPU, 100% | 1,09 | 2,54 | 3,12 |
| Photo Studio GPU, 80% (bawaan) | 1,39 | 3,58 | 4,40 |
| Photo Studio CPU, 100% | 1,10 | 2,54 | 3,16 |

  Selisih GPU dan CPU maksimal 1/255 per kanal (pembulatan).
- Preset ini **bukan** preset komersial asli. Tidak ada metadata yang menyebut sumbernya.
- Penilaian hanya dari satu pasang foto, jadi angka di atas berlaku untuk foto itu. Di foto lain, preset ini mengikuti model global yang halus.

### Preset lain (dirancang mandiri)

Sakura Spring, Japanese Summer, Momiji Autumn, Mount Fuji Dream, Kyoto Cinematic, Tokyo Night, Japanese Film, Clean Portrait, Natural Travel.
Dibuat di `tools/lookgen.py` dengan operasi di ruang Oklab: kurva nada, white balance, geser rona per warna, split toning, batas kroma. Setiap operasi melindungi rentang rona kulit. Beberapa preset juga mengubah slider (`look` di `presets.json`): Japanese Film memberi grain 22, Tokyo Night memberi kurangi noise 20, Kyoto Cinematic dan Japanese Winter memberi vignette.

### Preset dari foto referensi

Kategori **Dari foto referensi** berisi foto yang diatur admin di Panel admin, tab Preset Foto, ditambah foto contoh milik tour guide sendiri (tombol "Pakai foto referensi sendiri"). Preset ini tidak memakai LUT. Kecerahan, kontras, saturasi, dan suhu warna foto tamu digeser ke arah foto contoh.

## Menambah preset baru

1. Buat file `.cube` 3D (17, 33, atau 65 titik, input sRGB). Bisa dari Lightroom/Photoshop/Resolve, atau dengan menambah fungsi di `tools/lookgen.py` lalu menjalankan `python lookgen.py` (hasil di `tools/out/`).
2. Simpan file ke `studio/luts/nama-preset.cube`.
3. Tambah satu entri di `studio/presets.json`:

```json
{ "id": "nama-preset", "name": "Nama Tampil", "category": "musim",
  "desc": "Satu kalimat tentang warnanya.", "lut": "luts/nama-preset.cube",
  "intensity": 80, "look": { "vignette": -10 } }
```

`category` boleh `musim` atau `gaya`. `look` boleh berisi slider apa pun dari `settings.js` (misalnya `grain`, `contrast`, `hsl`). Mesin tidak perlu diubah.

Tanpa mengubah file: tour guide bisa memakai **Impor LUT (.cube)** (tersimpan di browser itu) atau **Simpan sebagai preset saya**.

## Mode adaptif

Membaca versi kecil foto: median dan persentil kecerahan, sebaran kontras, saturasi rata-rata, piksel terpotong, dan warna rata-rata midtone (gray-world). Hasilnya diberi label (Salju terang, Malam / gelap, Mendung / datar, Kontras tinggi / cerah, ditambah cahaya hangat bila ada), dan koreksinya ditulis di panel. Koreksi diterapkan sebelum LUT. Kalau dimatikan, preset selalu memberi hasil yang sama.

"Jaga warna kulit" memakai rentang warna kulit (YCbCr), bukan deteksi orang. Langit senja atau kayu berwarna serupa bisa ikut terlindungi. Tidak ada AI generatif dan wajah tidak diubah.

## Pengujian yang sudah dijalankan

Di Chrome headless (WebGL2 lewat SwiftShader) di lebar 1440, 1366, 390, 360, dan 844x390:

- Skrip uji Playwright (disimpan di luar folder website, 63 cek): akses per izin, tolak file salah dan HEIC yang tidak terbaca, thumbnail preset dari foto pengguna, 28 slider mengubah piksel, intensitas, urungkan/ulangi (Ctrl+Z), reset satu dan grup, bandingkan (geser dan keyboard), tahan untuk melihat asli (tombol dan `\`), potong 1:1 dengan keyboard, putar, balik, ekspor JPEG/PNG/WebP, kualitas JPEG, ukuran 1080, resolusi penuh, watermark, preset saya, ekspor/impor JSON (termasuk JSON nakal), impor LUT 17 dan 65, LUT rusak ditolak, data tetap ada setelah muat ulang, adaptif, pelindung kulit, terapkan ke semua, ZIP 3 foto valid, tanpa error konsol, tanpa geser horizontal, target sentuh.
- Uji lama halaman staf/admin/website disesuaikan dan tetap lulus.

## Bahasa

Tombol **Indonesia / 日本語** di kepala halaman memakai `i18n.js` dan kamus `i18n-ja.js` di folder utama, sama dengan halaman staf. Mengganti bahasa hanya menulis ulang label (slider, kategori, tombol, pesan); foto yang sedang diedit, pengaturan, dan riwayat urungkan tidak berubah. Nama preset buatan pengguna tidak diterjemahkan. Teks baru di `studio/app.js` ditulis lewat `t('…')` dan perlu entri di `i18n-ja.js`.

## Keterbatasan

- Belum diuji di Safari/iPhone sungguhan dan GPU fisik. Uji di atas memakai GPU perangkat lunak.
- Foto HEIC/HEIF dari iPhone (`studio/heic.js`): isi file dikenali dari kepalanya (kotak `ftyp`), jadi `.HEIC` huruf besar dan file tanpa tipe tetap dikenali. Safari membuka HEIC sendiri. Chrome, Edge, dan Firefox memakai libheif di worker (`studio/heic-worker.js`, file di `studio/vendor/libheif/`, LGPL-3.0, dimuat dari situs sendiri). Hasilnya diubah sekali menjadi JPEG kualitas 0.95 di memori, lalu masuk ke alur editor yang sama. Arah foto: rotasi HEIF (`irot`/`imir`) diterapkan libheif; bila foto utama tidak punya rotasi itu, orientasi EXIF dipakai (foto iPhone 7 lama). File HEIF yang terpotong ditolak sebelum didekode, karena libheif mengisi bagian yang hilang dengan warna hijau. Foto yang gagal tampil dengan nama file dan pesan "Foto ini tidak bisa dibuka. Coba pilih foto lain."; foto lain tetap dibuka.
- WebP: kalau browser tidak bisa membuat WebP, file disimpan dalam format lain dan pesan memberi tahu.
- Jalur CPU lambat untuk pratinjau besar (cadangan saja).
- Pelindung kulit berbasis warna, bukan segmentasi orang.
- Foto hasil edit belum bisa langsung dipasang ke galeri website. Admin tetap mengunggahnya lewat Panel admin, tab Foto Website.
- Preset saya dan LUT impor tersimpan per browser, tidak ikut ke perangkat lain.
