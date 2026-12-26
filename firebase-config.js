// Konfigurasi Firebase untuk halaman staff.html dan admin.html.
//
// Cara mengisi: Firebase Console > Project settings > Your apps > Web app > "SDK setup and configuration".
// Nilai di bawah ini BUKAN rahasia (memang dilihat browser). Yang menjaga data adalah firestore.rules
// dan storage.rules, jadi pastikan keduanya sudah dipasang. Panduan lengkap: STAFF-SETUP.md.
//
// Selama apiKey masih kosong:
//  - di localhost, halaman berjalan dalam MODE DEMO (data hanya di browser ini, login palsu untuk uji coba)
//  - di domain lain, halaman menampilkan pesan "Firebase belum dikonfigurasi"
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBMpSevbwFLuokSS0oO88iuGauniA2qHEo",
  authDomain: "omen-trip.firebaseapp.com",
  projectId: "omen-trip",
  storageBucket: "omen-trip.firebasestorage.app",
  messagingSenderId: "445048316281",
  appId: "1:445048316281:web:ca4eaf8cdbcee20cc58fa8"
};

export const IS_CONFIGURED = Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);
