# VANNDIK Game & App Catalog

## Prinsip katalog

- Satu game = satu repository GitHub.
- Satu aplikasi = satu repository GitHub.
- Kode sumber tidak diunggah ulang ke CMS; CMS hanya menyimpan metadata, URL, status publikasi, dan model monetisasi.
- Setiap produk milik VANNDIK harus memiliki URL deployment HTTPS atau URL GitHub Releases HTTPS.
- Produk affiliate harus memakai tracking URL resmi dari program affiliate dan link tujuan asli.
- Produk eksternal hanya ditautkan; jangan meng-embed aplikasi pihak ketiga tanpa izin pemilik.

## Struktur repository game

Setiap level harus berada di folder terpisah di bawah `levels/`. Jangan meletakkan file level langsung di root `levels/`.

```text
game-repository/
├── index.html
├── game.js
├── core/
├── shared/
├── assets/
└── levels/
    ├── level-01/
    │   ├── index.html
    │   ├── config.json
    │   └── assets/
    ├── level-02/
    │   ├── index.html
    │   ├── config.json
    │   └── assets/
    └── level-03/
        ├── index.html
        ├── config.json
        └── assets/
```

Verifikasi CMS mensyaratkan folder bernama `levels/level-01/`, `levels/level-02/`, dan seterusnya; tidak boleh ada file langsung di `levels/`. Setiap folder level harus memiliki salah satu file entry/config: `index.html`, `index.js`, `index.ts`, `main.js`, `main.ts`, `config.json`, atau `manifest.json`.

## Struktur repository aplikasi

Contoh:

```text
app-repository/
├── public/
├── src/
│   ├── components/
│   ├── features/
│   └── services/
├── package.json
└── README.md
```

Atur build command dan output directory sesuai proyek. Contoh umum Astro/Vite: `npm run build` dan `dist`. Untuk HTML statis tanpa build, kosongkan build command dan gunakan output directory `.`.

## Menautkan GitHub ke Cloudflare Pages

1. Pastikan repository GitHub dapat diakses oleh Cloudflare Pages GitHub App.
2. Di VANNDIK CMS, buka Game atau Aplikasi Studio.
3. Pilih **Tautkan Repository GitHub**, isi URL repo, lalu tekan **Verifikasi Repository GitHub**.
4. Isi build command dan output directory sesuai repository.
5. Tekan **Hubungkan & buat Cloudflare Pages**.
6. Setelah project berhasil dibuat, URL `*.pages.dev` otomatis masuk ke kolom Live Deployment URL.
7. Simpan sebagai Draft, lalu setujui publikasi setelah preview/deployment berhasil diuji.

Koneksi otomatis membutuhkan konfigurasi sekali saja di project Pages VANNDIK:
- Secret `CLOUDFLARE_API_TOKEN` dengan izin **Account → Cloudflare Pages → Write**.
- Variable `CLOUDFLARE_ACCOUNT_ID` dengan ID akun Cloudflare pemilik project.
- Pastikan integrasi GitHub Cloudflare telah diberi akses ke repository yang akan ditautkan.

Tambahkan keduanya pada Cloudflare Dashboard → Workers & Pages → project `vanndik` → Settings → Environment variables. Simpan token sebagai secret, bukan variable teks biasa, lalu lakukan deployment ulang agar Pages Functions menerima konfigurasi baru.

Project Pages akan mengikuti production branch repository. Push ke branch tersebut memicu deployment otomatis sesuai integrasi Cloudflare Pages.

## Affiliate dan pencatatan komisi

- Admin memasukkan nama, cover, deskripsi, affiliate tracking URL resmi, link tujuan asli, dan model komisi.
- Pengunjung menekan Mainkan/Download. VANNDIK mencatat klik melalui `/go/{slug}`, lalu meneruskan pengunjung ke affiliate URL.
- Event klik ditampilkan di Monetization Center per game/aplikasi.
- Klik bukan bukti instalasi, pembelian, atau komisi.
- Impor laporan komisi resmi dari jaringan affiliate melalui CSV di Monetization Center. Cantumkan `product_name` agar komisi dapat dikelompokkan per produk.
- Status pending, approved, paid, dan cancelled mengikuti laporan jaringan affiliate. Jangan mengarang nilai komisi.

## Biaya dan batasan

Implementasi ini tidak menambahkan layanan/API berbayar. Cloudflare Pages, GitHub, dan API token tidak dikenakan biaya lisensi tambahan untuk alur dasar ini, tetapi penggunaan tetap tunduk pada kuota dan batas paket gratis masing-masing layanan. Repository yang diverifikasi CMS harus publik pada implementasi saat ini; dukungan repository privat memerlukan autentikasi GitHub server-side tambahan.
