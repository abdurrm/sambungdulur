---
status: accepted
---

# Google Drive sebagai pilihan, langsung dari peramban

Pengguna perlu membuka Cadangan di perangkat lain tanpa memindahkan berkas sendiri. SambungDulur tetap tidak mempunyai server, jadi peramban berhubungan langsung dengan Google Drive milik pengguna. Ini mengubah aturan "tidak mengirim data ke jaringan" di CONTRIBUTING: pengiriman boleh terjadi hanya ke Drive milik pengguna, dan hanya saat pengguna menekan tombolnya. Disetujui pemilik pada 30 Desember 2026.

Izin yang diminta hanya `drive.file`, yang mencakup berkas buatan aplikasi ini. Izin yang lebih luas ditolak karena memberi aplikasi akses ke isi Drive lain dan memerlukan pemeriksaan keamanan oleh Google.

Skrip masuk milik Google dijalankan di halaman aplikasi, halaman yang sama dengan data silsilah. Risiko itu diterima karena itulah cara resmi Google untuk aplikasi tanpa server. Untuk membatasinya, skrip baru dimuat setelah jendela Google Drive dibuka, sehingga pengguna yang tidak memakai Drive tidak pernah menjalankannya.

Sinkronisasi otomatis ditolak. Tanpa server, izin masuk hanya berlaku sekitar satu jam dan pembaruannya memerlukan tindakan pengguna, sehingga penyimpanan di latar akan berhenti tanpa disadari.

## Konsekuensi

- Setiap pohon mengingat versi Drive yang isinya sudah tercakup. Versi lain di Drive selalu ditanyakan: gabungkan, ganti, atau batal. Ingatan itu hilang bila pohon diganti atau dipulihkan, karena isinya belum tentu mencakup versi tersebut.
- Drive tidak bisa menolak unggahan bila berkasnya baru saja berubah. Aplikasi memeriksa riwayat versi setelah mengunggah dan menawarkan penggabungan bila ada versi yang tertutup. Versi itu dicatat bersama pohon dan ditanyakan lagi pada simpan berikutnya sampai digabungkan atau diganti.
- Penanda versi tidak pernah disimpan lebih dulu daripada isi pohonnya. Bila pohon gagal disimpan di peramban, penanda juga tidak disimpan, sehingga aplikasi lebih baik bertanya sekali terlalu sering daripada menimpa.
- Penanda "bersandi" dan "memuat dokumen KK asli" melekat pada pohon dan ikut terbawa saat menggabungkan, supaya simpan berikutnya tidak menghilangkannya tanpa peringatan.
- Sandi mengenkripsi seluruh berkas dengan AES-256-GCM dan kunci dari PBKDF2-SHA-256 (600.000 putaran). Sandi yang lupa tidak bisa dipulihkan, dan v1.2 ke bawah tidak bisa membuka berkas bersandi. Berkas tanpa sandi tetap `.sambung` versi 3.
- Nama berkas, jumlah orang, dan kode pohon tetap terbaca di Drive walaupun Cadangan memakai sandi, supaya daftar cadangan bisa ditampilkan.
- Client ID Google tertulis di kode sumber. Nilai itu memang publik; Google membatasi pemakaiannya ke alamat aplikasi. Hasil salinan (fork) di alamat lain memerlukan client ID sendiri.
