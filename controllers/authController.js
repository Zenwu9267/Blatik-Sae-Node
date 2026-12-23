import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import bcrypt, { hash } from 'bcrypt';
dotenv.config();

import { createUser, findUserByEmail, findUserByRefreshToken, updateRefreshToken } from '../model/userModel.js';

export const register = async (req, res) => {
    const { name, email, password, phone, address } = req.body;

    if (!name || !email || !password) {
        return res.status(400).json({ message: 'Nama, email, dan password wajib diisi.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ message: 'Format email tidak valid.' });
    }
    if (password.length < 8) {
        return res.status(400).json({ message: 'Password minimal 8 karakter.' });
    }

    try {
        // cek apakah email sudah terdaftar
        const existingUser = await findUserByEmail(email);
        // console.log(existingUser);
        if (existingUser) { return res.status(400).json({ message: 'Email sudah digunakan.' }) };

        // hash password
        const hashedPassword = await bcrypt.hash(password, 10);

        // simpan ke database
        const userId = await createUser(name, email, hashedPassword, phone, address);

        res.status(201).json({ message: 'Registrasi berhasil!' });
    } catch (err) {
        console.error('Error register:', err);
        res.status(500).json({ message: 'Terjadi kesalahan server.' });
    }
};

export const login = async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ message: 'Email dan password wajib diisi.' });
    }

    try {
        // cek user berdasarkan email
        const user = await findUserByEmail(email);
        // Pesan sengaja SAMA untuk email tidak terdaftar dan password salah, supaya orang tidak
        // bisa menebak email mana yang terdaftar. Status 401 dihitung sebagai percobaan gagal oleh pembatas login.
        if (!user) { return res.status(401).json({ message: 'Email atau password salah.' }) };

        // cek password
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) { return res.status(401).json({ message: 'Email atau password salah.' }) };

        // Akun yang dinonaktifkan admin tidak boleh login (dicek setelah password benar,
        // supaya status akun tidak bocor ke orang yang cuma menebak-nebak email).
        if (user.is_active === 0 || user.is_active === false) {
            return res.status(403).json({ message: 'Akun Anda dinonaktifkan. Silakan hubungi admin.' });
        }

        // buat JWT token
        const token = jwt.sign(
            {
                id: user.id,
                email: user.email,
                role: user.role
            },
            process.env.JWT_SECRET,
            { expiresIn: '15m' }
        );

        // buat JWT refresh token
        const refreshToken = jwt.sign(
            {
                id: user.id,
                email: user.email,
                role: user.role
            },
            process.env.JWT_REFRESH_SECRET,
            { expiresIn: '7d' }
        );

        // simpan refresh token
        await updateRefreshToken(user.id, refreshToken);

        res.json({
            message: 'Login berhasil!',
            accessToken: {
                token,
                refreshToken,
            },
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });
    } catch (err) {
        console.error('Error login:', err);
        res.status(500).json({ message: 'Terjadi kesalahan server.' });
    }
};

export const refreshToken = async (req, res) => {
    const { token } = req.body;

    if (!token) return res.status(401).json({ message: 'Refresh token tidak ditemukan.' });

    try {
        const user = await findUserByRefreshToken(token);
        if (!user) return res.status(403).json({ message: 'Refresh token tidak valid.' });
        if (user.is_active === 0 || user.is_active === false) {
            return res.status(403).json({ code: 'ACCOUNT_DISABLED', message: 'Akun Anda dinonaktifkan oleh admin. Silakan hubungi admin.' });
        }

        jwt.verify(token, process.env.JWT_REFRESH_SECRET, (err, decoded) => {
            if (err) return res.status(403).json({ message: 'Refresh token tidak valid.' });

            const accessToken = jwt.sign(
                { id: decoded.id, email: decoded.email, role: decoded.role },
                process.env.JWT_SECRET,
                { expiresIn: '15m' }
            );

            res.json({ accessToken });
        });
    } catch (err) {
        res.status(500).json({ message: 'Terjadi kesalahan server.' });
    }
};