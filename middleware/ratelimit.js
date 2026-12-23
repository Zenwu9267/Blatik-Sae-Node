// Pembatas percobaan login (brute-force) sederhana, disimpan di memori (tanpa library tambahan).
//
// Cara kerja:
// - Yang dihitung hanya login GAGAL (respons 401: email/password salah).
// - Kunci = IP + email. Catatan: permintaan dari Laravel datang dari IP yang sama (server Laravel),
//   jadi untuk pelanggan biasa ini praktisnya "per email". Pembatas per-IP asli ada di Laravel
//   (AuthController::login); yang ini jaring pengaman kalau API Node dipanggil langsung.
// - Setelah `max` kali gagal dalam `windowMs`, permintaan berikutnya ditolak 429 sampai jendela waktunya habis.
// - Login berhasil menghapus hitungan.
// - Data hilang kalau Node di-restart (cukup untuk tujuan ini).

const failures = new Map(); // key -> { count, resetAt }

export const loginRateLimit = ({ max = 5, windowMs = 5 * 60 * 1000 } = {}) => (req, res, next) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const key = `${req.ip}|${email}`;
    const now = Date.now();

    const entry = failures.get(key);
    if (entry && entry.resetAt > now && entry.count >= max) {
        const retryAfterSec = Math.ceil((entry.resetAt - now) / 1000);
        res.set('Retry-After', String(retryAfterSec));
        return res.status(429).json({
            message: `Terlalu banyak percobaan login. Coba lagi dalam ${Math.ceil(retryAfterSec / 60)} menit.`
        });
    }

    res.on('finish', () => {
        if (res.statusCode === 401) {
            const current = failures.get(key);
            if (current && current.resetAt > Date.now()) {
                current.count += 1;
            } else {
                failures.set(key, { count: 1, resetAt: Date.now() + windowMs });
            }
        } else if (res.statusCode === 200) {
            failures.delete(key);
        }
    });

    next();
};

// Bersihkan data kedaluwarsa tiap menit supaya memori tidak membengkak
setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of failures) {
        if (entry.resetAt <= now) failures.delete(key);
    }
}, 60 * 1000).unref();