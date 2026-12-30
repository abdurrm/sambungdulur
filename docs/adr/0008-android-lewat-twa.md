---
status: accepted
---

# Aplikasi Android sebagai pembungkus situs

Aplikasi Android dibuat sebagai Trusted Web Activity (TWA) dengan Bubblewrap: paket kecil yang membuka `https://sambungdulur.abdurrm.my.id/` layar penuh memakai Chrome. Aplikasi native atau pembungkus WebView (Capacitor) ditolak. Keduanya membuat tempat penyimpanan kedua yang terpisah dari browser, dan login Google tidak diizinkan di dalam WebView. ID paketnya `id.my.abdurrm.sambungdulur`, kebalikan dari domain yang dimiliki, dan tidak bisa diubah setelah diunggah ke Play. Disetujui pemilik pada 30 Desember 2026.

Proyek Android tidak disimpan di repo. Repo hanya memuat `android/twa-manifest.json` dan skrip yang membuatnya ulang dengan versi Bubblewrap yang tetap, sehingga tidak ada kode Android yang harus dirawat sendiri.

## Konsekuensi

- Data berada di penyimpanan Chrome untuk domain itu. Domain yang lepas berarti aplikasi Android juga tidak bisa dipakai ([ADR 0003](0003-alamat-permanen-domain-sendiri.md)).
- Situs harus menyebut sidik jari setiap kunci yang menandatangani paket di `assetlinks.json`: kunci unggah untuk uji langsung, dan kunci Play App Signing untuk Play Store.
- Kesalahan di situs langsung sampai ke pengguna aplikasi. Tes browser sebelum deploy karena itu juga melindungi aplikasi Android.
- Android mengenali `.sambung` dan `.ged` sebagai `application/octet-stream`. Paket menerima jenis itu dan ZIP, sehingga SambungDulur juga ditawarkan untuk berkas lain yang tidak dikenal; berkas seperti itu ditolak dengan pesan.
