import pool from '../config/db.js';
import { getStockHoldMinutes } from './transactionModel.js';
import { isPaymentMethodChosen } from '../utils/paymentChannel.js';

// Get all orders for a user, BESERTA item-itemnya.
// Item diambil dengan satu query (WHERE order_id IN (...)) lalu dikelompokkan di sini,
// jadi klien tidak perlu memanggil /order/details sekali per pesanan (masalah N+1).
export const getOrdersByUserId = async (userId) => {
    const query = `
        SELECT
            id,
            order_code,
            total_amount,
            payment_status,
            shipping_status,
            payment_method,
            payment_url,
            created_at
        FROM orders
        WHERE user_id = ?
        ORDER BY created_at DESC
    `;
    const [orders] = await pool.query(query, [userId]);

    if (orders.length === 0) {
        return orders;
    }

    const [itemRows] = await pool.query(
        `SELECT oi.order_id, oi.id, oi.product_id, oi.quantity, oi.price, oi.subtotal,
                p.name AS product_name, p.image_url AS product_image
         FROM order_items oi
         JOIN products p ON oi.product_id = p.id
         WHERE oi.order_id IN (?)`,
        [orders.map(o => o.id)]
    );

    const itemsByOrder = new Map();
    for (const row of itemRows) {
        const { order_id, ...item } = row;
        if (!itemsByOrder.has(order_id)) itemsByOrder.set(order_id, []);
        itemsByOrder.get(order_id).push(item);
    }

    const holdMinutes = getStockHoldMinutes();

    return orders.map(order => {
        const items = itemsByOrder.get(order.id) || [];
        const pending = order.payment_status === 'pending';
        return {
            ...order,
            // null = belum memilih metode bayar
            payment_method: isPaymentMethodChosen(order.payment_method) ? order.payment_method : null,
            // Link Snap & batas waktu bayar hanya untuk pesanan yang masih menunggu pembayaran
            payment_url: pending ? (order.payment_url || null) : null,
            payment_expires_at: pending
                ? new Date(new Date(order.created_at).getTime() + holdMinutes * 60 * 1000).toISOString()
                : null,
            items,
            items_summary: items.length ? items.map(i => i.product_name).join(', ') : '-'
        };
    });
};

// Get order details with items
export const getOrderDetailsByCode = async (orderCode) => {
    const orderQuery = `
        SELECT
    o.id,
    o.user_id,
    o.order_code,
    o.total_amount,
    o.payment_status,
    o.shipping_status,
    o.payment_method,
               o.midtrans_transaction_id, o.payment_url, o.created_at,
               u.name as user_name, u.email as user_email, u.phone as user_phone, u.address as user_address
        FROM orders o
        JOIN users u ON o.user_id = u.id
        WHERE o.order_code = ?
    `;
    const [orderRows] = await pool.query(orderQuery, [orderCode]);
    
    if (orderRows.length === 0) {
        return null;
    }
    
    const order = orderRows[0];
    
    const itemsQuery = `
        SELECT oi.id, oi.product_id, oi.quantity, oi.price, oi.subtotal,
               p.name as product_name, p.image_url as product_image
        FROM order_items oi
        JOIN products p ON oi.product_id = p.id
        WHERE oi.order_id = ?
    `;
    const [itemRows] = await pool.query(itemsQuery, [order.id]);
    
    return {
        ...order,
        items: itemRows
    };
};

// Get all orders (for admin)
export const getAllOrders = async () => {
    const query = `
        SELECT
    o.id,
    o.order_code,
    o.total_amount,
    o.payment_status,
    o.shipping_status,
    o.payment_method, o.created_at,
               u.name as user_name, u.email as user_email
        FROM orders o
        JOIN users u ON o.user_id = u.id
        ORDER BY o.created_at DESC
    `;
    const [rows] = await pool.query(query);

    // Batas bayar (= masa tahan stok) hanya relevan untuk pesanan yang masih menunggu pembayaran.
    // Admin memakainya untuk melihat mana yang masih wajar ditunggu dan mana yang sudah lewat batas.
    const holdMs = getStockHoldMinutes() * 60 * 1000;
    return rows.map(row => ({
        ...row,
        payment_method: isPaymentMethodChosen(row.payment_method) ? row.payment_method : null,
        payment_expires_at: row.payment_status === 'pending'
            ? new Date(new Date(row.created_at).getTime() + holdMs).toISOString()
            : null
    }));
};

// Pesanan 'pending' yang sudah melewati batas bayar (+ toleransi), dipakai penyapu otomatis.
// Waktu dihitung di sisi database (NOW()) supaya tidak terpengaruh zona waktu Node.
export const getOverduePendingOrders = async (graceMinutes = 1) => {
    const [rows] = await pool.query(
        `SELECT id, order_code, total_amount, payment_status, created_at,
                TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age_minutes
         FROM orders
         WHERE payment_status = 'pending'
           AND created_at <= (NOW() - INTERVAL ? MINUTE)
         ORDER BY created_at ASC
         LIMIT 200`,
        [getStockHoldMinutes() + graceMinutes]
    );
    return rows;
};

// Ubah status pembayaran secara manual (admin) dengan aturan transisi yang ketat.
// Cuma satu perubahan yang diizinkan lewat fungsi ini: pending -> failed.
// - 'paid' TIDAK lewat sini: harus lewat markOrderPaidAndDecrementStock (atomik + stok).
// - 'cancelled' hanya lewat cancelPendingOrder (aksi pelanggan).
// - paid / cancelled tidak bisa diubah lagi; failed tidak dihidupkan lagi ke pending
//   (token Snap-nya sudah mati, jadi pesanan itu tidak akan pernah bisa dibayar).
// UPDATE bersyarat (WHERE payment_status = ...) jadi tidak ada yang tertimpa walau
// dua aksi masuk bersamaan. Return true kalau memang berubah.
const MANUAL_TRANSITIONS = {
    failed: ['pending']
};

export const updateOrderStatus = async (orderId, newStatus) => {
    const allowedFrom = MANUAL_TRANSITIONS[newStatus];
    if (!allowedFrom) {
        throw new Error(`Perubahan status ke '${newStatus}' tidak diizinkan lewat updateOrderStatus`);
    }
    const [result] = await pool.query(
        'UPDATE orders SET payment_status = ? WHERE id = ? AND payment_status IN (?)',
        [newStatus, orderId, allowedFrom]
    );
    return result.affectedRows > 0;
};

// Update shipping status
export const updateShippingStatus = async (orderId, shippingStatus) => {

    const [result] = await pool.query(
        'UPDATE orders SET shipping_status = ? WHERE id = ?',
        [shippingStatus, orderId]
    );

    return result;

};

// Get order by ID
export const getOrderById = async (orderId) => {
    const [rows] = await pool.query('SELECT * FROM orders WHERE id = ?', [orderId]);
    return rows[0];
};

// Delete order
export const deleteOrder = async (orderId) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        
        // Delete order items first (foreign key constraint)
        await connection.query('DELETE FROM order_items WHERE order_id = ?', [orderId]);
        
        // Delete order
        await connection.query('DELETE FROM orders WHERE id = ?', [orderId]);
        
        await connection.commit();
        return true;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};


// Membuka kembali pesanan yang sempat ditandai 'cancelled' kalau pembatalannya ternyata
// tidak jadi (Midtrans menolak membatalkan karena pelanggan sudah membayar, atau gagal dihubungi).
export const reopenCancelledOrder = async (orderId) => {
    const [result] = await pool.query(
        `UPDATE orders SET payment_status = 'pending'
         WHERE id = ? AND payment_status = 'cancelled'`,
        [orderId]
    );
    return result.affectedRows > 0;
};

// Batalkan pesanan milik user, HANYA kalau masih 'pending'.
// Pakai satu UPDATE bersyarat supaya atomik: kalau di detik yang sama admin
// sudah menekan centang hijau (status jadi 'paid'), kondisi WHERE tidak
// terpenuhi -> affectedRows = 0 -> pembatalan ditolak, tidak ada yang tertimpa.
export const cancelPendingOrder = async (orderId, userId) => {
    const [result] = await pool.query(
        `UPDATE orders
         SET payment_status = 'cancelled'
         WHERE id = ? AND user_id = ? AND payment_status = 'pending'`,
        [orderId, userId]
    );
    return result.affectedRows > 0;
};

// Laporan penjualan: hanya pesanan yang sudah dibayar (paid) pada rentang tanggal tertentu.
// start & end berformat YYYY-MM-DD (keduanya ikut dihitung).
export const getSalesReport = async (start, end) => {
    const [orders] = await pool.query(
        `SELECT o.id, o.order_code, o.total_amount, o.shipping_status, o.payment_method, o.created_at,
                u.name AS user_name, u.email AS user_email
         FROM orders o
         JOIN users u ON o.user_id = u.id
         WHERE o.payment_status = 'paid' AND DATE(o.created_at) BETWEEN ? AND ?
         ORDER BY o.created_at ASC`,
        [start, end]
    );

    const [products] = await pool.query(
        `SELECT p.id, p.name, SUM(oi.quantity) AS total_qty, SUM(oi.subtotal) AS total_revenue
         FROM order_items oi
         JOIN orders o ON oi.order_id = o.id
         JOIN products p ON oi.product_id = p.id
         WHERE o.payment_status = 'paid' AND DATE(o.created_at) BETWEEN ? AND ?
         GROUP BY p.id, p.name
         ORDER BY total_qty DESC, total_revenue DESC`,
        [start, end]
    );

    return { orders, products };
};