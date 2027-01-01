# Penyimpanan Tenggat

## Lokasi dan pemisahan data

Rust memperoleh direktori dasar dari `app_local_data_dir()` milik Tauri untuk `com.irfan.tenggat`. Di Windows lokasi standarnya sebagai berikut.

| Lingkungan | Basis data | Cadangan dan ekspor |
| --- | --- | --- |
| Rilis Tauri | `%LOCALAPPDATA%\com.irfan.tenggat\tenggat.db` | `%LOCALAPPDATA%\com.irfan.tenggat\backups\` |
| `npm run tauri dev` atau build debug | `%LOCALAPPDATA%\com.irfan.tenggat\development\tenggat.db` | `%LOCALAPPDATA%\com.irfan.tenggat\development\backups\` |

Mode debug dan runtime Tauri pengembangan selalu memakai subdirektori `development`. WebView pengembangan di `http://localhost:1420` dan WebView rilis dapat memiliki data lokal berbeda. Tenggat hanya membaca sumber di origin yang sedang dibuka.

Pratinjau Vite di browser biasa menulis tugas ke `tenggat.preview.v1`. Jika nilai itu belum ada, pratinjau dapat membaca tugas lama dari origin yang sama. Contoh hanya dibuat pada pratinjau tanpa kedua kunci. Desktop tidak beralih ke adapter browser saat SQLite gagal. Preferensi tampilan dan cadangan `tenggat.demo.v1.backup.<nomor>` tetap di WebView.

## Arsitektur

`useTasks` memilih repositori berdasarkan `isTauri()`. Empat perintah IPC menangani inisialisasi, perubahan satu tugas, transfer, dan ekspor. Rust mengelola satu koneksi SQLite dengan mutex dalam `spawn_blocking`. SQLite memakai WAL, `synchronous=FULL`, foreign key dan batas tunggu kunci tiga detik. Satu transaksi mencakup perubahan tugas dan subtugas. Nomor revisi melindungi perubahan yang lebih baru.

`PRAGMA user_version` melacak skema. Migrasi pertama berada di `src-tauri/migrations/001_initial.sql`.

- `categories` menyimpan tiga kategori bawaan dengan ID tetap.
- `tasks` menyimpan tenggat, penundaan, status, prioritas, deskripsi, revisi, dan waktu dalam milidetik Unix. Tampilan memakai zona waktu lokal.
- `subtasks` menyimpan urutan dan ID unik per tugas. `reminders` menyiapkan data pengingat untuk fase berikutnya.
- `deleted_at` menyembunyikan tugas yang dihapus sambil mempertahankan subtugas dan pengingat untuk Urungkan. Ekspor tugas mencakup tugas yang masih ada, termasuk yang selesai.
- `app_metadata` mencatat keputusan migrasi per lingkungan dan origin, beserta nama cadangan.

## Migrasi dan pemulihan

1. Saat belum ada keputusan untuk origin ini, desktop membaca teks asli `tenggat.demo.v1`. Kunci yang tidak ada tidak menghasilkan penanda. Jika akses gagal, periksa izin dan pilih **Muat ulang tugas**.
2. Pada basis data tanpa riwayat, daftar valid termasuk `[]` diimpor otomatis. Rust membuat berkas unik `legacy-tasks-<milidetik>-<UUID>.json`, menyinkronkan isinya ke disk dan mencocokkan kembali seluruh byte sebelum menulis tugas.
3. Rust membaca kembali setiap tugas dan subtugas untuk membandingkan bidang dan urutan sebelum menetapkan penanda dalam transaksi yang sama. Waktu penyelesaian historis yang tidak diketahui tetap kosong. Kegagalan membatalkan perubahan SQLite. Cadangan yang sudah jadi tetap tersedia.
4. Jika ada riwayat SQLite, data rusak, ID ganda atau kategori asing, tinjau jumlah dan judul terlebih dahulu. Tugas valid dapat diimpor, ID ganda mendapat ID baru, dan entri tidak valid tetap ada di sumber serta cadangan. **Cadangkan tanpa impor** mencatat keputusan melewati sumber tersebut. **Baca ulang** mengulangi pemeriksaan.
5. Setelah keputusan tercatat, SQLite menjadi sumber utama. Menghapus tugas lalu membuka ulang aplikasi tidak memulihkan tugas itu dari data lama.

Jika pencadangan gagal, periksa ruang kosong dan izin tulis. Jika terkunci, tutup instance lain dan coba kembali. Jika basis data rusak, terpotong atau versinya terlalu baru, tutup Tenggat dan simpan salinan direktori beserta berkas WAL dan SHM yang ada. Pertahankan salinan asli. Gunakan versi yang kompatibel atau minta bantuan pemulihan. Ekspor data lama tetap dapat digunakan saat SQLite tidak dapat dibuka, selama lokasi cadangan dapat ditulis.

## Transfer antarlingkungan

Di **Pengaturan → Transfer dan pemulihan**, gunakan **Ekspor data lama** untuk teks asli atau **Ekspor tugas SQLite (JSON)** untuk arsip berversi `tenggat-tasks-<milidetik>-<UUID>.json` termasuk metadata, subtugas dan pengingat. Simpan berkas secara privat karena isinya berupa teks biasa.

Buka lingkungan tujuan, pilih **Impor JSON**, lalu pilih berkas. Pemilihan hanya menampilkan tinjauan. **Batal** tidak mengubah tugas. Entri identik dilewati. Untuk konflik ID atau tugas yang pernah dihapus, pilih lewati atau buat salinan dengan ID baru. Rekaman yang ada tidak ditimpa. Impor terkonfirmasi juga menghasilkan cadangan masukan di lingkungan tujuan.

## Verifikasi aman

Jalankan dari akar repositori. Tes Rust menggunakan direktori sementara, termasuk tes IPC dengan runtime tiruan Tauri. Tes browser memakai profil Chromium sementara dan simulasi IPC. Atur `CHROME_BIN` jika Chrome atau Edge berada di lokasi lain.

~~~powershell
npm.cmd run build
node --test tests/*.mjs
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
npm.cmd run tauri build -- --no-bundle
~~~

Untuk verifikasi manual gunakan akun Windows uji baru atau mesin virtual kosong. Jalankan `npm.cmd run tauri dev`, buat tugas sintetis dengan dua subtugas, centang satu, tunda pengingat, lalu tutup dan buka kembali. Periksa urutan dan statusnya. Coba hapus dan Urungkan. Ekspor JSON ke lingkungan rilis uji yang masih kosong, batalkan satu kali, lalu impor dan pastikan tinjauan berikutnya menandai tugas identik. Jangan gunakan profil pengguna sehari-hari untuk pengujian migrasi.
