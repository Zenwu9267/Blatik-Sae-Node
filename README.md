# Blatik-Sae-Node

Backend (API) untuk toko batik **Blatik Sae**. Bagian ini mengurus data di belakang layar: login, produk, keranjang, pesanan, dan pembayaran lewat Midtrans.

> Ini **bukan tampilan web**. Tampilan webnya ada di repo [Blatik-Sae-Laravel](https://github.com/Zenwu9267/Blatik-Sae-Laravel). Jalankan backend ini dulu, baru webnya.

## Apa saja yang bisa dilakukan

- Daftar akun dan login
- Admin mengelola produk, kategori, pengguna, dan pesanan
- Keranjang belanja dan riwayat pesanan
- Pembayaran lewat Midtrans (mode uji coba)
- Pesanan yang tidak dibayar sampai batas waktu otomatis dibatalkan
- Laporan penjualan untuk admin

## Yang perlu dipasang terlebih dahulu

1. **Node.js** versi 18 atau lebih baru ([nodejs.org](https://nodejs.org)). Cek dengan `node -v`.
2. **MySQL** (paling mudah lewat XAMPP atau Laragon).
3. Akun **Midtrans Sandbox** (gratis) di [dashboard.sandbox.midtrans.com](https://dashboard.sandbox.midtrans.com/) untuk uji pembayaran.

## Cara menjalankan

**1. Unduh proyek**
```bash
git clone https://github.com/Zenwu9267/Blatik-Sae-Node.git
cd Blatik-Sae-Node
```

**2. Pasang dependensi** (semua library yang dibutuhkan)
```bash
npm install
```

**3. Buat file `.env`** dengan menyalin contohnya
```bash
cp .env.example .env
```
Di CMD Windows pakai: `copy .env.example .env`

**4. Isi file `.env`** (lihat tabel di bawah)

**5. Siapkan database.** Buat database kosong di MySQL dengan nama yang sama seperti `DB_NAME`, lalu impor file SQL berisi tabelnya. Tabel yang dipakai: `users`, `categories`, `products`, `carts`, `cart_items`, `orders`, `order_items`.

**6. Jalankan**
```bash
npm run dev
```

Kalau berhasil, muncul tulisan ini di terminal:
```
Server berjalan di port 5000
✅ Koneksi ke database berhasil!
```

## Isi file `.env`

| Nama | Diisi dengan |
|---|---|
| `PORT` | Nomor port, biarkan `5000` |
| `DB_HOST` | Alamat MySQL, biasanya `localhost` |
| `DB_USER` | Username MySQL, biasanya `root` |
| `DB_PASS` | Password MySQL (kosongkan kalau tidak ada) |
| `DB_NAME` | Nama database yang kamu buat |
| `JWT_SECRET` | Teks acak yang panjang (lihat tips di bawah) |
| `JWT_REFRESH_SECRET` | Teks acak panjang lain, **harus beda** dari `JWT_SECRET` |
| `MIDTRANS_SERVER_KEY` | Server key dari dashboard Midtrans Sandbox (awalan `SB-Mid-server-`) |
| `MIDTRANS_CLIENT_KEY` | Client key dari dashboard Midtrans Sandbox (awalan `SB-Mid-client-`) |
| `STOCK_HOLD_MINUTES` | Batas waktu bayar dalam menit. Kalau dikosongkan, otomatis 60 |
| `CORS_ORIGINS` | Alamat web Laravel. Untuk lokal biarkan seperti di `.env.example` |

**Tips membuat teks acak** untuk `JWT_SECRET` (jalankan dua kali, satu untuk tiap kunci):
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

> **Penting:** jangan pernah mengunggah file `.env` ke GitHub. Isinya rahasia. Yang boleh diunggah hanya `.env.example`.

## Daftar alamat API

Semua alamat diawali `http://localhost:5000/blatik-sae-node`.

| Bagian | Untuk apa | Siapa yang boleh |
|---|---|---|
| `/auth` | Daftar, login, perpanjang sesi | Semua orang |
| `/product` | Lihat produk | Semua orang (tambah/ubah/hapus: admin) |
| `/category` | Lihat kategori | Semua orang (tambah/ubah/hapus: admin) |
| `/cart` | Keranjang belanja | Harus login |
| `/transaction` | Mulai pembayaran dan cek status | Harus login |
| `/order` | Riwayat dan pembatalan pesanan | Harus login (kelola semua pesanan: admin) |
| `/user` | Profil dan ganti password | Harus login (kelola pengguna: admin) |
| `/dashboard` | Statistik | Admin |

"Harus login" artinya setiap permintaan menyertakan token dari hasil login. Daftar lengkap tiap alamat ada di folder `routes/`.

## Membuat akun admin pertama

1. Daftar akun biasa lewat halaman register di web (atau `POST /auth/register`).
2. Buka tabel `users` di MySQL, ubah kolom `role` akun itu dari `user` menjadi `admin`.

## Soal pembayaran Midtrans

Mode yang dipakai adalah **sandbox** (uji coba, uang tidak sungguhan). Saat dijalankan di komputer sendiri, Midtrans tidak bisa mengirim kabar "sudah dibayar" ke komputermu otomatis. Solusinya: setelah membayar, tekan tombol **Cek Status** di halaman web, maka status pesanan diperbarui.

## Masalah yang sering muncul

| Gejala | Penyebab dan solusi |
|---|---|
| `Gagal terhubung ke database` | MySQL belum menyala, atau `DB_HOST`, `DB_USER`, `DB_PASS`, `DB_NAME` di `.env` salah |
| `Port 5000 sudah dipakai` | Ganti nilai `PORT` di `.env`, lalu sesuaikan juga alamat API di web |
| `Terlalu banyak percobaan login` | Salah password 5 kali. Tunggu 5 menit |
| Semua pengguna tiba-tiba logout | `JWT_SECRET` diganti. Itu wajar, tinggal login ulang |

## Repo pasangan

- Tampilan web: [Blatik-Sae-Laravel](https://github.com/Zenwu9267/Blatik-Sae-Laravel)
