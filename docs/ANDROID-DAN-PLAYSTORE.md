# Android dan Google Play

Diperiksa 30 Desember 2026. Aturan Google Play sering berubah; periksa lagi tautan resminya sebelum mengirim.

| Bagian | Status |
|---|---|
| Memasang lewat browser | Bisa dipakai |
| Paket Android (APK dan AAB, target API 36) | Dibuat dan diuji di emulator |
| Uji di ponsel nyata | Belum |
| Akun Play Console | Belum dibuat |
| Uji tertutup dan rilis di Play Store | Belum |

## Memasang lewat browser

1. Buka [SambungDulur](https://sambungdulur.abdurrm.my.id/) di Chrome Android, bukan di dalam WhatsApp atau Instagram.
2. Buka menu **⋮ → Tambahkan ke layar utama → Instal**.
3. Buka ikonnya sekali saat ada internet. Setelah itu aplikasi berjalan tanpa internet.

Bila menunya tidak ada, pastikan tab bukan Samaran dan aplikasi belum terpasang.

## Cara kerja paket Android

Paketnya adalah *Trusted Web Activity*: aplikasi kecil yang membuka situs SambungDulur layar penuh memakai Chrome. Alasannya ada di [ADR 0008](adr/0008-android-lewat-twa.md).

- **Pembaruan** situs langsung sampai ke aplikasi. Paket baru hanya perlu dikirim bila nama, ikon, jenis berkas, atau target Android berubah.
- **Data tersimpan di Chrome**, bukan di dalam paket. Pohon yang sudah dibuat di Chrome ponsel yang sama langsung terlihat di aplikasi.
- **Saat aplikasi dihapus**, Chrome bisa menawarkan untuk menghapus data situsnya. Simpan cadangan sebelum menghapus aplikasi.
- **Berkas** `.sambung`, `.ged`, dan `.zip` bisa dibuka langsung dari pengelola berkas atau aplikasi lain. Ini memerlukan Chrome yang mutakhir; di versi lama, pakai **Buka** di aplikasi.
- **Tautan undangan** "Lengkapi bersama" membuka aplikasi yang terpasang.

## Membuat paket

Diperlukan: Android SDK (`ANDROID_HOME`, dengan platform dan build-tools 36), JDK 17 (`JAVA_HOME`), dan folder kunci di luar repo (`SAMBUNGDULUR_KEYS`).

```powershell
$env:JAVA_HOME = 'C:\Program Files\Microsoft\jdk-17…'
$env:SAMBUNGDULUR_KEYS = '…'   # berisi unggah.keystore dan sandi.txt
npm run android
```

Hasilnya di `build/android/`: `.apk` untuk dipasang langsung dan `.aab` untuk Play Store. Pengaturannya ada di `android/twa-manifest.json`. Naikkan `appVersionCode` untuk setiap paket yang dikirim ke Play.

**Kunci unggah tidak pernah masuk repo.** Simpan salinannya di tempat lain. Bila hilang, Google bisa menggantinya selama Play App Signing aktif.

### Hubungan situs dan paket

`public/.well-known/assetlinks.json` menyatakan paket mana yang boleh menampilkan situs tanpa bilah alamat. Berkas itu berisi sidik jari kunci unggah, untuk paket yang dipasang langsung. **Setelah paket pertama diunggah ke Play, tambahkan sidik jari *app signing key* dari Play Console**, lalu terbitkan situsnya. Tanpa itu, aplikasi dari Play Store menampilkan bilah alamat.

## Daftar periksa di ponsel nyata

Pakai data fiktif, misalnya [keluarga contoh](demo/keluarga-contoh.ged). Catat jenis ponsel, versi Android, dan versi Chrome.

**Memasang**

- [ ] Salin `sambungdulur-1.5.0.apk` ke ponsel, buka, lalu izinkan pemasangan dari sumber itu.
- [ ] Aplikasi terbuka layar penuh **tanpa bilah alamat**. Bila bilahnya masih ada, tutup aplikasi, tunggu sebentar dengan internet menyala, lalu buka lagi.

**Dasar**

- [ ] Tambah orang, ubah data, lalu tutup dan buka aplikasi. Perubahannya tetap ada.
- [ ] Tema gelap: tulisan di bilah status dan bilah navigasi tetap terbaca.
- [ ] Ambil foto dengan kamera dan pilih foto dari galeri.

**Tanpa internet**

- [ ] Nyalakan mode pesawat, buka aplikasi dari keadaan tertutup, lalu ubah data.
- [ ] Impor KK dari gambar **fiktif** saat mode pesawat. Teksnya terbaca.

**Berkas**

- [ ] **Simpan → Unduh file**. Nama berkasnya berakhiran `.sambung`, bukan `.sambung.zip`.
- [ ] Buka berkas itu dari pengelola berkas. SambungDulur ada di pilihan "Buka dengan".
- [ ] Kirim berkas itu lewat WhatsApp ke diri sendiri, lalu buka dari sana.

**Google Drive**

- [ ] **Simpan → Simpan ke Google Drive**: masuk, simpan, lalu kembali ke aplikasi.
- [ ] Buka cadangan itu lewat **Buka → Google Drive**.
- [ ] Buka tautan undangan "Lengkapi bersama" dari WhatsApp. Tautannya membuka aplikasi, dan berkasnya bisa dipilih di jendela Google.

**Tombol Kembali**

- [ ] Kembali menutup jendela yang terbuka dulu, baru keluar dari aplikasi.
- [ ] Tekan Kembali beberapa kali saat mengunggah ke Drive. Aplikasi tidak keluar.

Laporkan hasilnya di [issue #66](https://github.com/abdurrm/sambungdulur/issues/66) tanpa data keluarga nyata.

## Mengirim ke Play Store

Teks, gambar, dan jawaban formulir sudah disiapkan di [materi Play Store](MATERI-PLAYSTORE.md).

1. **Buat akun** di [Play Console](https://play.google.com/console/signup). Biayanya US$25 sekali bayar, dengan verifikasi identitas. Pemilik akun tidak bisa diganti.
2. **Buat aplikasi**, aktifkan Play App Signing, dan unggah `.aab` ke **uji internal**.
3. **Tambahkan sidik jari** *app signing key* ke `assetlinks.json` dan terbitkan situsnya.
4. **Pasang dari tautan uji internal** dan ulangi daftar periksa. Hapus dulu versi APK, karena tanda tangannya berbeda. Pilih untuk menyimpan data situs bila Chrome bertanya.
5. **Isi** halaman toko, Data safety, rating konten, target usia, dan akses aplikasi.
6. **Uji tertutup.** Akun pribadi yang dibuat setelah 13 November 2023 wajib punya minimal **12 penguji yang ikut 14 hari berturut-turut**. Undang sekitar 15 orang, karena penguji yang keluar lalu masuk lagi mulai dari hari pertama.
7. **Ajukan akses produksi.** Google menanyakan cara merekrut penguji, masukan mereka, dan perubahan yang dibuat. Catat masukan penguji sejak awal. Pemeriksaan biasanya paling lama tujuh hari.

Rujukan resmi: [syarat uji akun pribadi](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en), [target API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en), [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en), [gambar toko](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en), [Digital Asset Links](https://developer.android.com/training/app-links/configure-assetlinks).
