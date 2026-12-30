---
status: accepted
---

# ID tetap di setiap salinan, dan penggabungan selalu ditinjau

Dua salinan pohon yang diubah terpisah harus bisa disatukan tanpa kehilangan data. Nomor `I1`, `F1` tidak cukup: dua salinan bisa memberi nomor yang sama kepada orang yang berbeda. Karena itu pohon, orang, dan hubungan masing-masing mempunyai ID kedua (`uid`) yang sama di semua salinan. Nomor lama tetap menjadi ID di dalam pohon dan nomor GEDCOM, sehingga ekspor GEDCOM tidak berubah. Disetujui pemilik pada 30 Desember 2026.

Pohon dan berkas lama mendapat `uid` yang dihitung dari isinya, bukan acak, supaya dua perangkat yang membuka berkas lama yang sama memperoleh ID yang sama. NIK sengaja tidak ikut dihitung, karena ID ikut di salinan berbagi dan NIK bisa ditebak balik dari hash ([ADR 0004](0004-pohon-terhubung-dan-kunci-per-pemilik.md)).

Penggabungan tidak pernah otomatis. Orang dengan `uid` sama dianggap orang yang sama; selebihnya hanya disarankan, dengan NIK yang sama sebagai petunjuk terkuat. Bila isi berbeda, nilai di pohon pengguna yang terpilih lebih dulu, dan waktu perubahan hanya menjadi petunjuk. Memilih nilai terbaru secara otomatis ditolak karena yang terbaru belum tentu benar dan jam perangkat bisa salah.

## Konsekuensi

- Pohon di perangkat pindah ke tata letak penyimpanan baru yang menampung beberapa pohon. **Pemindahan ini satu arah**: v1.1 tidak bisa membuka penyimpanan yang sudah dipindahkan. Mundur ke v1.1 memerlukan versi yang mengenal penyimpanan baru. Format berkas `.sambung` tetap versi 3 dan tetap bisa dibuka v1.1.
- Tempat wafat, tanggal nikah, dan perceraian pada pohon lama hanya ada di GEDCOM sumbernya. Pohon tanpa `uid` dianggap dari versi lama, dan ketiga isian itu dibaca dari sumber saat pohon pertama kali dibuka.
- Penghapusan tidak dicatat. Orang yang dihapus di satu salinan tetapi masih ada di salinan lain akan ditawarkan lagi sebagai orang baru.
- Dua berkas lama yang sudah berbeda isinya sebelum v1.2 bisa memperoleh `uid` yang berbeda untuk orang yang sama. Orang itu muncul sebagai saran, bukan digabung sendiri.
- Setelah dua catatan digabung, `uid` yang dilepas disimpan sebagai alias supaya salinan lama tetap dikenali.
