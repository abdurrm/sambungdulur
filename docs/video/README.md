# Video demo SambungDulur

[![Tonton video demo](poster.jpg)](sambungdulur-demo.mp4)

**[▶ Tonton `sambungdulur-demo.mp4`](sambungdulur-demo.mp4)** (4 menit 4 detik, 1080p, ±14 MB, bahasa Indonesia). Subtitle tersedia di dalam video dan sebagai berkas terpisah: [`sambungdulur-demo.id.srt`](sambungdulur-demo.id.srt).

Video merekam **aplikasi sungguhan (v1.5.1)** dengan data fiktif keluarga Santoso. Adegan Lengkapi bersama memakai Google Drive tiruan dari tes dan akun fiktif, jadi tidak ada akun Google yang terlihat. Narasi memakai suara **Vivan** (suara pria Indonesia dari ElevenLabs), dengan jeda alami antar kalimat serta jeda tambahan untuk adegan manual, ekspor, ponsel, dan penutup. Audio sumber: [`sambungdulur-demo.narasi.id.mp3`](sambungdulur-demo.narasi.id.mp3). Timestamp subtitle berasal dari data waktu kata ElevenLabs: [`sambungdulur-demo.words.json`](sambungdulur-demo.words.json).

## Bab

| Bab | Isi |
|---|---|
| 1 | Pembuka: mulai tanpa akun, silsilah tersimpan di perangkat sendiri |
| 2 | Mengenal layar dan arti warna cincin foto |
| 3 | Ubah data, tambah pasangan dan anak |
| 4 | Foto dalam lingkaran |
| 5 | Buka GEDCOM / cadangan MyHeritage |
| 6 | Atur generasi dan cari orang (Ctrl+F) |
| 7 | Pengaturan, tema gelap, tata letak manual |
| 8 | Simpan `.sambung`, ekspor GEDCOM, PNG, dokumen teks |
| 9 | Google Drive bila Anda mau, sandi, dan gabungkan salinan |
| 10 | Lengkapi bersama: undang kerabat, tinjau isiannya |
| 11 | Bahasa dan tampilan ponsel (tombol bagikan, menu generasi) |
| 12 | Penutup |

Naskah dan urutan adegan: [`../VIDEO_NARASI.md`](../VIDEO_NARASI.md). Panduan tertulis: [`../PANDUAN.md`](../PANDUAN.md).

## Membuat ulang video

Pakai MP3 narasi dan data kata yang sudah disimpan di folder ini, jadi sintesis suara tidak perlu diulang. Untuk narasi baru, gunakan ElevenLabs **Multilingual v2** dengan suara Vivan dan transkripsikan hasilnya dengan **Scribe**; simpan MP3 dan objek transkrip yang berisi `words` serta `spoken_duration_secs` sebagai:

- `temp/video/elevenlabs-narration.mp3`
- `temp/video/elevenlabs-transcript.json`

Salin juga keduanya ke `docs/video/sambungdulur-demo.narasi.id.mp3` dan `docs/video/sambungdulur-demo.words.json`. Transkrip harus dibuat dari MP3 yang sama persis, tanpa jeda tambahan; `prepare-elevenlabs.mjs` menolak pasangan yang panjangnya berbeda.

Di PowerShell, dari direktori proyek:

```powershell
New-Item -ItemType Directory -Force temp/video | Out-Null
Copy-Item docs/video/sambungdulur-demo.narasi.id.mp3 temp/video/elevenlabs-narration.mp3
Copy-Item docs/video/sambungdulur-demo.words.json temp/video/elevenlabs-transcript.json
node scripts/video/prepare-elevenlabs.mjs
npm run build
npm run preview  # terminal ini tetap berjalan
```

Di terminal kedua, jalankan (untuk merekam situs yang sudah tayang, supaya tautan undangan menampilkan alamat aslinya, isi dulu `$env:BASE_URL = 'https://sambungdulur.abdurrm.my.id/'`):

```powershell
node scripts/video/record.mjs
Copy-Item temp/video/sambungdulur-demo.mp4 docs/video/sambungdulur-demo.mp4 -Force
Copy-Item temp/video/poster.jpg docs/video/poster.jpg -Force
```

`prepare-elevenlabs.mjs` menambahkan jeda pada transisi adegan, menghitung ulang timestamp, dan menyiapkan audio kontinu. `record.mjs` merekam aplikasi melalui Microsoft Edge; `mux.mjs` memasukkan audio dan subtitle ke MP4 sekaligus menulis SRT terpisah. Prasyarat: Node.js 22+, dependensi npm, Microsoft Edge, dan `ffmpeg`/`ffprobe` di PATH. Rekaman hanya memakai data demo keluarga Santoso; jangan gunakan berkas keluarga pribadi.

## Lisensi

Kode repositori berlisensi MIT. Suara dan audio hasil sintesis mengikuti ketentuan ElevenLabs yang berlaku untuk akun pembuatnya.
