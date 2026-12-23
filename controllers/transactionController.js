import { snap, coreApi } from '../config/midtrans.js';
import { describePaymentMethod, isPaymentMethodChosen, getFailureReason } from '../utils/paymentChannel.js';
import {
    createOrderWithReservation,
    CheckoutError,
    getStockHoldMinutes,
    updatePaymentStatus,
    updatePaymentChannel,
    getOrderByCode,
    markOrderPaidAndDecrementStock,
    markOrderFailed
} from '../model/transactionModel.js';

// Terjemahkan status Midtrans -> status pesanan kita
const mapMidtransStatus = (transactionStatus, fraudStatus) => {
    if (transactionStatus === 'capture') {
        return fraudStatus === 'accept' ? 'paid' : 'pending';
    }
    if (transactionStatus === 'settlement') return 'paid';
    if (['cancel', 'deny', 'expire', 'failure'].includes(transactionStatus)) return 'failed';
    return 'pending';
};

// Catat channel yang dipakai pelanggan (BCA VA, GoPay, QRIS, dst.) dari data Midtrans.
// Gagal mencatat tidak boleh menggagalkan pemrosesan status pembayaran.
const recordPaymentChannel = async (order, midtransData) => {
    try {
        const label = describePaymentMethod(midtransData);
        if (label) {
            await updatePaymentChannel(order.order_code, label, midtransData.transaction_id);
        }
    } catch (error) {
        console.error(`Gagal mencatat channel pembayaran ${order.order_code}:`, error.message);
    }
};

// Satu-satunya pintu masuk perubahan status dari Midtrans (webhook DAN "Cek Status").
// - 'paid' dan 'cancelled' bersifat final: notifikasi yang telat/terbalik urutan
//   (mis. 'pending' datang setelah 'settlement') tidak boleh memundurkan status.
// - Perubahan ke 'paid' atomik + memotong stok sekali saja (lihat model).
// Mengembalikan status pesanan yang berlaku sekarang.
export const applyPaymentStatus = async (order, transactionStatus, fraudStatus, grossAmount = null) => {
    if (order.payment_status === 'paid') {
        return order.payment_status;
    }

    // Pesanan batal bersifat final, tapi kalau Midtrans melaporkan pembayaran masuk untuknya
    // (mis. pelanggan membayar lewat link lama), jangan diam: catat keras supaya admin refund.
    if (order.payment_status === 'cancelled') {
        if (mapMidtransStatus(transactionStatus, fraudStatus) === 'paid') {
            console.error(`[BAYAR-PESANAN-BATAL] Order ${order.order_code} sudah dibatalkan tetapi Midtrans mencatat pembayaran masuk. Perlu refund manual di dashboard Midtrans.`);
        }
        return order.payment_status;
    }

    const newStatus = mapMidtransStatus(transactionStatus, fraudStatus);

    if (newStatus === 'paid') {
        // Pertahanan tambahan: nominal yang dibayar harus sama dengan total pesanan.
        // (Status sudah diverifikasi langsung ke Midtrans; ini menangkap data yang tidak wajar.)
        if (grossAmount !== null && grossAmount !== undefined &&
            Math.round(Number(grossAmount)) !== Math.round(Number(order.total_amount))) {
            console.error(`[NOMINAL-TIDAK-COCOK] Order ${order.order_code}: Midtrans ${grossAmount}, pesanan ${order.total_amount}. Tidak ditandai lunas.`);
            return order.payment_status;
        }

        const changed = await markOrderPaidAndDecrementStock(order.order_code);
        if (changed) {
            console.log(`Order ${order.order_code} lunas, stok dikurangi`);
        }
    } else if (newStatus === 'failed') {
        await markOrderFailed(order.order_code);
    }

    const fresh = await getOrderByCode(order.order_code);
    return fresh ? fresh.payment_status : order.payment_status;
};

const isMidtransCode = (error, ...codes) =>
    [error?.httpStatusCode, error?.ApiResponse?.status_code].map(Number).some(c => codes.includes(c));

// Status transaksi di Midtrans, atau null kalau transaksinya tidak ada (404: pelanggan tidak pernah
// memilih metode bayar). Error lain (jaringan, 5xx) dilempar ke pemanggil.
const fetchMidtransStatus = async (orderCode) => {
    try {
        return await coreApi.transaction.status(orderCode);
    } catch (error) {
        if (isMidtransCode(error, 404)) return null;
        throw error;
    }
};

// Pesanan yang sudah LEWAT BATAS BAYAR kita: selesaikan dengan benar. Dipakai "Cek Status" pelanggan
// dan penyapu otomatis, supaya keduanya memberi hasil yang sama.
//
// Kasus yang dulu lolos: pelanggan sudah memilih BCA VA, lalu batas waktu kita lewat. Midtrans masih
// menganggap VA-nya hidup (kedaluwarsa di sana bisa lebih lama dari batas kita), jadi statusnya tetap
// 'pending' selamanya dan pelanggan hanya melihat "Menunggu Pembayaran" tanpa jalan keluar.
//
// Urutan: (1) kalau ternyata sudah dibayar -> lunas, bukan gagal; (2) kalau masih pending di Midtrans,
// MATIKAN transaksinya di sana supaya VA/link tidak bisa dibayar setelah stoknya dilepas;
// (3) cek ulang (pelanggan bisa saja membayar persis saat itu); (4) baru tandai gagal.
// Mengembalikan 'paid' atau 'failed'. Error Midtrans non-404 dilempar ke pemanggil.
export const expireOverdueOrder = async (order) => {
    let status = await fetchMidtransStatus(order.order_code);

    if (status) {
        const applied = await applyPaymentStatus(order, status.transaction_status, status.fraud_status, status.gross_amount);
        if (applied === 'paid' || applied === 'failed') return applied;

        try {
            await coreApi.transaction.expire(order.order_code);
        } catch (error) {
            // 404 = hilang; 412 = status sudah tidak bisa diubah (mis. baru saja dibayar). Keduanya: cek ulang di bawah.
            if (!isMidtransCode(error, 404, 412)) throw error;
        }

        status = await fetchMidtransStatus(order.order_code);
        if (status) {
            const again = await applyPaymentStatus(order, status.transaction_status, status.fraud_status, status.gross_amount);
            if (again === 'paid') return 'paid';
        }
    }

    await markOrderFailed(order.order_code);
    return 'failed';
};

// Create Transaction
export const createTransaction = async (req, res) => {
    const { items } = req.body; // items: [{ productId, quantity }]
    const userId = req.user.id; // dari JWT, bukan dari body (tidak bisa pesan atas nama orang lain)

    if (req.body.userId && Number(req.body.userId) !== Number(userId)) {
        return res.status(403).json({ message: 'Anda tidak berhak membuat pesanan atas nama pengguna lain' });
    }

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ message: 'Item pesanan wajib diisi' });
    }

    // Jumlah harus bilangan bulat >= 1 (cegah jumlah negatif/pecahan yang memanipulasi total)
    for (const item of items) {
        const qty = Number(item.quantity);
        if (!item.productId || !Number.isInteger(qty) || qty < 1) {
            return res.status(400).json({ message: 'Jumlah produk harus berupa bilangan bulat minimal 1' });
        }
        item.quantity = qty;
    }

    try {
        // 1. Generate Order Code
        const orderCode = `ORDER-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

        // 2. Cek stok TERSEDIA (stok fisik dikurangi tahanan pesanan pending lain), hitung total
        //    dengan harga dari database, lalu simpan pesanan + item, semuanya dalam satu transaksi
        //    dengan baris produk terkunci. Pesanan yang berhasil dibuat otomatis menahan stoknya.
        const { totalAmount, itemDetails } = await createOrderWithReservation(userId, orderCode, items);

        // 3. Create Snap Transaction.
        //    expiry = masa tahan stok: link pembayaran mati tepat saat stok pesanan ini dilepas.
        const parameter = {
            transaction_details: {
                order_id: orderCode,
                gross_amount: totalAmount
            },
            item_details: itemDetails,
            customer_details: {},
            expiry: {
                unit: 'minutes',
                duration: getStockHoldMinutes()
            }
        };

        let transaction;
        try {
            transaction = await snap.createTransaction(parameter);
        } catch (snapError) {
            // Midtrans gagal: jangan tinggalkan pesanan 'pending' yatim di database
            await markOrderFailed(orderCode);
            throw snapError;
        }

        // Update order with payment URL (optional, but good for reference)
        await updatePaymentStatus(orderCode, 'pending', 'midtrans', null, transaction.redirect_url);

        res.status(201).json({
            message: 'Transaksi berhasil dibuat',
            token: transaction.token,
            redirect_url: transaction.redirect_url,
            order_code: orderCode
        });

    } catch (error) {
        if (error instanceof CheckoutError) {
            return res.status(error.status).json({ message: error.message });
        }
        console.error('Error creating transaction:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Handle Notification (webhook dari Midtrans)
export const notificationHandler = async (req, res) => {
    try {
        console.log('=== Midtrans Notification Received ===');

        // Verifikasi dilakukan Midtrans: library menanyakan status asli ke server Midtrans
        const notification = await coreApi.transaction.notification(req.body);

        const orderId = notification.order_id;
        const transactionStatus = notification.transaction_status;
        const fraudStatus = notification.fraud_status;

        console.log(`Order ID: ${orderId}, Transaction Status: ${transactionStatus}, Fraud Status: ${fraudStatus}`);

        const order = await getOrderByCode(orderId);
        if (!order) {
            // Mis. pesanan dihapus admin lalu pelanggan tetap membayar lewat link lama.
            // Catat keras supaya admin bisa refund di dashboard Midtrans; balas 200 agar Midtrans tidak mengulang terus.
            console.error(`[PEMBAYARAN-TANPA-PESANAN] Order ${orderId} tidak ada di database (status Midtrans: ${transactionStatus}). Cek dashboard Midtrans.`);
            return res.status(200).json({ message: 'Pesanan tidak ditemukan, notifikasi dicatat' });
        }

        await recordPaymentChannel(order, notification);
        const finalStatus = await applyPaymentStatus(order, transactionStatus, fraudStatus, notification.gross_amount);
        console.log(`Order ${orderId}: ${order.payment_status} -> ${finalStatus}`);

        res.status(200).json({ message: 'Notifikasi berhasil diproses' });
    } catch (error) {
        console.error('Error processing notification:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// "Cek Status" oleh pelanggan: Node sendiri yang bertanya ke Midtrans, lalu memperbarui
// status. Klien tidak pernah menentukan status, jadi pelanggan tidak bisa
// menandai pesanannya lunas tanpa membayar.
export const syncPaymentStatus = async (req, res) => {
    const orderCode = req.body?.orderCode || req.query?.orderCode;

    if (!orderCode) {
        return res.status(400).json({ message: 'Kode pesanan wajib diisi' });
    }

    try {
        const order = await getOrderByCode(orderCode);

        // 404 yang sama untuk "tidak ada" dan "bukan milik kamu"
        if (!order || (req.user.role !== 'admin' && Number(order.user_id) !== Number(req.user.id))) {
            return res.status(404).json({ message: 'Pesanan tidak ditemukan' });
        }

        let transactionStatus = null;
        let fraudStatus = null;
        let grossAmount = null;
        let midtransData = null;
        let midtransNotFound = false;

        if (order.payment_status !== 'paid' && order.payment_status !== 'cancelled') {
            try {
                const status = await coreApi.transaction.status(orderCode);
                transactionStatus = status.transaction_status;
                fraudStatus = status.fraud_status;
                grossAmount = status.gross_amount;
                midtransData = status;
            } catch (midtransError) {
                // 404 = pelanggan belum memilih metode bayar di Snap, jadi belum ada transaksi: tetap pending
                const codes = [midtransError.httpStatusCode, midtransError.ApiResponse?.status_code].map(Number);
                if (!codes.includes(404)) {
                    console.error('Error cek status Midtrans:', midtransError.message);
                    return res.status(502).json({ message: 'Gagal memeriksa status pembayaran ke Midtrans' });
                }
                midtransNotFound = true;
            }
        }

        if (midtransData) {
            await recordPaymentChannel(order, midtransData);
        }

        let paymentStatus = transactionStatus
            ? await applyPaymentStatus(order, transactionStatus, fraudStatus, grossAmount)
            : order.payment_status;

        // Batas waktu bayar = masa tahan stok (toleransi 1 menit). Lewat batas dan belum lunas -> gagal
        // (kedaluwarsa), APA PUN kata Midtrans: transaksi yang masih 'pending' di sana (mis. VA BCA yang
        // di Midtrans berlaku lebih lama) dimatikan sekalian, bukan dibiarkan menggantung.
        const pastDeadline = Date.now() >
            new Date(order.created_at).getTime() + getStockHoldMinutes() * 60 * 1000 + 60 * 1000;
        let expiredByDeadline = false;

        if (paymentStatus === 'pending' && pastDeadline) {
            try {
                paymentStatus = await expireOverdueOrder(order);
                expiredByDeadline = paymentStatus === 'failed';
            } catch (expireError) {
                console.error('Gagal mematikan transaksi kedaluwarsa di Midtrans:', expireError.message);
                return res.status(502).json({ message: 'Gagal memeriksa status pembayaran ke Midtrans' });
            }
        }
        const expiredUnpaid = expiredByDeadline || (midtransNotFound && pastDeadline);

        // Baca ulang: metode bayar & status mungkin baru saja berubah di langkah di atas
        const fresh = (await getOrderByCode(orderCode)) || order;
        // Link Snap hanya ditawarkan selama pesanan masih menunggu DAN belum lewat batas waktu
        const stillPending = paymentStatus === 'pending' && !pastDeadline;

        res.status(200).json({
            payment_status: paymentStatus,
            transaction_status: transactionStatus,
            order_id: order.id,
            // null = pelanggan belum memilih metode bayar (halaman user menampilkan "Belum dipilih")
            payment_method: isPaymentMethodChosen(fresh.payment_method) ? fresh.payment_method : null,
            // Link Snap & batas waktu hanya relevan selama pesanan masih menunggu pembayaran
            payment_url: stillPending ? (fresh.payment_url || null) : null,
            payment_expires_at: stillPending
                ? new Date(new Date(fresh.created_at).getTime() + getStockHoldMinutes() * 60 * 1000).toISOString()
                : null,
            // Gagal karena lewat batas bayar (dari penyapu otomatis atau cek status) = 'expired',
            // bukan 'not_created': pelanggan tidak perlu diberi tahu transaksi "tidak terbentuk".
            failure_reason: paymentStatus === 'failed'
                ? ((expiredUnpaid || (pastDeadline && !transactionStatus)) ? 'expired' : getFailureReason(transactionStatus, midtransNotFound))
                : null
        });
    } catch (error) {
        console.error('Error sync payment status:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};