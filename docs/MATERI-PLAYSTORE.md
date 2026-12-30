# Materi Play Store

Rancangan untuk disalin ke Play Console. Gambar ada di [`android/store/`](../android/store/), dibuat dengan `npm run store` memakai keluarga fiktif.

## Halaman toko

| Isian | Isi |
|---|---|
| Nama (maks. 30) | SambungDulur: Pohon Keluarga |
| Deskripsi singkat (maks. 80) | Susun silsilah keluarga di ponsel, tanpa internet dan tanpa iklan. |
| Bahasa bawaan | Indonesia |
| Kategori | Produktivitas |
| Situs | https://sambungdulur.abdurrm.my.id/ |
| Kebijakan privasi | https://sambungdulur.abdurrm.my.id/privasi.html |

**Deskripsi lengkap** (maks. 4.000):

> SambungDulur membantu Anda menyusun silsilah keluarga, dari kakek buyut sampai cicit.
>
> SUSUN POHON KELUARGA
> • Tambahkan orang tua, saudara, pasangan, dan anak langsung dari kartunya.
> • Catat tanggal, tempat, pekerjaan, biografi, dan foto.
> • Batasi jumlah generasi supaya pohon besar tetap mudah dibaca.
>
> TERSIMPAN DI PERANGKAT ANDA
> • Berjalan tanpa internet setelah pertama kali dibuka.
> • Tanpa iklan dan tanpa pelacakan. Akun tidak diperlukan.
> • Baca Kartu Keluarga dari PDF atau foto. Pembacaannya terjadi di ponsel, dan Anda memeriksa hasilnya sebelum disimpan.
>
> CADANGAN DAN BERBAGI
> • Simpan cadangan sebagai file, atau ke Google Drive milik Anda sendiri. Sandi bisa ditambahkan.
> • Undang kerabat untuk melengkapi silsilah. Isian mereka Anda tinjau dulu sebelum masuk ke pohon Anda.
> • Gabungkan dua silsilah dan periksa orang yang kemungkinan sama.
>
> BUKA DAN EKSPOR
> • Buka file GEDCOM dan cadangan MyHeritage Family Tree Builder.
> • Ekspor ke PNG, JPEG, SVG, GEDCOM, atau dokumen teks.
>
> Tersedia dalam bahasa Indonesia, Jawa, dan Inggris. Kode sumbernya terbuka.
>
> Google Drive dan "Lengkapi bersama" memerlukan akun Google dan internet. Aplikasi ini memerlukan Chrome atau browser lain yang mendukung.

## Data safety

Google menghitung data sebagai "dikumpulkan" bila keluar dari perangkat, walaupun pengembang tidak menerimanya. Cadangan ke Google Drive dan "Lengkapi bersama" termasuk, karena tidak selalu bersandi. Karena itu jawabannya **bukan** "tidak mengumpulkan data". Data yang hanya diolah di perangkat tidak perlu disebut.

| Pertanyaan | Jawaban |
|---|---|
| Mengumpulkan atau membagikan data? | Ya |
| Dienkripsi saat dikirim? | Ya (HTTPS) |
| Pengguna bisa meminta penghapusan? | Ya: hapus berkas di Google Drive sendiri; caranya ada di kebijakan privasi |
| Dibagikan ke pihak ketiga? | Tidak. Pengiriman terjadi hanya atas tindakan pengguna, ke Drive miliknya |

Semua jenis di bawah: **dikumpulkan, pilihan (tidak wajib), tujuan "App functionality"**, tidak diolah sesaat.

| Jenis data | Sebab |
|---|---|
| Nama | Nama orang di silsilah; nama akun Google di salinan bersama |
| Alamat email | Alamat kerabat yang diundang dikirim ke Google; email akun dibaca untuk ditampilkan |
| Political or religious beliefs | Kolom agama |
| User IDs | NIK, karena nomor itu menunjuk ke satu orang |
| Other info | Tanggal lahir, jenis kelamin |
| Foto | Foto orang di silsilah |
| Files and docs | Dokumen KK asli, bila pengguna memilih menyertakannya |
| Other user-generated content | Biografi dan catatan |

Jangan mencentang lokasi, kontak, analitik, atau iklan: aplikasi tidak memakainya. Periksa lagi tabel ini bila fitur yang mengirim data berubah.

## App content

| Bagian | Jawaban |
|---|---|
| Iklan | Tidak ada |
| Akses aplikasi | Semua fungsi utama tersedia tanpa masuk. Google Drive dan "Lengkapi bersama" memakai akun Google penguji sendiri |
| Target usia | 18 tahun ke atas |
| Rating konten | Kategori alat/produktivitas; tanpa kekerasan, judi, atau konten seksual. Pengguna bisa berbagi isian dengan orang yang diundangnya |
| Aplikasi pemerintah, keuangan, kesehatan, berita | Bukan |

Aplikasi ini membaca Kartu Keluarga, tetapi bukan layanan pemerintah dan tidak terhubung ke Dukcapil. Bila peninjau menanyakannya, jelaskan bahwa pembacaan terjadi di perangkat dan hasilnya bukan verifikasi identitas.

## Undangan untuk penguji

> Halo! Saya sedang menguji aplikasi silsilah keluarga, SambungDulur, dan perlu bantuan 14 hari.
>
> Caranya:
> 1. Kirimkan alamat Gmail yang dipakai di Play Store ponsel Android Anda.
> 2. Buka tautan uji yang saya kirim, lalu tekan "Jadi penguji".
> 3. Pasang aplikasinya dari Play Store dan pakai beberapa kali.
> 4. **Jangan keluar dari program uji selama 14 hari**, karena hitungannya mulai lagi dari awal.
>
> Coba: menambah beberapa orang, memasang foto, menyimpan cadangan, dan membukanya lagi tanpa internet. Bila ada yang membingungkan, kirim lewat tombol Masukan di aplikasi atau langsung ke saya.
>
> Boleh memakai nama karangan. Data yang Anda isi tersimpan di ponsel Anda, bukan di saya.

Simpan daftar alamat email hanya di Play Console, tidak di repo atau issue.
