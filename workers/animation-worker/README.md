# VANNDIK Animation Studio — External GPU Worker

Worker ini menghubungkan modul Animasi Studio Admin VANNDIK ke ComfyUI pada GPU eksternal. Model komunikasi pull: worker membuka koneksi HTTPS keluar; tidak ada port GPU yang diekspos ke internet.

## Komponen

- UI: halaman Astro Animation Studio dan public/scripts/animation-studio-external.js
- API: functions/api/cms/animation-studio/[[path]].js
- Antrean: binding D1 CMS_DB yang sudah dipakai CMS
- File video privat: binding R2 ANIMATION_ASSETS
- Generator: ComfyUI API workflow (Wan 2.2, LTX-2, atau workflow kompatibel)
- Worker: workers/animation-worker/worker.py

## Konfigurasi Cloudflare

1. Buat bucket R2 bernama vanndik-animation-assets.
2. Tambahkan binding R2 dengan nama ANIMATION_ASSETS pada proyek Cloudflare Pages VANNDIK.
3. Tambahkan secret ANIMATION_WORKER_TOKEN dengan nilai acak minimal 32 byte.
4. Pertahankan binding D1 CMS_DB yang sudah digunakan CMS. Tabel cms_animation_jobs dibuat otomatis pada request pertama.

Jangan simpan token worker di GitHub atau JavaScript browser. Atur binding melalui Cloudflare Dashboard, bukan commit file rahasia.

API ini harus berjalan sebagai Cloudflare Pages Function atau Worker. GitHub Pages sendiri hanya menyajikan file statis dan tidak menjalankan endpoint API. Jika situs saat ini masih hanya di GitHub Pages, deploy build dan folder functions ini ke Cloudflare Pages/Workers.

## Instalasi worker

Gunakan Python 3.10+ pada komputer GPU atau sesi GPU gratis. Instal ComfyUI dan model yang sesuai secara terpisah.

Windows PowerShell:
- python -m venv .venv
- .venv\Scripts\Activate.ps1
- pip install -r requirements.txt

Atur environment:
- VANNDIK_API_BASE=https://vanndik.pages.dev (atau origin API Cloudflare yang aktif)
- ANIMATION_WORKER_TOKEN=secret yang sama dengan Cloudflare
- COMFYUI_URL=http://127.0.0.1:8188
- COMFYUI_WORKFLOW_FILE=workflow_api.json

Ekspor workflow dari ComfyUI menggunakan format API. Pada node teks positif, isi marker persis __VANNDIK_PROMPT__. Pada node negative prompt, isi __VANNDIK_NEGATIVE_PROMPT__. Opsional: gunakan __VANNDIK_SEED__ pada field seed. Workflow harus menghasilkan video melalui node yang muncul sebagai videos atau gifs pada history ComfyUI (misalnya SaveVideo atau VHS Video Combine). Simpan sebagai workflow_api.json di folder worker.

Jalankan python worker.py. Worker akan mengambil job, mengirim workflow ke ComfyUI, menunggu hasil, mengunggah video ke R2 privat, dan memperbarui status. Tidak ada publikasi YouTube.

## Tes end-to-end

1. Login Admin VANNDIK dan buka Animasi Studio.
2. Health harus menampilkan D1 OK, R2 tersedia, dan worker token terpasang.
3. Jalankan ComfyUI dan worker pada mesin GPU.
4. Kirim prompt singkat 3–5 detik pada resolusi rendah.
5. Setelah status COMPLETED, preview dan unduh muncul di halaman yang sama.

## Batasan

- Sesi GPU gratis memiliki kuota dan batas waktu; tidak ada jaminan unlimited atau 24/7.
- D1/R2 memiliki batas penggunaan paket gratis.
- Worker tahap pertama mendukung prompt-to-video. Upload gambar referensi, multi-shot, audio/lip-sync, dan penyusunan multi-scene adalah tahap integrasi berikutnya.
- Resolusi hasil ditentukan workflow/model ComfyUI. Nilai resolusi pada UI merupakan metadata target dan tidak mengubah node workflow secara otomatis.
- Model weights dan custom nodes tidak disertakan; unduh hanya dari sumber resmi dan periksa lisensinya.
