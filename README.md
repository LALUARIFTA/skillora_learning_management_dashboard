# Skillora — Learning Management Dashboard

Dibuat oleh [Lalu Arif Trasna Ashari](https://github.com/LALUARIFTA) · [Portofolio](https://porto.laluarif.site/)

Template frontend responsif untuk dashboard pembelajaran. Dashboard, kursus, tugas, jadwal, aktivitas, pesan, dan pengaturan bisa dicoba tanpa login.

**[Buka demo Skillora](https://laluarifta.github.io/skillora_learning_management_dashboard/)** · **[Gunakan template di GitHub](https://github.com/LALUARIFTA/skillora_learning_management_dashboard/generate)**

## Preview

![Preview dashboard Skillora: ringkasan progres, kursus, tugas, dan jadwal](docs/images/skillora-preview.png)

## Jalankan lokal

Butuh Node.js 22.12+ dan npm.

```sh
npm ci
npm run dev
```

Buka alamat yang ditampilkan Vite. Untuk menguji hasil yang akan dipublikasikan:

```sh
npm run build
npm run preview
```

## Struktur proyek

```text
.github/workflows/pages.yml  # Deployment GitHub Pages
index.html                   # Shell dashboard dan navigasi
src/
  dashboard.js               # Tampilan dan interaksi dashboard
  data/demo.js               # Data awal yang dapat disesuaikan
  styles/dashboard.css       # Tailwind dan gaya khusus Skillora
  ui/icons.js                # Ikon Lucide yang dipakai dashboard
public/
  avatars/                   # Foto profil data demo
  favicon.svg

docs/images/                  # Screenshot untuk README
```

Ubah contoh kursus, tugas, jadwal, dan profil di `src/data/demo.js`. Pengaturan tema ada di `tailwind.config.js` dan `src/styles/dashboard.css`.

## Publikasikan salinan Anda

1. Klik **Use this template** untuk membuat repo baru.
2. Di repo baru, buka **Settings → Pages** dan pilih **GitHub Actions** sebagai sumber.
3. Jalankan workflow **Deploy Skillora to GitHub Pages** di tab **Actions**, atau push ke branch `main`. URL situs muncul di **Settings → Pages** setelah deploy berhasil.

Hasil `npm run build` juga bisa diunggah ke hosting statis lain dari folder `dist/`.

Skillora adalah demo frontend. Perubahan disimpan di browser (`localStorage`), bukan di server. Pesan dan upgrade premium adalah simulasi: tidak ada pengiriman pesan atau pembayaran. Gunakan **Settings → Reset Data Default** untuk mengembalikan data contoh.

[Lisensi font, ikon, dan pustaka frontend](public/third-party-notices.txt).
