# Panel Admin dan Ruang Kerja Staf: Cara Pasang

Fitur baru di website Omen Trip:

| Halaman | Untuk siapa | Isinya |
| --- | --- | --- |
| `staff.html` | Tour guide dan admin | Login, laporan keuangan harian (staff, bus, foto struk), riwayat laporan, tombol ke Photo Studio |
| `photo-studio.html` | Tour guide dengan akses Edit foto, dan admin | Edit foto: 10 preset musim Jepang (LUT), atur cahaya/warna/efek, potong, bandingkan, simpan satu atau semua (ZIP) |
| `admin.html` | Admin | Kelola akun tour guide dan akses tiap akun, ubah harga paket, tanggal Winter Trip, teks, foto website, preset foto, template laporan |

Akses tiap akun diatur admin. Contoh: Guide A hanya **Laporan**, Guide B **Laporan + Edit foto**.

## 1. Coba dulu di localhost (tanpa Firebase)

```
cd omen-trip
python3 -m http.server 8000
```

Buka `http://localhost:8000/staff.html` atau `http://localhost:8000/admin.html`.
Selama `firebase-config.js` masih kosong, halaman berjalan dalam **mode demo**: data hanya tersimpan di browser itu,
dan login berisi tiga akun uji (Admin, Guide A, Guide B) yang bisa dipilih dengan satu klik.
Mode demo **tidak aktif** di domain selain localhost, jadi tidak bisa terpakai di website yang sudah live.

Untuk melihat perubahan admin di website: terbitkan di `admin.html`, lalu buka
`http://localhost:8000/index-offline.html` (atau `index.html`) dan muat ulang.
Catatan: penggantian foto website mengacu ke alamat gambar di `index.html`, jadi untuk uji foto pakai `index.html`
(gambarnya butuh internet), bukan `index-offline.html`.

## 2. Pasang Firebase (untuk dipakai sungguhan)

GitHub Pages hanya menyajikan file statis, jadi login dan data butuh layanan server. Firebase dipilih karena
keamanannya dijaga oleh *rules* di server, bukan oleh JavaScript di browser (yang bisa diakali lewat DevTools).

1. <https://console.firebase.google.com> > **Add project** (nama bebas, Google Analytics boleh dimatikan).
2. **Build > Authentication > Get started > Sign-in method > Email/Password > Enable.**
   Lalu **Settings > Authorized domains** > tambahkan `omentrip.com` (dan domain `github.io` kalau dipakai).
3. **Build > Firestore Database > Create database**, mode **production**, region `asia-northeast1` (Tokyo).
4. **Build > Storage > Get started** (untuk foto struk dan foto website yang diganti).
   Firebase mungkin meminta upgrade ke paket Blaze (bayar sesuai pemakaian, ada kuota gratis). Cek tampilan Console
   saat itu karena kebijakannya bisa berubah.
5. **Project settings > Your apps > Web (`</>`)** > daftarkan aplikasi > salin objek `firebaseConfig`
   ke file `firebase-config.js`. Isinya bukan rahasia.
6. Pasang rules:
   - Firestore > **Rules** > tempel isi `firestore.rules` > **Publish**
   - Storage > **Rules** > tempel isi `storage.rules` > **Publish**
7. **Buat admin pertama** (sekali saja, lewat Console):
   - Authentication > **Users > Add user** (email dan password admin). Salin **User UID**.
   - Firestore > **Start collection** `users` > Document ID = UID tadi > isi field:
     `name` (string), `email` (string), `role` = `admin` (string), `active` = `true` (boolean),
     `perms` (map) berisi `report` = `true` dan `photo` = `true` (boolean).
8. Commit dan push. Buka `omentrip.com/admin.html`, masuk, lalu buat akun tour guide dari tab **Akun Staf**.

## 3. Cara kerja singkat

- **Peran:** `users/{uid}` menyimpan `role` (`admin` atau `guide`), `perms.report`, `perms.photo`, dan `active`.
  Rules menolak tulis/baca laporan untuk akun yang tidak aktif atau tidak berhak.
- **Jadwal tamu:** tab Jadwal Tamu menyimpan jadwal di koleksi `schedules` (terpisah dari tanggal tur publik).
  Admin melihat dan mengubah semua jadwal serta menentukan staf penanggung jawab. Staf dengan izin **Jadwal**
  (centang di Panel admin, tab Akun) bisa menambah jadwal untuk dirinya dan hanya melihat jadwal yang ditugaskan kepadanya.
  Hanya admin yang bisa menghapus jadwal.
- **Bahasa:** tombol **Indonesia / 日本語** di kepala halaman staf dan Photo Studio. Pilihan tersimpan di browser
  dan berlaku di kedua halaman. Isi yang diketik pengguna tidak diterjemahkan. Panel admin tetap berbahasa Indonesia.
  Saat mencetak laporan, pilih bahasa PDF di jendela "Pilih bahasa laporan"; pilihan itu hanya untuk PDF tersebut.
- **Laporan:** tiap tour guide hanya melihat laporannya sendiri. Admin melihat semua (tab Semua Laporan).
- **Foto struk:** dikecilkan di browser lalu diunggah ke `receipts/{uid}/...` (maksimal 3 MB, harus gambar).
- **Edit foto (Photo Studio):** diproses sepenuhnya di perangkat tour guide, tidak diunggah ke server.
  Preset utama berupa LUT di `studio/luts/` (daftar di `studio/presets.json`). Preset foto dari Panel admin (tab Preset Foto)
  tetap muncul di Photo Studio sebagai kategori "Dari foto referensi". Penjelasan lengkap dan cara menambah preset: `studio/README.md`.
- **Perubahan website:** admin menekan **Terbitkan**. Konfigurasi disimpan di `site/config` (Firestore) dan dibaca
  `site-overrides.js` saat website dibuka. Kalau konfigurasi tidak ada atau gagal dimuat, website tampil dengan isi aslinya.

## 4. Hal yang perlu diketahui

- **Setelah update ini (Desember 2026), publish ulang `firestore.rules`.** Rules sekarang menolak laporan tanpa tanggal
  atau dengan jumlah tamu yang bukan bilangan bulat minimal 1. Laporan lama dengan jumlah tamu salah tetap bisa dibuka,
  tapi harus diperbaiki sebelum disimpan lagi.
- **Setelah update jadwal tamu, publish ulang `firestore.rules`** (Firebase Console → Firestore → Rules). Tanpa itu,
  tab Jadwal Tamu menolak simpan dengan pesan tidak punya izin. Urutan aman: upload website dulu, lalu publish rules,
  lalu centang izin Jadwal untuk staf yang perlu.

- **Menghapus laporan tidak menghapus file foto struk di Storage.** Hapus manual di Console kalau perlu.
- **Menonaktifkan akun** mencabut akses ke data. Akun Authentication-nya tetap ada; hapus dari Console kalau mau dihilangkan total.
- **Akses "Edit foto" adalah pembatas tampilan.** Karena pemrosesan foto terjadi di browser dan tidak menyentuh data server,
  yang dijaga ketat oleh rules hanya akses laporan dan struk. Tidak ada data sensitif di fitur foto.
- **Tautan unduhan foto struk** berupa URL bertoken. Siapa pun yang memegang URL itu bisa membukanya, jadi jangan dibagikan.
- **Teks yang diedit dikunci pada kalimat Indonesia aslinya** di `index.html`. Kalau kamu mengubah kalimat itu langsung di kode,
  edit lama dari panel admin untuk kalimat tersebut tidak lagi berlaku dan kalimat baru dari kode yang tampil.
- **Harga:** panel admin mengganti tulisan harga lama (misalnya `¥22.000`) di seluruh halaman dan nilai di `CFG.paket`.
  Kalimat yang menyebut persen DP atau harga dengan format lain tetap harus diubah lewat tab Teks.
- Halaman `staff.html` dan `admin.html` sudah ditandai `noindex` dan diblokir di `robots.txt`.

## 5. Berkas baru

`staff.html` `staff.js` `i18n.js` `i18n-ja.js` `admin.html` `admin.js` `staff.css` `backend.js` `common.js` `site-defaults.js`
`site-overrides.js` `firebase-config.js` `firestore.rules` `storage.rules`

Perubahan di berkas lama: `index.html` dan `index-offline.html` (satu tag `<script src="site-overrides.js">` dan tautan
"Login Staf" di footer), `robots.txt`.

## 6. Alamat terpisah untuk staf dan admin (opsional)

Supaya staf dan admin punya link sendiri, misalnya `staff.omentrip.com` dan `admin.omentrip.com`
(website publik tetap di `omentrip.com`, GitHub Pages):

1. Firebase Console > **Hosting** > **Add another site**. Buat dua site: `omen-trip-staff` dan `omen-trip-admin`
   (kalau namanya berbeda, sesuaikan `.firebaserc`).
2. Di tiap site: **Add custom domain**, isi `staff.omentrip.com` / `admin.omentrip.com`, lalu tambahkan record DNS
   yang diminta Firebase di pengelola domain Anda.
3. **Authentication > Settings > Authorized domains**: tambahkan kedua alamat itu.
4. Isi `hosts.js` supaya tombol "Panel admin" dan "Ruang kerja staf" saling menunjuk ke alamat yang benar:
   `staff: 'https://staff.omentrip.com'`, `admin: 'https://admin.omentrip.com'`.
5. Dari folder website: `firebase deploy --only hosting` (perlu Firebase CLI dan `firebase login`).
6. `/` di alamat staf otomatis membuka `staff.html`, dan `/` di alamat admin membuka `admin.html`.

Catatan: login tersimpan per alamat, jadi admin yang pindah dari alamat staf ke alamat admin perlu masuk sekali lagi.
`index.html` tetap ikut terunggah di kedua alamat karena panel admin membacanya lewat iframe.
