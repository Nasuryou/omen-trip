# Alat pembuat LUT (Python, tidak dipakai website)

Butuh: Python 3, numpy, scipy, Pillow.

- `lookgen.py`: 9 preset musim/gaya yang dirancang mandiri. Jalankan `python lookgen.py`, hasil `.cube` ada di `out/`.
- `fit_winter_step1.py` lalu `fit_winter_step2.py`: mencocokkan ulang Japanese Winter.
  Taruh dulu `ref/b.jpg` (foto asli), `ref/a.jpg` (foto hasil edit), dan `ref/supplied.cube` (LUT awal) di folder ini.
  Foto referensi sengaja tidak disertakan karena website ini publik.
- `colorlib.py`: fungsi bersama (baca/tulis .cube, trilinear, sRGB, CIELAB, ΔE2000).

Setelah membuat `.cube` baru, salin ke `studio/luts/` dan tambahkan entrinya di `studio/presets.json`.
