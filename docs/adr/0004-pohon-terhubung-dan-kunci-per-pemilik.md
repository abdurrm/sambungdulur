---
status: accepted
---

# Pohon terhubung tetap milik masing-masing, dengan kunci per pemilik

Tujuan jangka panjang adalah setiap orang menyusun silsilahnya sendiri, lalu silsilah-silsilah itu bertemu. Pertemuan dilakukan dengan menautkan orang yang sama atas persetujuan kedua pemilik; tiap silsilah tetap terpisah dan tautan dapat dilepas. Menyalin data antarpohon ditolak karena salinan tidak dapat ditarik, dan melebur menjadi satu pohon ditolak karena memerlukan aturan hak dan sulit dipisah lagi. Disetujui pemilik pada 30 Desember 2026.

NIK membantu mengenali orang yang sama, tetapi hash NIK tidak dianggap sebagai perlindungan: pola NIK cukup sempit untuk ditebak balik (uji dengan NIK fiktif: 4 detik bila kabupaten dan tanggal lahir diketahui), dan kunci hash yang ikut dibagikan tidak mengubah hal itu. Karena itu salinan berbagi tidak memuat NIK, hash NIK, atau kunci rahasia. Setiap pemilik mempunyai pasangan kunci; kunci publik ikut di salinan agar NIK yang diketik kontributor dapat dienkripsi untuk pemilik (ML-KEM, FIPS 203; bentuk akhirnya di [ADR 0007](0007-salinan-bersama-di-drive.md)), sedangkan kunci rahasia hanya ada di perangkat pemilik dan cadangannya.

## Konsekuensi

- ID proyek dan ID orang harus unik lintas salinan sebelum fitur berbagi dibuat; nomor berurutan `I1`, `I2` tidak cukup.
- Duplikat NIK terdeteksi saat pemilik meninjau usulan, bukan saat kontributor mengetik.
- Pohon hanya bertemu lewat undangan antarkenalan. Pencarian antar orang asing memerlukan server dan keputusan tersendiri.
- Cara membandingkan NIK antarpohon belum diputuskan: kunci hash bersama memungkinkan tiap pihak menebak NIK pihak lain, sedangkan protokol pencocokan privat yang umum belum tahan komputer kuantum.
