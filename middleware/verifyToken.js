import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import pool from '../config/db.js';
dotenv.config();

// Ambil status akun TERBARU dari database. Token JWT berlaku 15 menit, jadi tanpa pengecekan ini
// akun yang baru dinonaktifkan/dihapus admin masih bisa checkout sampai tokennya habis.
// Kalau kolom is_active belum ada (SQL belum dijalankan), semua akun dianggap aktif supaya
// seluruh API tidak ikut mati.
const getAccountState = async (userId) => {
    try {
        const [rows] = await pool.query('SELECT id, role, is_active FROM users WHERE id = ?', [userId]);
        return rows[0] || null;
    } catch (error) {
        if (error.code === 'ER_BAD_FIELD_ERROR') {
            console.warn('Kolom users.is_active belum ada: jalankan SQL-jalankan-dulu.sql. Pengecekan akun nonaktif dilewati.');
            const [rows] = await pool.query('SELECT id, role FROM users WHERE id = ?', [userId]);
            return rows[0] ? { ...rows[0], is_active: 1 } : null;
        }
        throw error;
    }
};

export const verifyToken = (req, res, next) => {
    const authHeader = req.headers['authorization']; // ambil header Authorization
    const token = authHeader && authHeader.split(' ')[1]; // ambil setelah "Bearer "

    if (!token) {
        return res.status(401).json({ message: 'Token tidak ditemukan. Akses ditolak.' });
    }

    jwt.verify(token, process.env.JWT_SECRET, async (err, decoded) => {
        if (err) {
            return res.status(403).json({ message: 'Token tidak valid.' });
        }

        try {
            const account = await getAccountState(decoded.id);

            // Akun sudah dihapus admin. Kode ini dipakai Laravel untuk logout paksa.
            if (!account) {
                return res.status(401).json({
                    code: 'ACCOUNT_NOT_FOUND',
                    message: 'Akun Anda sudah tidak terdaftar. Silakan hubungi admin.'
                });
            }

            // Akun dinonaktifkan admin
            if (Number(account.is_active) === 0) {
                return res.status(403).json({
                    code: 'ACCOUNT_DISABLED',
                    message: 'Akun Anda dinonaktifkan oleh admin, sehingga tidak dapat melakukan transaksi. Silakan hubungi admin.'
                });
            }

            // Role diambil dari database (bukan dari token), jadi perubahan role langsung berlaku
            req.user = { ...decoded, role: account.role };
            next(); // lanjut ke route berikutnya
        } catch (error) {
            console.error('Error verifying account state:', error);
            res.status(500).json({ message: 'Terjadi kesalahan pada server' });
        }
    });
};

// Pakai SETELAH verifyToken: hanya admin yang boleh lewat
export const verifyAdmin = (req, res, next) => {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ message: 'Akses ditolak. Hanya admin yang diizinkan.' });
    }
    next();
};