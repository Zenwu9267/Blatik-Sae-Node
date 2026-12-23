import pool from '../config/db.js';

export const findUserByEmail = async (email) => {
    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    return rows[0];
}

export const createUser = async (name, email, hashedPassword, phone, address) => {
    const [result] = await pool.query(
        'INSERT INTO users (name, email, password, phone, address) VALUES (?, ?, ?, ?, ?)', [name, email, hashedPassword, phone || null, address || null]
    );
    return result.insertId;
};

export const updateRefreshToken = async (userId, refreshToken) => {
    await pool.query('UPDATE users SET refresh_token = ? WHERE id = ?', [refreshToken, userId]);
}

export const findUserByRefreshToken = async (refreshToken) => {
    const [rows] = await pool.query('SELECT * FROM users WHERE refresh_token = ?', [refreshToken]);
    return rows[0];
};

// Get all users (for admin)
export const getAllUsers = async () => {
    const [rows] = await pool.query('SELECT id, name, email, role, phone, address, is_active, created_at FROM users ORDER BY created_at DESC');
    return rows;
};

// Get user by ID
export const getUserById = async (userId) => {
    const [rows] = await pool.query('SELECT id, name, email, role, phone, address, is_active, created_at FROM users WHERE id = ?', [userId]);
    return rows[0];
};

// Update user
export const updateUser = async (userId, name, email, phone, address) => {
    const query = 'UPDATE users SET name = ?, email = ?, phone = ?, address = ? WHERE id = ?';
    const [result] = await pool.query(query, [name, email, phone, address, userId]);
    return result;
};

// Jumlah pesanan milik seorang pengguna (semua status).
// Dipakai untuk mencegah penghapusan pengguna yang punya riwayat pesanan.
export const countUserOrders = async (userId) => {
    const [rows] = await pool.query('SELECT COUNT(*) AS total FROM orders WHERE user_id = ?', [userId]);
    return Number(rows[0].total);
};

// Aktifkan / nonaktifkan akun (soft delete): data & pesanannya tetap ada.
export const setUserActive = async (userId, isActive) => {
    const [result] = await pool.query('UPDATE users SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, userId]);
    return result;
};

// Delete user
export const deleteUser = async (userId) => {
    const [result] = await pool.query('DELETE FROM users WHERE id = ?', [userId]);
    return result;
};

// Update password
export const updatePassword = async (userId, hashedPassword) => {
    const [result] = await pool.query('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, userId]);
    return result;
};