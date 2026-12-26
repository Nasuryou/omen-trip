// Nilai bawaan untuk fitur staff/admin. Dipakai kalau admin belum mengubah apa pun.

export const DEFAULT_WATERMARK = 'OMENTRIP.COM';

// Template laporan keuangan tour leader (diambil dari contoh workspace yang diberikan pemilik).
export const DEFAULT_REPORT_TEMPLATE = {
  groupName: '1-Day Winter Trip (Shogawa - Ainokura - Shirakawa-go)',
  staffModal: 30000,
  driverModal: 25000,
  staffItems: [
    'Roti / Snack', 'Air Mineral', 'Vending Machine', 'Makan Pagi', 'Makan Siang',
    'Makan Malam', 'Ongkos Transport', 'Hotel / Penginapan', 'Lain-lain'
  ],
  busItems: ['Parkir Kanazawa Eki', 'Parkir Ainokura', 'Parkir Shirakawa-go', 'Uang Tol (ETC / Tunai)']
};

// Foto referensi untuk preset edit. Semuanya foto trip yang sudah ada di website ini (file di folder root).
// Warna tiap foto dibaca langsung di browser: kecerahan, kontras, saturasi, dan kehangatan rata-rata.
// Admin bisa menambah atau menghapus preset dari halaman admin.
export const DEFAULT_PRESETS = [
  { id: 'ref-shogawa',   name: 'Shogawa Cruise',   desc: 'Air hijau kebiruan, langit terang, salju bersih', url: 'Shogawa 9.jpg' },
  { id: 'ref-ainokura',  name: 'Ainokura Salju',   desc: 'Salju putih lembut, tone netral dan terang',      url: 'Ainokura 1.jpeg' },
  { id: 'ref-shirakawa', name: 'Shirakawa Hangat', desc: 'Atap gassho dan mantel hangat, salju kontras',    url: 'Shirakawa 2.jpeg' },
  { id: 'ref-hokkaido',  name: 'Hokkaido Biru',    desc: 'Langit biru dingin, hamparan salju luas',         url: 'Hokaido 0.jpeg' },
  { id: 'ref-private',   name: 'Private Tour Cerah', desc: 'Langit biru jenuh, potret cerah di luar ruang', url: 'Privat 11.JPG' },
  { id: 'ref-indoor',    name: 'Dalam Ruang Hangat', desc: 'Lampu kuning hangat, suasana rumah gassho',     url: 'Ainokura 7.jpg' }
];
