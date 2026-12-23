import bcrypt from 'bcrypt';
import { getAllUsers, getUserById, findUserByEmail, updateUser, deleteUser, updatePassword, countUserOrders, setUserActive, updateRefreshToken } from '../model/userModel.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Aktifkan / nonaktifkan akun pelanggan (khusus admin). Pesanan & pendapatan tidak tersentuh.
export const setUserStatus = async (req, res) => {
    const { userId, isActive } = req.body;

    if (!userId || typeof isActive === 'undefined') {
        return res.status(400).json({ message: 'ID pengguna dan status wajib diisi' });
    }

    const active = isActive === true || isActive === 1 || isActive === '1' || isActive === 'true';

    try {
        const user = await getUserById(userId);
        if (!user) {
            return res.status(404).json({ message: 'Pengguna tidak ditemukan' });
        }
        if (user.role === 'admin') {
            return res.status(400).json({ message: 'Akun admin tidak bisa dinonaktifkan' });
        }

        await setUserActive(userId, active);

        if (!active) {
            // Cabut refresh token: perangkatnya tidak bisa memperpanjang sesi lagi
            // (token akses yang sudah terbit habis sendiri dalam maksimal 15 menit)
            await updateRefreshToken(userId, null);
        }

        res.status(200).json({ message: active ? 'Akun berhasil diaktifkan' : 'Akun berhasil dinonaktifkan' });
    } catch (error) {
        console.error('Error setting user status:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Get all users
export const getUsers = async (req, res) => {
    try {
        const users = await getAllUsers();
        res.status(200).json({ data: users });
    } catch (error) {
        console.error('Error getting users:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Get single user
export const getUser = async (req, res) => {
    const { userId } = req.query;

    if (!userId) {
        return res.status(400).json({ message: 'ID pengguna wajib diisi' });
    }

    // Data pengguna hanya boleh dilihat pemiliknya atau admin
    if (req.user.role !== 'admin' && Number(userId) !== Number(req.user.id)) {
        return res.status(403).json({ message: 'Anda tidak berhak melihat data pengguna lain' });
    }

    try {
        const user = await getUserById(userId);
        
        if (!user) {
            return res.status(404).json({ message: 'Pengguna tidak ditemukan' });
        }

        res.status(200).json({ data: user });
    } catch (error) {
        console.error('Error getting user:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Update user
export const editUser = async (req, res) => {
    const { userId, name, email, phone, address } = req.body;

    if (!userId) {
        return res.status(400).json({ message: 'ID pengguna wajib diisi' });
    }

    // Hanya pemilik akun itu sendiri atau admin yang boleh mengubah data pengguna
    if (req.user.role !== 'admin' && Number(req.user.id) !== Number(userId)) {
        return res.status(403).json({ message: 'Anda tidak berhak mengubah data pengguna lain' });
    }

    // Validasi input (jangan percaya validasi di sisi Laravel saja)
    const cleanName = (name ?? '').toString().trim();
    const cleanEmail = (email ?? '').toString().trim();
    const cleanPhone = phone ? phone.toString().trim() : null;
    const cleanAddress = address ? address.toString().trim() : null;

    if (!cleanName) {
        return res.status(400).json({ message: 'Nama wajib diisi' });
    }
    if (!cleanEmail) {
        return res.status(400).json({ message: 'Email wajib diisi' });
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
        return res.status(400).json({ message: 'Format email tidak valid' });
    }
    if (cleanPhone && !/^[0-9]+$/.test(cleanPhone)) {
        return res.status(400).json({ message: 'Nomor telepon hanya boleh berisi angka' });
    }

    try {
        const existingUser = await getUserById(userId);
        if (!existingUser) {
            return res.status(404).json({ message: 'Pengguna tidak ditemukan' });
        }

        // Email tidak boleh sama dengan pelanggan LAIN (milik sendiri boleh)
        const emailOwner = await findUserByEmail(cleanEmail);
        if (emailOwner && Number(emailOwner.id) !== Number(userId)) {
            return res.status(400).json({ message: 'Email sudah digunakan oleh pelanggan lain' });
        }

        await updateUser(userId, cleanName, cleanEmail, cleanPhone, cleanAddress);

        res.status(200).json({ message: 'Pengguna berhasil diperbarui' });
    } catch (error) {
        // Jaga-jaga kalau ada dua permintaan bersamaan dengan email yang sama
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(400).json({ message: 'Email sudah digunakan oleh pelanggan lain' });
        }
        console.error('Error updating user:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Delete user
export const removeUser = async (req, res) => {
    const { userId } = req.body;

    if (!userId) {
        return res.status(400).json({ message: 'ID pengguna wajib diisi' });
    }

    // Cegah admin tidak sengaja menghapus akunnya sendiri
    if (Number(userId) === Number(req.user.id)) {
        return res.status(400).json({ message: 'Anda tidak bisa menghapus akun Anda sendiri' });
    }

    try {
        const existingUser = await getUserById(userId);
        if (!existingUser) {
            return res.status(404).json({ message: 'Pengguna tidak ditemukan' });
        }

        // Pengguna yang punya riwayat pesanan tidak boleh dihapus: pesanannya (dan
        // pendapatan di dashboard) ikut hilang/rusak karena relasi di database.
        const totalOrders = await countUserOrders(userId);
        if (totalOrders > 0) {
            return res.status(409).json({
                message: `Pengguna ini memiliki ${totalOrders} pesanan, jadi tidak bisa dihapus agar riwayat penjualan tidak hilang.`
            });
        }

        await deleteUser(userId);

        res.status(200).json({ message: 'Pengguna berhasil dihapus' });
    } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Update password
export const changePassword = async (req, res) => {
    const { userId, currentPassword, newPassword } = req.body;

    if (!userId || !currentPassword || !newPassword) {
        return res.status(400).json({ message: 'ID pengguna, password saat ini, dan password baru wajib diisi' });
    }

    // Ganti password hanya boleh untuk akun sendiri (admin pun tidak)
    if (Number(req.user.id) !== Number(userId)) {
        return res.status(403).json({ message: 'Anda tidak berhak mengubah password pengguna lain' });
    }

    // Aturan password harus sama dengan registrasi (minimal 8 karakter)
    if (newPassword.toString().length < 8) {
        return res.status(400).json({ message: 'Password baru minimal 8 karakter' });
    }
    if (currentPassword === newPassword) {
        return res.status(400).json({ message: 'Password baru tidak boleh sama dengan password saat ini' });
    }

    try {
        // Import pool directly
        const pool = (await import('../config/db.js')).default;
        const [userRows] = await pool.query('SELECT * FROM users WHERE id = ?', [userId]);
        const user = userRows[0];

        if (!user) {
            return res.status(404).json({ message: 'Pengguna tidak ditemukan' });
        }

        // Verify current password
        const isMatch = await bcrypt.compare(currentPassword, user.password);
        if (!isMatch) {
            return res.status(400).json({ message: 'Password saat ini salah' });
        }

        // Hash new password
        const hashedPassword = await bcrypt.hash(newPassword, 10);

        // Update password
        await updatePassword(userId, hashedPassword);

        res.status(200).json({ message: 'Password berhasil diperbarui' });
    } catch (error) {
        console.error('Error updating password:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};