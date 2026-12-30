# SambungDulur v1.1.0 — Data aman

Membuka berkas, menutup tab, atau membagikan silsilah tidak lagi menghilangkan data atau membocorkan NIK.

## Data tidak hilang

- **Membuka berkas bertanya dulu** bila pohon yang terbuka punya perubahan yang belum disimpan ke berkas.
- **Pohon sebelumnya bisa dipulihkan** beserta fotonya lewat **Buka → Pulihkan pohon sebelumnya**, juga setelah **Mulai pohon baru**. Satu salinan disimpan; pemulihan bisa dibalik.
- **Penggantian pohon berjalan utuh atau tidak sama sekali.** Kegagalan di tengah pembukaan berkas, misalnya karena penyimpanan penuh, tidak mengubah pohon lama.
- **Dua tab tidak saling menimpa.** Hanya satu tab yang bisa mengubah pohon; tab lain menawarkan **Ubah di sini** dan melanjutkan dari perubahan terakhir.
- **Pengingat cadangan** muncul bila perubahan sudah lebih dari seminggu belum disimpan ke berkas. Browser juga diminta tidak membuang data aplikasi.
- Status *belum disimpan ke file* kini tetap benar setelah halaman dimuat ulang.
- Bila pohon yang tersimpan gagal dibaca, aplikasi mengatakannya dan tidak menimpanya dengan pohon awal.

## NIK tidak ikut terbagikan

- **Simpan** menghasilkan cadangan lengkap untuk diri sendiri. Bila memuat NIK, aplikasi mengatakannya.
- **Ekspor** ke GEDCOM, cabang keturunan, dan salinan `.sambung` tidak memuat NIK, rujukan KK, dan dokumen KK asli kecuali dipilih. **Catatan bebas dan foto tetap ikut**: periksa sebelum berbagi.

## Masukan lewat Google Form

- Form masukan membuka Google Form yang sudah terisi, untuk diperiksa dan dikirim. Tidak perlu akun. Draf issue dan komentar GitHub dihapus.

## Kompatibilitas

- Format `.sambung` tetap versi 3. Pohon yang tersimpan di browser dipakai langsung tanpa migrasi.
