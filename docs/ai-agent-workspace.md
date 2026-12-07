# VANNDIK AI Agent Workspace

## Tujuan

Satu ruang perintah di `/admin/` untuk mengoordinasikan pekerjaan editorial, katalog, SEO, media, analytics, dan operasional. Hasil konten tetap Draft; hanya administrator yang boleh menyetujui publikasi.

## Modul kerja yang didukung

- Berita: ringkasan sumber, susunan naskah, pemeriksaan tanggal, atribusi, dan checklist verifikasi fakta.
- Artikel: outline, pengembangan naskah, penyuntingan, metadata SEO, tautan internal, dan pemeriksaan manfaat/orisinalitas.
- Produk affiliate: ekstraksi data yang diberikan pengguna, ringkasan manfaat, harga yang bersumber, CTA, disclosure affiliate, dan pemeriksaan tautan.
- Aplikasi & tools: ringkasan fitur, platform, developer, tautan resmi, persyaratan, dan label risiko.
- Game: deskripsi, platform, developer/publisher, tautan resmi, dan status ketersediaan.
- Media: metadata aset, alt text, kredit dan bukti lisensi; AI tidak boleh menyatakan hak penggunaan telah terbukti hanya dari prompt.
- SEO & growth: slug, judul SEO, meta description, keyword, struktur heading, dan analisis data yang benar-benar tersedia.
- CMS operations: bantuan pengaturan, backup, navigasi, tema, dan diagnosis berdasarkan API yang tersedia.

## Cara memakai

1. Buka Admin CMS → AI Publishing Assistant.
2. Berikan perintah kerja dengan jenis konten, tujuan, target pembaca, sumber/URL, dan batasan.
3. Jika sudah ada naskah atau deskripsi, gunakan panel Paste materi konten dan pilih Berita, Artikel, Produk Affiliate, Aplikasi & Tools, atau Game.
4. Sistem membuat Draft. Periksa fakta, sumber, hak aset, tautan, harga, dan disclosure sebelum menyimpan atau menerbitkan.
5. Jangan memberi akses agent untuk menghapus, mengubah konfigurasi sensitif, atau menerbitkan konten tanpa konfirmasi administrator.

## Open-source components to evaluate

These are optional local tools, not automatically installed or embedded in Cloudflare Pages:

| Component | Role | Repository | License / notes |
|---|---|---|---|
| Jan | Local LLM desktop runtime and local API | https://github.com/janhq/jan | Apache-2.0 repository; model weights have their own licenses |
| Ollama | Local model runtime and API | https://github.com/ollama/ollama | MIT; downloaded models have separate licenses |
| LangGraph | Stateful multi-step agent orchestration | https://github.com/langchain-ai/langgraph | MIT; suitable for a later dedicated local/hosted worker |
| Browser Use | Local browser automation for research and repetitive web tasks | https://github.com/browser-use/browser-use | MIT library; hosted browser/API services are paid |
| FFmpeg | Audio/video processing and conversion | https://github.com/FFmpeg/FFmpeg | Primarily LGPL; optional GPL components change obligations |
| Upscayl | Local image upscaling | https://github.com/upscayl/upscayl | AGPL-3.0; assess obligations before embedding or redistributing |
| UVR | Local vocal/instrument separation | https://github.com/Anjok07/ultimatevocalremovergui | Verify current repository license and model licenses before redistribution |
| Meetily | Local transcription and meeting/audio summaries | https://github.com/Zackriya-Solutions/meetily | Verify current release/license and model dependencies before deployment |

## Zero-cost policy

- Cloudflare Pages and D1 remain the current hosting/database foundation.
- Keep all external AI providers disabled unless the administrator has verified a free allocation and enabled the corresponding `*_FREE_ONLY=true` guard.
- Never configure paid fallback, billing, auto top-up, or paid API keys as a default.
- A free quota is not an unlimited quota and can change. If the free allocation is exhausted, queue the job or ask the user to run a local model; never silently switch to a paid service.
- Local model inference has no per-request API bill, but still consumes the user's electricity, hardware, storage, bandwidth, and time.
- Do not send private files or credentials to third-party endpoints without explicit approval.

## Safety and quality gates

- Research output must retain source URLs and timestamps. A trend is not proof that a claim is true.
- Price, stock, product specs, app availability, and breaking news must be marked unknown if they cannot be verified from a source.
- Never fabricate citations, authorizations, licenses, ownership, analytics, or affiliate commissions.
- Copyright clearance, platform policy compliance, and monetization eligibility are separate checks. AI review is advisory and cannot replace a rights holder's permission or platform review.
- No automated publishing, account setting changes, destructive action, or spending action. Require explicit administrator confirmation.
- The agent must return a concise report: completed work, sources, fields changed, unresolved checks, and next action.

## Integration boundary

Jan/Ollama and Browser Use run on a user's own computer or a separately managed machine. A Cloudflare Pages function cannot reach `localhost` on the administrator's PC. A future bridge must be explicitly installed, authenticated, origin-restricted, and protected by a per-device secret; do not expose an unauthenticated local model or browser-control port to the public internet.
