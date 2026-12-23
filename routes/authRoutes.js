import express from 'express';
import { login, refreshToken, register } from '../controllers/authController.js';
import { verifyToken } from '../middleware/verifyToken.js';
import { loginRateLimit } from '../middleware/ratelimit.js';

const router = express.Router();

router.post('/register', register);
router.post('/login', loginRateLimit(), login);
router.post('/refresh', refreshToken);

// test route yang butuh token
router.get('/profile', verifyToken, (req, res) => {
    res.json({ message: 'Akses profile berhasil!', user: req.user });
});

export default router;