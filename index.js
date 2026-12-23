import express from 'express';
import dotenv from 'dotenv';
import authRoutes from './routes/authRoutes.js';
import categoryRoutes from './routes/categoryRoutes.js';
import productRoutes from './routes/productRoutes.js';
import transactionRoutes from './routes/transactionRoutes.js';
import cartRoutes from './routes/cartRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import userRoutes from './routes/userRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import pool from './config/db.js';
import { startExpirePendingOrdersJob } from './jobs/expirePendingOrders.js';
import cors from 'cors';

dotenv.config();

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true })); // ← WAJIB UNTUK FORM HTML

// CORS hanya untuk BROWSER: izinkan alamat aplikasi Laravel saja.
// - Daftar asal diatur lewat .env Node:  CORS_ORIGINS=https://tokoanda.com,https://www.tokoanda.com
//   (default: Laravel lokal, http://127.0.0.1:8000 dan http://localhost:8000)
// - Permintaan TANPA header Origin (Laravel server-ke-server, webhook Midtrans, Postman/curl)
//   bukan urusan CORS dan tetap diterima; keamanannya tetap dijaga token (verifyToken/verifyAdmin).
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://127.0.0.1:8000,http://localhost:8000')
    .split(',')
    .map(origin => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(null, false); // asal lain: tidak diberi izin (browser yang memblokir)
    },
    methods: ["GET", "POST", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
}));


app.use('/blatik-sae-node/auth', authRoutes);
app.use('/blatik-sae-node/category', categoryRoutes);
app.use('/blatik-sae-node/product', productRoutes);
app.use('/blatik-sae-node/transaction', transactionRoutes);
app.use('/blatik-sae-node/cart', cartRoutes);
app.use('/blatik-sae-node/order', orderRoutes);
app.use('/blatik-sae-node/user', userRoutes);
app.use('/blatik-sae-node/dashboard', dashboardRoutes);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`Server berjalan di port ${PORT}`);
    // Pesanan pending yang lewat batas bayar otomatis menjadi 'failed' (tanpa perlu dicek admin)
    startExpirePendingOrdersJob();
});

// tes koneksi database
(async () => {
    try {
        const conn = await pool.getConnection();
        console.log('✅ Koneksi ke database berhasil!');
        conn.release();
    } catch (err) {
        console.error('❌ Gagal terhubung ke database:', err.message);
    }
})();