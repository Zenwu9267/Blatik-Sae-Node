import { getOverduePendingOrders } from '../model/orderModel.js';
import { getOrderByCode, markOrderFailed, getStockHoldMinutes } from '../model/transactionModel.js';
import { expireOverdueOrder } from '../controllers/transactionController.js';

// Penyapu pesanan kedaluwarsa.
//
// Masalah yang diselesaikan: pelanggan memilih metode bayar (mis. BCA VA) lalu menutup halaman dan
// tidak membayar. Pesanan itu menggantung 'pending' sampai ada yang menekan "Cek Status" atau admin
// mengecek manual. Penyapu ini berjalan sendiri tiap menit, jadi admin tidak perlu memantau.
//
// Untuk tiap pesanan pending yang sudah lewat batas bayar, expireOverdueOrder (transactionController,
// logika yang sama dengan tombol "Cek Status" pelanggan) melakukan:
//   1. Kalau ternyata SUDAH dibayar (webhook terlewat) -> tandai lunas (atomik + potong stok), bukan gagal.
//   2. Kalau masih 'pending' di Midtrans (mis. VA BCA yang di Midtrans berlaku lebih lama dari batas
//      kita) -> matikan transaksinya di Midtrans, supaya tidak bisa dibayar setelah stok dilepas.
//   3. Tandai 'failed'.
//   Kalau Midtrans tidak bisa dihubungi -> lewati dulu dan coba lagi menit depan. Baru kalau sudah
//   lewat batas + 30 menit tetap tidak terjawab, tandai 'failed' supaya tidak menggantung.
//
// 'failed' TIDAK final untuk pembayaran yang benar-benar masuk: kalau pelanggan ternyata membayar
// belakangan (webhook, "Cek Status", atau admin menekan centang hijau), pesanan tetap bisa menjadi 'paid'.

const SWEEP_INTERVAL_MS = 60 * 1000;
const MIDTRANS_DOWN_EXTRA_MINUTES = 30;
let running = false;

export const expirePendingOrders = async () => {
    if (running) return { checked: 0, failed: 0, paid: 0, skipped: 0 }; // jangan tumpang tindih
    running = true;
    const summary = { checked: 0, failed: 0, paid: 0, skipped: 0 };

    try {
        const overdue = await getOverduePendingOrders();

        for (const row of overdue) {
            summary.checked++;
            try {
                const order = await getOrderByCode(row.order_code);
                if (!order || order.payment_status !== 'pending') continue; // sudah berubah sejak query tadi

                let finalStatus;
                try {
                    finalStatus = await expireOverdueOrder(order);
                } catch (midtransError) {
                    if (Number(row.age_minutes) < getStockHoldMinutes() + MIDTRANS_DOWN_EXTRA_MINUTES) {
                        console.warn(`[SAPU-PESANAN] ${order.order_code}: Midtrans tidak terjawab (${midtransError.message}), dicoba lagi nanti`);
                        summary.skipped++;
                        continue;
                    }
                    await markOrderFailed(order.order_code);
                    finalStatus = 'failed';
                }

                if (finalStatus === 'paid') {
                    summary.paid++;
                } else {
                    summary.failed++;
                    console.log(`[SAPU-PESANAN] ${order.order_code} lewat batas bayar -> failed`);
                }
            } catch (error) {
                console.error(`[SAPU-PESANAN] gagal memproses ${row.order_code}:`, error.message);
                summary.skipped++;
            }
        }
    } catch (error) {
        console.error('[SAPU-PESANAN] gagal mengambil daftar pesanan:', error.message);
    } finally {
        running = false;
    }

    return summary;
};

export const startExpirePendingOrdersJob = () => {
    const tick = () => expirePendingOrders().catch(err => console.error('[SAPU-PESANAN]', err.message));
    tick(); // sekali saat server menyala, lalu tiap menit
    const timer = setInterval(tick, SWEEP_INTERVAL_MS);
    timer.unref(); // tidak menahan proses saat server dimatikan
    return timer;
};