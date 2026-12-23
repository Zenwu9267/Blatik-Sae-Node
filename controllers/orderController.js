import {
    getOrdersByUserId,
    getOrderDetailsByCode,
    getAllOrders,
    getSalesReport,
    updateOrderStatus,
    updateShippingStatus,
    getOrderById,
    deleteOrder,
    cancelPendingOrder,
    reopenCancelledOrder
} from '../model/orderModel.js';
import { getStockReport } from '../model/productModel.js';
import { markOrderPaidAndDecrementStock, InsufficientStockError } from '../model/transactionModel.js';
import { coreApi } from '../config/midtrans.js';
import { applyPaymentStatus } from './transactionController.js';

// Batalkan transaksi pesanan di Midtrans dan laporkan hasilnya dengan jujur:
//  'cancelled' = transaksi sudah mati di Midtrans (atau memang belum pernah dibuat)
//  'paid'      = Midtrans menolak karena pelanggan SUDAH membayar -> pembatalan tidak boleh jadi
//  'error'     = tidak bisa dipastikan -> pembatalan tidak boleh jadi
const cancelAtMidtrans = async (order) => {
    try {
        await coreApi.transaction.cancel(order.order_code);
        return { result: 'cancelled' };
    } catch (cancelError) {
        // 404 = pelanggan belum memilih metode bayar di Snap, belum ada transaksi yang bisa dibatalkan
        if (Number(cancelError.httpStatusCode) === 404) {
            return { result: 'cancelled' };
        }

        // Cancel ditolak/gagal: jangan menebak dari bentuk error, tanyakan status sebenarnya
        try {
            const status = await coreApi.transaction.status(order.order_code);
            const ts = status.transaction_status;

            if (ts === 'settlement' || (ts === 'capture' && status.fraud_status === 'accept')) {
                return { result: 'paid', status };
            }
            if (['cancel', 'deny', 'expire'].includes(ts)) {
                return { result: 'cancelled' };
            }
            return { result: 'error' }; // masih pending: pembatalan di Midtrans gagal
        } catch (statusError) {
            console.error(`Cancel Midtrans ${order.order_code} gagal dan status tidak bisa dicek:`, statusError.message);
            return { result: 'error' };
        }
    }
};

// Get user's order history
export const getUserOrders = async (req, res) => {
    const { userId } = req.query;

    if (!userId) {
        return res.status(400).json({ message: 'ID pengguna wajib diisi' });
    }

    // Riwayat pesanan hanya boleh dilihat pemiliknya (atau admin)
    if (req.user.role !== 'admin' && Number(userId) !== Number(req.user.id)) {
        return res.status(403).json({ message: 'Anda tidak berhak melihat pesanan pengguna lain' });
    }

    try {
        const orders = await getOrdersByUserId(userId);
        
        res.status(200).json({
            data: orders
        });

    } catch (error) {
        console.error('Error getting user orders:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Get order details
export const getOrderDetails = async (req, res) => {
    const { orderCode } = req.query;

    if (!orderCode) {
        return res.status(400).json({ message: 'Kode pesanan wajib diisi' });
    }

    try {
        const orderDetails = await getOrderDetailsByCode(orderCode);

        // 404 yang sama untuk "tidak ada" dan "bukan milik kamu" (detail berisi data pribadi pelanggan)
        if (!orderDetails || (req.user.role !== 'admin' && Number(orderDetails.user_id) !== Number(req.user.id))) {
            return res.status(404).json({ message: 'Pesanan tidak ditemukan' });
        }

        res.status(200).json({
            data: orderDetails
        });

    } catch (error) {
        console.error('Error getting order details:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Get all orders (admin)
export const getAllOrdersController = async (req, res) => {
    try {
        const orders = await getAllOrders();
        
        res.status(200).json({
            data: orders
        });

    } catch (error) {
        console.error('Error getting all orders:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Update order status
export const updateOrderStatusController = async (req, res) => {
    const { orderId, paymentStatus } = req.body;

    if (!orderId || !paymentStatus) {
        return res.status(400).json({ message: 'ID pesanan dan status pembayaran wajib diisi' });
    }

    // Validate payment status
    const validStatuses = ['pending', 'paid', 'failed'];
    if (!validStatuses.includes(paymentStatus)) {
        return res.status(400).json({ message: 'Status pembayaran tidak valid. Harus salah satu dari: pending, paid, atau failed' });
    }

    try {
        const order = await getOrderById(orderId);
        if (!order) {
            return res.status(404).json({ message: 'Pesanan tidak ditemukan' });
        }

        // Pesanan yang sudah lunas tidak boleh dimundurkan ke pending/failed.
        // Stok sudah terpotong saat 'paid'; kalau dimundurkan lalu di-paid-kan lagi
        // stok terpotong dobel, dan kalau dimundurkan lalu dibatalkan stok tidak
        // pernah kembali.
        if (order.payment_status === 'paid' && paymentStatus !== 'paid') {
            return res.status(409).json({ message: 'Pesanan yang sudah lunas tidak bisa dikembalikan ke status pending atau gagal' });
        }

        // Pesanan yang sudah dibatalkan pelanggan bersifat final
        if (order.payment_status === 'cancelled') {
            return res.status(409).json({ message: 'Pesanan ini sudah dibatalkan oleh pelanggan dan tidak bisa diubah statusnya' });
        }

        if (paymentStatus === 'pending') {
            return res.status(409).json({ message: 'Status pesanan tidak bisa dikembalikan ke pending' });
        }

        if (paymentStatus === 'paid') {
            // Atomik: ubah ke paid + kurangi stok dalam satu transaksi, hanya sekali.
            // strict: kalau stok tidak cukup, semuanya dibatalkan dan admin diberi tahu
            // (stok tidak diam-diam diset 0 seperti sebelumnya).
            const changed = await markOrderPaidAndDecrementStock(order.order_code, { strict: true });

            if (changed) {
                console.log(`Order ${order.order_code} ditandai lunas oleh admin, stok dikurangi`);
            } else {
                // Tidak berubah: sudah lunas (klik ganda / webhook barusan masuk) atau baru dibatalkan pelanggan
                const fresh = await getOrderById(orderId);
                if (!fresh || fresh.payment_status !== 'paid') {
                    return res.status(409).json({ message: 'Status pesanan baru saja berubah. Muat ulang halaman lalu coba lagi' });
                }
            }
        } else {
            // Satu-satunya perubahan manual yang tersisa: pending -> failed (bersyarat, atomik)
            const changed = await updateOrderStatus(orderId, paymentStatus);
            if (!changed) {
                return res.status(409).json({ message: 'Perubahan status tidak diizinkan dari status pesanan saat ini' });
            }

            // Pesanan digagalkan admin: matikan juga transaksinya di Midtrans supaya VA/link-nya tidak
            // bisa dibayar pelanggan setelah stoknya dilepas. Best-effort: gagal di sini tidak
            // membatalkan perubahan (404 = belum ada transaksi; 412 = sudah lunas/final di Midtrans).
            if (paymentStatus === 'failed') {
                try {
                    await coreApi.transaction.expire(order.order_code);
                } catch (expireError) {
                    const code = Number(expireError.httpStatusCode);
                    if (code !== 404 && code !== 412) {
                        console.warn(`Gagal mematikan transaksi ${order.order_code} di Midtrans:`, expireError.message);
                    }
                }
            }
        }

        res.status(200).json({ message: 'Status pesanan berhasil diperbarui' });

    } catch (error) {
        if (error instanceof InsufficientStockError) {
            const detail = error.details
                .map(d => `${d.name} (stok ${d.stock}, dipesan ${d.needed})`)
                .join('; ');
            return res.status(409).json({ message: `Tidak bisa ditandai lunas, stok tidak cukup: ${detail}` });
        }
        console.error('Error updating order status:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Update shipping status
export const updateShippingStatusController = async (req, res) => {

    const { orderId, shippingStatus } = req.body;

    if (!orderId || !shippingStatus) {
        return res.status(400).json({
            message: 'ID pesanan dan status pengiriman wajib diisi'
        });
    }

    const validStatuses = [
        'Menunggu',
        'Diproses',
        'Dikirim',
        'Selesai'
    ];

    if (!validStatuses.includes(shippingStatus)) {
        return res.status(400).json({
            message: 'Status pengiriman tidak valid'
        });
    }

    try {

        const order = await getOrderById(orderId);

        if (!order) {
            return res.status(404).json({
                message: 'Pesanan tidak ditemukan'
            });
        }

        // Pesanan yang gagal dibayar atau dibatalkan tidak akan dikirim
        if (order.payment_status === 'failed' || order.payment_status === 'cancelled') {
            return res.status(409).json({
                message: 'Status pengiriman tidak bisa diubah karena pesanan ini gagal dibayar atau dibatalkan'
            });
        }

        await updateShippingStatus(orderId, shippingStatus);

        res.status(200).json({
            message: 'Status pengiriman berhasil diperbarui'
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            message: 'Terjadi kesalahan pada server'
        });

    }

};

// Delete order
export const deleteOrderController = async (req, res) => {
    const { orderId } = req.body;

    if (!orderId) {
        return res.status(400).json({ message: 'ID pesanan wajib diisi' });
    }

    try {
        const order = await getOrderById(orderId);
        if (!order) {
            return res.status(404).json({ message: 'Pesanan tidak ditemukan' });
        }

        // Pesanan lunas dihitung sebagai pendapatan di dashboard dan stoknya sudah terpotong,
        // jadi tidak boleh dihapus (hapus = pendapatan turun, stok tidak kembali).
        if (order.payment_status === 'paid') {
            return res.status(409).json({ message: 'Pesanan yang sudah lunas tidak bisa dihapus karena sudah dihitung sebagai pendapatan' });
        }

        // Pesanan pending yang dihapus: matikan juga transaksinya di Midtrans supaya link/VA
        // pembayarannya tidak bisa dibayar (kalau tidak, uang masuk untuk pesanan yang sudah tidak ada).
        if (order.payment_status === 'pending') {
            try {
                await coreApi.transaction.cancel(order.order_code);
            } catch (midtransError) {
                console.warn(`Midtrans cancel ${order.order_code} (hapus pesanan):`, midtransError.message);
            }
        }

        await deleteOrder(orderId);

        res.status(200).json({ message: 'Pesanan berhasil dihapus' });

    } catch (error) {
        console.error('Error deleting order:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Pelanggan membatalkan pesanan sendiri (hanya selama masih 'pending')
export const cancelOrderController = async (req, res) => {
    const { orderId } = req.body;
    const userId = req.user.id; // dari JWT (verifyToken), bukan dari body

    if (!orderId) {
        return res.status(400).json({ message: 'ID pesanan wajib diisi' });
    }

    try {
        const order = await getOrderById(orderId);

        // Sengaja jawab 404 yang sama untuk "tidak ada" dan "bukan milik kamu"
        // supaya orang tidak bisa menebak-nebak ID pesanan orang lain
        if (!order || Number(order.user_id) !== Number(userId)) {
            return res.status(404).json({ message: 'Pesanan tidak ditemukan' });
        }

        if (order.payment_status === 'cancelled') {
            return res.status(409).json({ message: 'Pesanan sudah dibatalkan sebelumnya' });
        }
        if (order.payment_status !== 'pending') {
            return res.status(409).json({ message: 'Pesanan tidak bisa dibatalkan karena sudah diproses atau pembayarannya sudah selesai' });
        }

        // 1. Tandai batal di DB lebih dulu (atomik, menang lawan klik admin di detik yang sama)
        const cancelled = await cancelPendingOrder(orderId, userId);
        if (!cancelled) {
            return res.status(409).json({ message: 'Pesanan tidak bisa dibatalkan karena statusnya baru saja berubah' });
        }

        // 2. Matikan juga transaksi di Midtrans supaya link/VA pembayaran lama tidak bisa dibayar.
        //    Pembatalan baru dianggap final kalau Midtrans memastikannya. Kalau pelanggan ternyata
        //    sudah membayar (atau Midtrans tidak bisa dihubungi), pesanan dibuka kembali supaya
        //    uang yang masuk tidak "menempel" di pesanan yang tercatat batal.
        const midtrans = await cancelAtMidtrans(order);

        if (midtrans.result === 'paid') {
            await reopenCancelledOrder(orderId);
            const fresh = await getOrderById(orderId);
            await applyPaymentStatus(fresh, midtrans.status.transaction_status, midtrans.status.fraud_status, midtrans.status.gross_amount);
            return res.status(409).json({ message: 'Pesanan tidak bisa dibatalkan karena pembayarannya sudah diterima' });
        }

        if (midtrans.result === 'error') {
            await reopenCancelledOrder(orderId);
            return res.status(502).json({ message: 'Pembatalan belum berhasil karena layanan pembayaran tidak dapat dihubungi. Pesanan tetap aktif, silakan coba lagi' });
        }

        // Stok tidak disentuh: stok baru dikurangi saat status jadi 'paid'
        res.status(200).json({ message: 'Pesanan berhasil dibatalkan' });

    } catch (error) {
        console.error('Error cancelling order:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Laporan penjualan (admin): ?start=YYYY-MM-DD&end=YYYY-MM-DD
export const getSalesReportController = async (req, res) => {
    const { start, end } = req.query;
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;

    if (!dateRe.test(start || '') || !dateRe.test(end || '')) {
        return res.status(400).json({ message: 'Tanggal awal dan akhir wajib diisi (format YYYY-MM-DD)' });
    }
    if (start > end) {
        return res.status(400).json({ message: 'Tanggal awal tidak boleh lebih besar dari tanggal akhir' });
    }

    try {
        const { orders, products } = await getSalesReport(start, end);
        const stock = await getStockReport();
        const totalRevenue = orders.reduce((sum, o) => sum + parseFloat(o.total_amount), 0);
        const totalItems = products.reduce((sum, p) => sum + parseInt(p.total_qty), 0);

        res.status(200).json({
            data: {
                start,
                end,
                summary: {
                    totalOrders: orders.length,
                    totalItems,
                    totalRevenue
                },
                orders,
                products,
                stock // posisi stok saat laporan dibuat (bukan per periode)
            }
        });
    } catch (error) {
        console.error('Error getting sales report:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};