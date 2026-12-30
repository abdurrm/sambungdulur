# Roadmap SambungDulur

Diperbarui 30 Desember 2026. Rilis terakhir: v1.5.0. Kotak kosong berarti belum dikerjakan; kotak dicentang setelah diuji.

**Tujuan jangka panjang:** setiap orang menyusun silsilahnya sendiri, lalu silsilah-silsilah itu bertemu menjadi [pohon besar](../GLOSSARY.md) tanpa ada yang kehilangan kepemilikan atas datanya.

| Versi | Isi | Status |
|---|---|---|
| v1.0.1 | Pasangan lama, impor KK, ekspor cabang | Rilis |
| **v1.1** | Data aman | Rilis |
| **v1.2** | Fondasi gabung | Rilis |
| **v1.3** | Google Drive | Rilis |
| **v1.4** | Lengkapi bersama | Rilis |
| **v1.5** | Android | Paket siap; belum di Play Store |
| v1.6 | Pohon terhubung | Belum |

Urutan ini mengikuti ketergantungan: berbagi tidak aman sebelum data lokal aman, dan perubahan dari dua salinan tidak bisa digabung sebelum setiap orang mempunyai ID yang unik.

## v1.1 — Data aman

Membuka berkas, menutup tab, atau membagikan silsilah tidak boleh menghilangkan data atau membocorkan NIK.

- [x] Membuka berkas meminta konfirmasi bila ada perubahan yang belum disimpan ke berkas.
- [x] Pohon sebelumnya beserta fotonya disimpan otomatis dan bisa dipulihkan.
- [x] Penggantian pohon berjalan utuh atau tidak sama sekali.
- [x] Browser diminta tidak membuang data, dan pengguna diingatkan membuat cadangan.
- [x] Dua tab tidak saling menimpa.
- [x] Cadangan memuat NIK dengan peringatan; salinan berbagi dan GEDCOM tanpa NIK kecuali dipilih.
- [x] Masukan dikirim lewat Google Form, tanpa akun GitHub.
- [x] Tes browser berjalan sebelum deploy.
- [x] Aplikasi pindah ke `sambungdulur.abdurrm.my.id` ([ADR 0003](adr/0003-alamat-permanen-domain-sendiri.md)).

**Selesai bila** kegagalan di tengah pembukaan berkas tidak mengubah pohon lama, dan tidak ada ekspor untuk orang lain yang memuat NIK tanpa dipilih.

## v1.2 — Fondasi gabung

- [x] ID proyek dan ID orang yang unik lintas salinan, dengan migrasi untuk pohon dan berkas lama. Nomor GEDCOM asli tetap dipertahankan saat ekspor ([ADR 0005](adr/0005-id-tetap-dan-penggabungan-ditinjau.md)).
- [x] Waktu perubahan terakhir per orang dan hubungan.
- [x] Beberapa pohon dalam satu perangkat; membuka berkas tidak lagi mengganti pohon yang ada.
- [x] Saran kemungkinan duplikat. NIK sama menjadi petunjuk terkuat; bila kosong dipakai nama, orang tua, dan tanggal lahir.
- [x] Gabung duplikat dengan peninjauan per kolom dan hubungan, dan bisa diurungkan. Tidak pernah otomatis.
- [x] NIK ganda diperiksa saat impor GEDCOM.
- [x] Kolom tempat wafat, tanggal nikah, dan perceraian.

**Selesai bila** dua salinan pohon yang diubah terpisah bisa digabung tanpa ID bentrok dan tanpa kehilangan data.

## v1.3 — Google Drive

- [x] Login Google sebagai pilihan; pemakaian tanpa akun tetap penuh.
- [x] Simpan dan buka Cadangan di Drive pengguna, dengan izin hanya untuk berkas yang dibuat lewat aplikasi (`drive.file`, [ADR 0006](adr/0006-google-drive-tanpa-server.md)).
- [x] Sandi opsional untuk Cadangan. Sandi yang lupa tidak bisa dipulihkan.
- [x] Penanganan token kedaluwarsa, izin dicabut, logout, dan luring. Tanpa server, pembaruan token memerlukan tindakan pengguna, jadi tidak ada sinkronisasi latar.
- [x] Versi di Drive yang lebih baru terdeteksi sebelum ditimpa.
- [x] Halaman kebijakan privasi, dan ADR yang mengubah aturan "tanpa jaringan" di CONTRIBUTING.
- [ ] Verifikasi merek Google.

**Selesai bila** Cadangan dari satu perangkat bisa dibuka di perangkat lain, dan konflik versi tidak pernah ditimpa diam-diam.

## v1.4 — Lengkapi bersama

- [x] Pemilik membuat salinan bersama di Drive untuk satu cabang atau seluruh pohon.
- [x] Kontributor langsung mengedit berkas bersama itu: mengisi, mengoreksi, dan menambah orang atau hubungan.
- [x] Pemilik meninjau perbedaannya sebelum pohon utama berubah. Orang yang dihapus di salinan hanya tampil sebagai catatan.
- [x] Perubahan bersamaan dari dua kontributor tidak saling menimpa ([ADR 0007](adr/0007-salinan-bersama-di-drive.md)).
- [x] NIK yang diketik kontributor dienkripsi untuk pemilik dan dicocokkan di perangkat pemilik ([ADR 0004](adr/0004-pohon-terhubung-dan-kunci-per-pemilik.md)).
- [x] Penerima bisa menyalinnya menjadi pohon miliknya sendiri, lalu membagikannya kembali bila mau.

Drive memberi aplikasi akses per pengguna dan per berkas, sehingga kontributor perlu memilih berkas bersama itu satu kali saat pertama membuka.

- [ ] Dicoba 3–5 kerabat dengan keluarga sungguhan.

**Selesai bila** 3–5 kerabat melengkapi data tanpa dibantu.

## v1.5 — Android

- [x] Paket TWA, `assetlinks.json` di akar domain, dan target API 36 ([ADR 0008](adr/0008-android-lewat-twa.md)).
- [x] File yang dibuka dari luar sampai ke aplikasi.
- [x] Materi toko dan rancangan jawaban Data safety ([materi](MATERI-PLAYSTORE.md)).
- [ ] Uji di ponsel Android fisik, termasuk OCR, Drive, dan pemakaian luring.
- [ ] Akun Play Console, lalu uji tertutup dengan 12 penguji selama 14 hari.

Rincian ada di [panduan Android](ANDROID-DAN-PLAYSTORE.md).

**Selesai bila** aplikasi terpasang dari Play Store dan lolos uji di ponsel nyata.

## v1.6 — Pohon terhubung

- [ ] Pemilik mengundang pemilik lain yang dikenalnya; keduanya menyetujui.
- [ ] Orang yang sama di kedua pohon ditawarkan sebagai kandidat, lalu ditautkan setelah dikonfirmasi.
- [ ] Pohon besar tampil sebagai gabungan; setiap pohon tetap milik pemiliknya dan tautan bisa dilepas.

Harus diputuskan sebelum fase ini dikerjakan: cara membandingkan NIK antarpohon, data orang hidup dan anak yang terlihat oleh pihak lain, serta apa yang tersisa setelah tautan dilepas.

## Ditahan

| Usulan | Dibuka kembali bila |
|---|---|
| Peta (#30, #1) | Cukup banyak orang mempunyai data tempat |
| Edit bersama waktu nyata | Mengedit berkas bersama terbukti tidak cukup |
| Pencarian pohon milik orang asing | v1.6 terbukti dipakai, dan kebutuhan server serta kewajiban hukum data pribadi sudah dikaji |

## Selesai: v1.0.1

- **Pasangan dari orang yang sudah ada**, termasuk kerabat jauh, tanpa membuat orang ganda.
- **Impor KK** dari PDF atau gambar dengan orang acuan, OCR lokal, dan peninjauan sebelum diterapkan ([ADR 0001](adr/0001-identitas-orang-dan-sumber-kk.md)).
- **Ekspor cabang keturunan** yang konsisten di semua format ([ADR 0002](adr/0002-ekspor-cabang-sebagai-salinan-terbatas.md)).

OCR menghasilkan draf yang bisa keliru dan bukan verifikasi identitas. Ponsel fisik dan semua variasi KK belum diuji. Hasil pengujian ada di [TEST_REPORT.md](../TEST_REPORT.md), dan rincian rilis di [catatan v1.0.1](RELEASE-v1.0.1.md).
