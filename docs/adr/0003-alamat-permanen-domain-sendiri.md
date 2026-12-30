---
status: accepted
---

# Alamat permanen di sambungdulur.abdurrm.my.id

Data pengguna tersimpan di browser dan terikat pada origin situs, sehingga alamat perlu ditetapkan sebelum pengguna bertambah. `https://sambungdulur.abdurrm.my.id/` menjadi alamat permanen, dengan DNS di Cloudflare. Tetap di `abdurrm.github.io` sempat dipilih karena gratis, lalu dibatalkan: login Google untuk fase Drive mensyaratkan halaman utama pada domain terverifikasi milik sendiri, dan belum pasti `github.io` diterima. Disetujui pemilik pada 30 Desember 2026.

## Konsekuensi

- Data yang sudah tersimpan di `abdurrm.github.io` tidak ikut pindah sendiri; alamat lama langsung dialihkan tanpa alat pemindahan, karena pemilik adalah satu-satunya pengguna dan sudah mengunduh Cadangan.
- `assetlinks.json` untuk Android berada di akar subdomain ini, sehingga repositori `abdurrm.github.io` tidak diperlukan.
- Masa berlaku `abdurrm.my.id` harus dijaga: bila lepas, pengguna kehilangan akses ke aplikasi dan datanya.
