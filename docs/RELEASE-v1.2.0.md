# SambungDulur v1.2.0 — Fondasi gabung

Dua salinan pohon yang diubah terpisah bisa disatukan tanpa kehilangan data, dan satu perangkat bisa menyimpan beberapa pohon.

## Beberapa pohon

- **Membuka berkas tidak lagi mengganti pohon yang ada.** Berkas menjadi pohon tersendiri dalam daftar di menu **Buka**.
- Bila pohon di berkas sudah ada di perangkat, aplikasi bertanya: **gabungkan**, **ganti** (pohon yang diganti bisa dipulihkan), atau **simpan terpisah**.
- Pohon yang dihapus dari daftar bisa dipulihkan. Hanya satu salinan pemulihan yang disimpan, jadi tetap simpan file `.sambung` untuk pohon yang penting.

## Gabungkan salinan

- **Buka → Gabungkan file ke pohon ini…** menyatukan salinan lain pohon Anda atau pohon milik kerabat.
- Orang yang sama dikenali dari ID yang tetap di setiap salinan. Selebihnya hanya **disarankan**, dengan NIK yang sama sebagai petunjuk terkuat, lalu nama, orang tua, pasangan atau anak, dan tanggal lahir.
- Isi yang kosong dilengkapi. Isi yang berbeda ditinjau per kolom, dan isi di pohon Anda terpilih lebih dulu.
- Tidak ada yang berubah sebelum Anda menekan **Gabungkan**, dan hasilnya bisa diurungkan.

## Orang ganda

- **Buka → Periksa orang ganda** mencari orang yang mungkin tercatat dua kali, dengan alasannya. Anda yang memutuskan; tidak ada yang digabung otomatis.
- NIK yang dipakai lebih dari satu orang dilaporkan saat berkas dibuka.

## Kolom baru

- **Tempat wafat**, **tanggal nikah**, dan **perceraian**, termasuk di ekspor GEDCOM dan dokumen silsilah.

## Perbaikan

- Orang baru tidak lagi mewarisi data GEDCOM tersembunyi milik orang yang sudah dihapus.

## Yang perlu diketahui

- **Penghapusan tidak dicatat.** Orang yang Anda hapus tetapi masih ada di salinan lain ditawarkan lagi sebagai orang baru saat digabung.
- **Pohon di browser dipindahkan otomatis** ke penyimpanan baru saat v1.2 pertama dibuka. Pemindahan ini satu arah: versi 1.1 tidak bisa membaca penyimpanan baru. Tab lama yang masih terbuka perlu dimuat ulang.
- Format `.sambung` tetap versi 3 dan tetap bisa dibuka dengan v1.1.
