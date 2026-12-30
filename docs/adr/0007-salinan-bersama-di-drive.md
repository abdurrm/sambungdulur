---
status: accepted
---

# Salinan bersama di Drive: catatan perubahan, bukan pohon yang saling menimpa

Kerabat melengkapi pohon milik orang lain lewat satu berkas di Drive pemiliknya. Drive tidak bisa mencegah dua orang menimpa pekerjaan satu sama lain: diuji dengan dua akun nyata pada 30 Desember 2026, `If-Match` diabaikan dan unggahan terakhir selalu menang. Yang tetap ada ialah riwayat versinya. Karena itu berkas berisi dasar dari pemilik ditambah catatan perubahan tiap orang, dan setiap versi menyebut versi induknya. Orang berikutnya yang membuka berkas menemukan versi yang tidak dicakup induk mana pun dan menggabungkannya. Dengan begitu dua kiriman bersamaan tidak saling menghilangkan, tanpa server.

Bila dua orang mengisi kolom yang sama dengan jawaban berbeda, salinan memakai yang terbaru dan menyimpan yang lain. Pemilik memilih saat meninjau; kontributor tidak pernah ditanya. Hanya nama akun Google yang dicatat, bukan email.

NIK yang diketik kontributor dienkripsi untuk pemilik dengan X-Wing (ML-KEM-768 digabung X25519) dan AES-256-GCM. Skema gabungan dipilih supaya tetap aman bila salah satunya ternyata lemah. Pustakanya, `@noble/post-quantum`, belum diaudit pihak luar.

Tautan undangan memuat sidik jari kunci pemilik. Tanpa itu, orang yang bisa mengubah berkas dapat menukar kunci publiknya lalu membaca NIK kontributor berikutnya.

## Yang ditolak

- **Satu berkas per kontributor**: pemilik harus mendapat akses ke berkas buatan tiap orang, dan kontributor tidak melihat isian satu sama lain.
- **Kunci (lock) di dalam berkas**: Drive tidak punya operasi yang menjaminnya, dan kunci tertinggal bila aplikasi ditutup.
- **Izin Drive yang lebih luas** supaya berkas undangan langsung terbuka: memberi akses ke seluruh Drive pengguna.

## Konsekuensi

- Dengan izin `drive.file`, berkas undangan tidak terlihat oleh aplikasi sampai kontributor memilihnya satu kali di jendela Google Picker. Kunci API untuk Picker tertulis di kode dan memang publik; pemakaiannya dibatasi ke Picker dan alamat aplikasi.
- Riwayat versi Drive bisa dihapus setelah 30 hari atau 100 versi. Kiriman yang bertabrakan lalu tidak dibuka siapa pun selama itu bisa hilang dari Drive, tetapi masih ada di perangkat pengirimnya.
- Pemilik yang menolak isian baru menariknya dari salinan setelah menekan **Perbarui salinan**. Meninjau saja tidak mengubah apa pun di Drive.
- NIK yang tidak bisa dibuka tetap di salinan sampai pemilik memilih mengeluarkannya; bisa jadi kuncinya ada di perangkat lain.
- Saat pemilik memperbarui salinan, kunci dan namanya ditulis ulang dari perangkatnya.
- Berkas dari versi aplikasi yang lebih baru ditolak, bukan dilewati, supaya aplikasi lama tidak menimpanya.
- Penghapusan oleh kontributor tidak pernah diterapkan ke pohon pemilik; hanya ditampilkan.
- Kunci rahasia ikut di Cadangan, tidak pernah di Ekspor. Tanpa Cadangan, pemilik yang kehilangan perangkatnya harus memulai salinan baru.
- Siapa pun yang boleh mengisi bisa merusak isi berkas atau mengaku dengan nama lain. Pohon pemilik terlindungi karena tidak ada yang masuk tanpa ditinjau, termasuk foto tambahan dan jawaban kedua tentang orang baru. Berkas tidak dipercaya apa adanya: saat dibaca, pohonnya disusun ulang dari kolom yang dikenal dengan jenis nilai yang benar.
- Kontributor bisa membaca daftar akses berkas di Drive, termasuk email orang lain. Ini ditulis di kebijakan privasi.
