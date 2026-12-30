# SambungDulur v1.5.0 — Android

SambungDulur siap menjadi aplikasi Android. Paketnya sudah dibuat dan diuji di emulator. **Aplikasinya belum ada di Play Store**: uji di ponsel nyata dan uji tertutup Google masih harus dijalankan. Sampai saat itu, pasang lewat Chrome seperti biasa.

## Membuka file dari luar aplikasi

- File `.sambung` dan `.ged` bisa dibuka langsung dari pengelola file. Sebelumnya aplikasi terbuka, tetapi filenya diabaikan. Ini juga berlaku untuk aplikasi yang dipasang di komputer lewat Chrome atau Edge.
- Bila aplikasi sedang terbuka, file dan tautan undangan masuk ke jendela yang sama tanpa memuat ulang. Bila Anda sedang mengerjakan sesuatu, file menunggu sampai jendelanya ditutup.

## Perbaikan

- Di Android, cadangan tidak lagi tersimpan dengan nama `.sambung.zip`. Cadangan lama yang bernama begitu tetap bisa dibuka.
- File bernama `.ged` yang tidak berisi silsilah ditolak. Sebelumnya file itu dibuka sebagai pohon kosong.

## Paket Android

- Target Android 16 (API 36). Layar penuh tanpa bilah alamat, dan pembaruan situs langsung sampai ke aplikasi.
- Pohon yang sudah ada di Chrome pada ponsel yang sama langsung terlihat di aplikasi.
- Cara membuat, menguji, dan mengirimnya ada di [panduan Android](ANDROID-DAN-PLAYSTORE.md).

## Yang perlu diketahui

- Membuka file dari luar memerlukan Chrome yang mutakhir. Di versi lama, pakai **Buka** di aplikasi.
- Saat aplikasi dihapus dari ponsel, Chrome bisa menawarkan untuk menghapus datanya. Simpan cadangan lebih dulu.
- Belum diuji di ponsel fisik, Safari, dan Firefox. Login Google di aplikasi Android baru diperiksa sampai halaman masuknya.
