# VANNDIK Animation Studio — External GPU Worker

Worker ini menghubungkan modul Animasi Studio Admin VANNDIK ke ComfyUI pada GPU eksternal. Model komunikasi pull: worker membuka koneksi HTTPS keluar; tidak ada port GPU yang diekspos ke internet.

## Komponen

- UI: halaman Astro Animation Studio dan public/scripts/animation-studio-external.js
- API: functions/api/cms/animation-studio/[[path]].js
- Antrean: D1 CMS_DB yang sudah digunakan CMS
- Penyimpanan video privat: Google Drive VANNDIK Media melalui koneksi Drive CMS yang sudah ada
- Generator: ComfyUI API workflow (Wan 2.2, LTX-2, atau workflow kompatibel)
- Worker: workers/animation-worker/worker.py

Tidak memerlukan bucket R2 tambahan. File video tetap privat di Google Drive dan diputar melalui endpoint admin yang memeriksa sesi CMS.

## Konfigurasi Cloudflare

1. Pastikan integrasi Google Drive di Admin VANNDIK berstatus Connected.
2. Pastikan secret GOOGLE_DRIVE_CLIENT_ID, GOOGLE_DRIVE_CLIENT_SECRET, dan GOOGLE_DRIVE_TOKEN_KEY pada Cloudflare masih aktif. Koneksi Drive tersimpan terenkripsi pada D1.
3. Login ke Admin VANNDIK → Animasi Studio → klik Buat token worker. Token dibuat acak oleh API, hash-nya disimpan di D1, dan token asli hanya ditampilkan sekali. Membuat token baru otomatis mencabut token lama.
4. Salin token tersebut ke environment ANIMATION_WORKER_TOKEN pada mesin GPU.
5. Pertahankan binding D1 CMS_DB yang sudah dipakai CMS. Tabel antrean dan tabel token worker dibuat otomatis saat API pertama kali dipanggil.

Jangan simpan token worker di GitHub atau JavaScript browser. Worker mengambil access token Google Drive sementara dari API VANNDIK setelah autentikasi worker; token tersebut tidak dikirim ke browser.

API ini harus berjalan sebagai Cloudflare Pages Function atau Worker. GitHub Pages sendiri hanya menyajikan file statis dan tidak menjalankan endpoint API. Proyek Cloudflare Pages VANNDIK yang terhubung ke repository sudah menggunakan Functions dan binding CMS_DB.

## Jalur GPU worker eksternal

Rendering Wan 2.1 membutuhkan GPU yang kompatibel. Cloudflare Pages/Workers mengelola Admin, API, autentikasi, antrean, dan akses file; Cloudflare bukan tempat menjalankan ComfyUI/Wan 2.1. Gunakan mesin GPU terpisah yang menjalankan ComfyUI dan worker VANNDIK.

1. Pilih host GPU yang benar-benar memberikan akses GPU NVIDIA dan mengizinkan instalasi model serta proses ComfyUI. Periksa ketersediaan VRAM, durasi sesi, kuota, dan ketentuan platform sebelum menggunakannya.
2. Instal ComfyUI, model Wan 2.1 yang sesuai, dan workflow API. Jangan membuka port ComfyUI ke internet; worker VANNDIK menggunakan koneksi HTTPS keluar untuk mengambil job.
3. Login ke Admin VANNDIK → Animasi Studio dan pastikan backend, D1, serta koneksi Google Drive menunjukkan status siap.
4. Klik **Buat token worker**. Token hanya ditampilkan sekali; simpan sebagai secret environment `ANIMATION_WORKER_TOKEN` pada host GPU. Jangan masukkan token ke notebook publik, Git, atau browser.
5. Atur `VANNDIK_API_BASE`, `ANIMATION_WORKER_TOKEN`, `COMFYUI_URL`, dan `COMFYUI_WORKFLOW_FILE` sesuai host, lalu jalankan `python worker.py`.
6. Pastikan health panel menunjukkan backend dan worker siap. Kirim satu job uji berdurasi pendek, tunggu status selesai, lalu verifikasi preview dan unduhan melalui sesi Admin.

### Notebook Kaggle (opsional, ketersediaan tidak dijamin)

Notebook contoh tersedia di [vanndik-animation-studio-kaggle.ipynb](./kaggle/vanndik-animation-studio-kaggle.ipynb). Notebook ini hanya template untuk sesi Kaggle yang memang diberi akses GPU dan internet. Kuota, izin accelerator, serta ketersediaannya bergantung pada akun dan kebijakan Kaggle. Jika akun menolak permintaan accelerator, jangan menganggap Kaggle dapat dipakai atau mengulanginya sebagai prasyarat; gunakan host GPU lain yang kompatibel. Sesi notebook bersifat sementara, bukan layanan GPU permanen atau worker 24/7.

## Instalasi worker

Gunakan Python 3.10+ pada komputer GPU atau sesi GPU gratis. Instal ComfyUI dan model yang sesuai secara terpisah.

Windows PowerShell:
- python -m venv .venv
- .venv\Scripts\Activate.ps1
- pip install -r requirements.txt

Atur environment:
- VANNDIK_API_BASE=https://vanndik.pages.dev (atau origin preview Cloudflare saat menguji PR)
- ANIMATION_WORKER_TOKEN=secret yang sama dengan Cloudflare
- COMFYUI_URL=http://127.0.0.1:8188
- COMFYUI_WORKFLOW_FILE=workflow_api.json

Ekspor workflow dari ComfyUI menggunakan format API. Pada node teks positif, isi marker persis __VANNDIK_PROMPT__. Pada node negative prompt, isi __VANNDIK_NEGATIVE_PROMPT__. Opsional: gunakan __VANNDIK_SEED__ pada field seed. Workflow harus menghasilkan video melalui node yang muncul sebagai videos atau gifs pada history ComfyUI (misalnya SaveVideo atau VHS Video Combine).

Untuk memisahkan workflow, simpan:
- workflow_wan_api.json untuk Wan 2.2
- workflow_ltx_api.json untuk LTX-2
- workflow_custom_api.json untuk workflow khusus
- workflow_api.json sebagai fallback jika file spesifik belum tersedia

Jalankan python worker.py. Worker mengambil job dari antrean, mengirim workflow ke ComfyUI, mengirim heartbeat selama proses panjang, menunggu hasil, mengunduh output ComfyUI secara streaming ke file sementara (bukan memuat seluruh video ke RAM), lalu mengunggahnya ke folder Google Drive VANNDIK Media memakai sesi resumable per chunk 8 MiB. Jika koneksi terputus, worker menanyakan byte terakhir yang sudah dikonfirmasi Google Drive sebelum melanjutkan, sehingga chunk yang sudah tersimpan tidak dikirim ulang selama proses worker masih hidup. File sementara dibersihkan setelah upload berhasil atau gagal, dan batas ukuran default adalah 2 GiB (`MAX_VIDEO_BYTES`, dapat diubah melalui environment). Setelah upload terverifikasi, worker menandai job selesai. Jika proses gagal, worker meminta retry terkontrol: maksimal dua kali pengulangan setelah percobaan awal. Job yang kehilangan heartbeat lebih dari lima menit dapat diambil ulang oleh worker berikutnya. Worker yang sudah kehilangan kepemilikan menerima HTTP 409 pada heartbeat dan tidak dapat mengubah status job. File tidak dibuat publik dan tidak ada publikasi YouTube.

## ChatGPT MCP (opsional)

VANNDIK menyediakan remote MCP endpoint di `https://vanndik.pages.dev/api/mcp` untuk menghubungkan ChatGPT dengan Animation Studio.

Tools yang tersedia:
- `vanndik_animation_health`: status D1, Google Drive, antrean, dan kebutuhan sesi Kaggle manual.
- `vanndik_list_animation_jobs`: daftar job milik admin yang menghubungkan MCP.
- `vanndik_get_animation_job`: status satu job dan tautan kembali ke halaman Admin.
- `vanndik_create_animation_job`: membuat job prompt-to-video Wan 2.1 (3–5 detik) di antrean privat.

Keamanan:
1. Login ke Admin → Animasi Studio → Buat token ChatGPT MCP.
2. Token hanya ditampilkan sekali. Simpan di credential Bearer pada konfigurasi MCP, jangan di prompt, source code, atau Git.
3. D1 hanya menyimpan SHA-256 token. Token worker Kaggle terpisah dan tidak pernah diekspos ke MCP.
4. Gunakan Cabut token MCP untuk memutus akses. Membuat token baru otomatis mencabut token MCP lama.
5. MCP hanya dapat melihat dan membuat job milik admin yang menerbitkan token. Tidak ada tool untuk menghapus job, membuat file publik, atau menerbitkan konten.

Endpoint ini memakai Streamable HTTP stateless dan memerlukan binding `CMS_DB` yang sama dengan Pages Functions.

**Ketersediaan ChatGPT:** custom MCP connections pada ChatGPT mengikuti ketersediaan paket dan kebijakan akun OpenAI. Akun Free mungkin tidak menampilkan opsi untuk menambahkan custom MCP server. Backend VANNDIK dapat disiapkan lebih dulu, tetapi koneksi ChatGPT baru dapat diuji setelah opsi tersebut tersedia pada akun.

### Perilaku upload video

- Ukuran chunk default 8 MiB (kelipatan 256 KiB sesuai persyaratan Google Drive).
- Video diunduh dari ComfyUI secara streaming ke disk dengan batas default 2 GiB; tidak ditampung seluruhnya di RAM.
- Setelah timeout/koneksi putus, worker mengirim status query ke URL sesi Drive (`Content-Range: bytes */TOTAL`) dan melanjutkan dari `Range` yang dikonfirmasi server.
- Sesi upload berada di memori proses worker. Jika proses worker atau mesin GPU benar-benar berhenti, retry job berikutnya membuat sesi upload baru; pemulihan sesi lintas restart worker belum diklaim.

## Tes end-to-end

1. Login Admin VANNDIK dan buka Admin → Animation Studio.
2. Health harus menampilkan D1 OK, Google Drive terhubung, dan worker token terpasang.
3. Jalankan ComfyUI dan worker pada mesin GPU.
4. Kirim prompt singkat 3–5 detik pada resolusi rendah.
5. Setelah status COMPLETED, preview dan unduh muncul di halaman yang sama.

## Batasan

- Sesi GPU gratis memiliki kuota dan batas waktu; tidak ada jaminan unlimited atau 24/7.
- Google Drive memakai ruang penyimpanan akun dan batas upload Google yang berlaku.
- Worker tahap pertama mendukung prompt-to-video. Upload gambar referensi, multi-shot, audio/lip-sync, dan penyusunan multi-scene adalah tahap integrasi berikutnya.
- Resolusi dan durasi aktual ditentukan workflow/model ComfyUI. Profil Wan 2.1 saat ini menggunakan ukuran dasar per rasio 832×480, 480×832, atau 640×640; nilai resolusi tambahan di UI belum menjadi skala render yang terverifikasi.
- Model weights dan custom nodes tidak disertakan; unduh hanya dari sumber resmi dan periksa lisensinya.
