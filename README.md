# Blatik-Sae-Node

REST API untuk toko batik **Blatik Sae**: autentikasi, katalog produk, keranjang, pesanan, pembayaran Midtrans, dan statistik dashboard admin.

> Repo ini adalah **backend**. Antarmuka web (Laravel) ada di repo pasangannya: **[Blatik-Sae-Laravel](https://github.com/Aerinnee/Blatik-Sae-Laravel)**.

## Fitur

- Registrasi dan login dengan JWT (access token 15 menit, refresh token 7 hari)
- Pembatasan percobaan login gagal (5 kali per 5 menit per kombinasi IP + email)
- Role `user` dan `admin`; admin bisa mengelola kategori, produk, pengguna, dan pesanan
- Keranjang belanja dan riwayat pesanan
- Pembayaran lewat **Midtrans Snap** lengkap dengan webhook notifikasi dan sinkronisasi status manual
- Stok ditahan selama batas waktu bayar; pesanan `pending` yang lewat batas otomatis menjadi `failed` (job berjalan tiap menit)
- Pengecekan status akun di setiap request: akun yang dinonaktifkan atau dihapus admin langsung ditolak
- Laporan penjualan dan statistik dashboard untuk admin

## Teknologi

| Bagian | Yang dipakai |
|---|---|
| Runtime | Node.js 18+ (ES Modules) |
| Framework | Express 5 |
| Database | MySQL (`mysql2`) |
| Auth | `jsonwebtoken`, `bcrypt` |
| Pembayaran | `midtrans-client` (Snap dan Core API) |
| Lainnya | `cors`, `dotenv`, `nodemon` (dev) |

## Struktur folder

```
Blatik-Sae-Node/
├── index.js              # titik masuk: middleware, CORS, mount route, job
├── config/               # koneksi database (db.js) dan Midtrans (midtrans.js)
├── routes/               # definisi endpoint per modul
├── controllers/          # logika request/response
├── model/                # query SQL
├── middleware/           # verifyToken / verifyAdmin, ratelimit login
├── jobs/                 # expirePendingOrders (penyapu pesanan kedaluwarsa)
├── utils/                # paymentChannel (pemetaan metode bayar)
└── .env.example          # contoh konfigurasi
```

## Prasyarat

- Node.js 18 atau lebih baru
- MySQL 8 (atau MariaDB yang kompatibel)
- Akun [Midtrans Sandbox](https://dashboard.sandbox.midtrans.com/) untuk uji pembayaran

## Cara menjalankan

```bash
# 1. Clone dan masuk folder
git clone https://github.com/Aerinnee/Blatik-Sae-Node.git
cd Blatik-Sae-Node

# 2. Pasang dependensi
npm install

# 3. Salin konfigurasi lalu isi nilainya
cp .env.example .env

# 4. Siapkan database (lihat bagian "Database" di bawah)

# 5. Jalankan dalam mode pengembangan (auto-reload)
npm run dev
```

Kalau berhasil, terminal menampilkan:

```
Server berjalan di port 5000
✅ Koneksi ke database berhasil!
```

Semua endpoint berada di bawah prefix `http://localhost:5000/blatik-sae-node`.

## Variabel lingkungan (`.env`)

| Variabel | Wajib | Keterangan |
|---|---|---|
| `PORT` | tidak | Port server. Default `5000` |
| `DB_HOST` | ya | Host MySQL, mis. `localhost` |
| `DB_USER` | ya | User MySQL |
| `DB_PASS` | ya | Password MySQL (boleh kosong untuk lokal) |
| `DB_NAME` | ya | Nama database |
| `JWT_SECRET` | ya | Kunci penandatangan access token. Pakai string acak yang panjang |
| `JWT_REFRESH_SECRET` | ya | Kunci refresh token. Harus **berbeda** dari `JWT_SECRET` |
| `MIDTRANS_SERVER_KEY` | ya | Server key Midtrans |
| `MIDTRANS_CLIENT_KEY` | ya | Client key Midtrans |
| `STOCK_HOLD_MINUTES` | tidak | Lama stok ditahan dan batas bayar, dalam menit. Default `60` |
| `CORS_ORIGINS` | tidak | Daftar asal browser yang diizinkan, dipisah koma. Default `http://127.0.0.1:8000,http://localhost:8000` |

Buat kunci acak untuk JWT dengan:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

> **Jangan pernah meng-commit `.env`.** File itu sudah masuk `.gitignore`. Hanya `.env.example` yang boleh ada di repo.

## Database

Repo ini memakai MySQL dan memerlukan tabel berikut (struktur kolom persisnya bisa dilihat di folder `model/`):

`users`, `categories`, `products`, `carts`, `cart_items`, `orders`, `order_items`

Catatan penting:

- Tabel `users` perlu kolom `role` (`user` atau `admin`) dan `is_active`. Kalau `is_active` belum ada, API tetap jalan tetapi pengecekan akun nonaktif dilewati.
- Tabel `orders` memakai `order_code` dan `payment_status` dengan nilai `pending`, `paid`, `failed`, atau `cancelled`.
- Untuk membuat admin pertama, daftar akun biasa lewat `POST /auth/register`, lalu ubah kolom `role` akun itu menjadi `admin` langsung di database.

> Taruh skema database (struktur saja, **tanpa data asli**) di `database/schema.sql` agar orang lain bisa membuat tabelnya dengan satu perintah.

## Endpoint API

Prefix semua endpoint: `/blatik-sae-node`. Kolom **Akses**: *publik* tanpa login, *login* butuh header `Authorization: Bearer <accessToken>`, *admin* butuh login dengan role `admin`.

### Auth (`/auth`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| POST | `/auth/register` | publik | Daftar akun (nama, email, password minimal 8 karakter, telepon, alamat) |
| POST | `/auth/login` | publik | Login, mengembalikan access token dan refresh token |
| POST | `/auth/refresh` | publik | Tukar refresh token dengan access token baru |
| GET | `/auth/profile` | login | Cek token dan status akun |

### Kategori (`/category`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| GET | `/category/get_category` | publik | Detail satu kategori |
| GET | `/category/list_categories` | publik | Daftar kategori |
| POST | `/category/create_category` | admin | Tambah kategori |
| POST | `/category/update_category` | admin | Ubah kategori |
| DELETE | `/category/remove_category` | admin | Hapus kategori |

### Produk (`/product`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| GET | `/product/display_product` | publik | Daftar dan pencarian produk |
| GET | `/product/get_product` | publik | Detail satu produk |
| POST | `/product/add_product` | admin | Tambah produk |
| POST | `/product/update_product` | admin | Ubah produk |
| DELETE | `/product/remove_product` | admin | Hapus produk |

### Keranjang (`/cart`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| GET | `/cart` | login | Isi keranjang |
| POST | `/cart/add` | login | Tambah item |
| PUT | `/cart/update` | login | Ubah jumlah item |
| DELETE | `/cart/remove` | login | Hapus item |

### Transaksi dan pembayaran (`/transaction`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| POST | `/transaction/create` | login | Buat transaksi Midtrans Snap dari keranjang |
| POST | `/transaction/check-status` | login | Sinkronkan status pembayaran dari Midtrans |
| POST | `/transaction/notification` | publik (dipanggil Midtrans) | Webhook notifikasi pembayaran |

### Pesanan (`/order`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| GET | `/order/history` | login | Riwayat pesanan milik sendiri |
| GET | `/order/details` | login | Detail satu pesanan |
| PUT | `/order/cancel` | login | Batalkan pesanan |
| GET | `/order/list` | admin | Semua pesanan |
| GET | `/order/report` | admin | Laporan penjualan |
| PUT | `/order/update-status` | admin | Ubah status pembayaran |
| PUT | `/order/update-shipping-status` | admin | Ubah status pengiriman |
| DELETE | `/order/delete` | admin | Hapus pesanan |

### Pengguna (`/user`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| GET | `/user/get` | login | Data akun sendiri |
| PUT | `/user/update` | login | Ubah profil |
| PUT | `/user/change-password` | login | Ganti password |
| GET | `/user/list` | admin | Daftar pengguna |
| PUT | `/user/status` | admin | Aktifkan atau nonaktifkan akun |
| DELETE | `/user/delete` | admin | Hapus akun |

### Dashboard (`/dashboard`)

| Method | Path | Akses | Fungsi |
|---|---|---|---|
| GET | `/dashboard/stats` | admin | Statistik untuk dashboard admin |

Contoh login:

```bash
curl -X POST http://localhost:5000/blatik-sae-node/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"passwordku123"}'
```

## Pembayaran Midtrans

- Mode saat ini adalah **sandbox**: `isProduction = false` di `config/midtrans.js`. Pakai kunci berawalan `SB-Mid-...` dari dashboard sandbox.
- Midtrans harus bisa menjangkau webhook `POST /blatik-sae-node/transaction/notification`. Di Settings → Configuration → **Payment Notification URL** isi dengan URL publik server ini. Untuk pengembangan lokal, buka tunnel (mis. ngrok atau cloudflared) ke port server.
- Kalau webhook terlewat, pelanggan bisa menekan "Cek Status" (`/transaction/check-status`) dan job penyapu juga ikut memeriksa pesanan yang kedaluwarsa.
- Untuk produksi, ubah `isProduction` menjadi `true` dan ganti ke kunci produksi.

## Pesanan kedaluwarsa

Job `jobs/expirePendingOrders.js` berjalan tiap 1 menit. Pesanan `pending` yang melewati `STOCK_HOLD_MINUTES` akan diperiksa ke Midtrans. Kalau ternyata sudah dibayar, statusnya menjadi `paid`. Kalau belum, transaksinya dimatikan dan pesanan menjadi `failed` sehingga stok dilepas. Kalau Midtrans tidak bisa dihubungi, pesanan dilewati dan dicoba lagi menit berikutnya.

## Keamanan

- Simpan semua rahasia di `.env`, jangan di kode atau commit.
- Pakai `JWT_SECRET` dan `JWT_REFRESH_SECRET` yang panjang, acak, dan berbeda. Mengganti keduanya akan memaksa semua pengguna login ulang.
- Atur `CORS_ORIGINS` ke domain frontend yang sebenarnya saat deploy.
- Rate limit login disimpan di memori, jadi hitungannya reset kalau server di-restart.

## Repo terkait

- Frontend: [Blatik-Sae-Laravel](https://github.com/Aerinnee/Blatik-Sae-Laravel)

Urutan menjalankan: nyalakan **backend ini dulu**, baru frontend.

## Lisensi

ISC (sesuai `package.json`).
