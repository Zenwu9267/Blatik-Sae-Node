import pool from '../config/db.js';

// Create a new order and order items
export const createOrder = async (userId, orderCode, totalAmount, items) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        // Insert into orders table
        const [orderResult] = await connection.query(
            `INSERT INTO orders (user_id, order_code, total_amount, payment_status) 
             VALUES (?, ?, ?, 'pending')`,
            [userId, orderCode, totalAmount]
        );

        const orderId = orderResult.insertId;

        // Insert into order_items table
        const orderItemsValues = items.map(item => [
            orderId,
            item.productId,
            item.quantity,
            item.price,
            item.quantity * item.price
        ]);

        await connection.query(
            `INSERT INTO order_items (order_id, product_id, quantity, price, subtotal) 
             VALUES ?`,
            [orderItemsValues]
        );

        await connection.commit();
        return orderId;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// ===== RESERVASI STOK =====
// Stok fisik (products.stock) tetap baru berkurang saat pesanan LUNAS. Supaya dua pelanggan tidak
// bisa checkout barang terakhir bersamaan, pesanan yang belum dibayar "menahan" stoknya selama
// STOCK_HOLD_MINUTES menit (default 60). Stok tersedia untuk checkout baru =
//     stok fisik - jumlah di pesanan 'pending' yang umurnya masih di bawah masa tahan.
// Pesanan yang dibatalkan/gagal/lunas/dihapus otomatis tidak menahan lagi (status bukan 'pending'),
// dan pesanan pending yang melewati masa tahan dilepas otomatis tanpa job tambahan.
// Masa tahan SAMA dengan masa berlaku link pembayaran Midtrans (lihat transactionController),
// jadi pesanan yang stoknya sudah dilepas memang tidak bisa dibayar lagi.
export const getStockHoldMinutes = () => {
    const minutes = parseInt(process.env.STOCK_HOLD_MINUTES, 10);
    // Minimal 1 menit (Midtrans sendiri mengizinkan kedaluwarsa sependek 20 detik). Nilai kecil berguna
    // untuk menguji alur kedaluwarsa; di produksi pakai 30-60 menit. Kosong/tidak valid = 60.
    return Number.isInteger(minutes) && minutes >= 1 ? minutes : 60;
};

// Kesalahan checkout yang pesannya aman ditampilkan ke pelanggan (stok kurang, produk hilang)
export class CheckoutError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = 'CheckoutError';
        this.status = status;
    }
}

// Buat pesanan + item DAN cek/tahan stok dalam SATU transaksi database.
// Baris produk dikunci (FOR UPDATE, urut id naik -> tidak saling deadlock), jadi dua checkout
// bersamaan untuk produk yang sama diproses satu per satu: yang kedua melihat tahanan yang pertama.
// Harga selalu diambil dari baris produk yang terkunci, bukan dari klien.
export const createOrderWithReservation = async (userId, orderCode, items) => {
    // Gabungkan item yang produknya sama (cegah memecah jumlah supaya lolos pengecekan)
    const wanted = new Map();
    for (const item of items) {
        const id = Number(item.productId);
        wanted.set(id, (wanted.get(id) || 0) + Number(item.quantity));
    }
    const productIds = [...wanted.keys()].sort((a, b) => a - b);
    const holdMinutes = getStockHoldMinutes();

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        // 1. Kunci baris produk
        const [products] = await connection.query(
            'SELECT id, name, price, stock FROM products WHERE id IN (?) ORDER BY id FOR UPDATE',
            [productIds]
        );
        const productById = new Map(products.map(p => [Number(p.id), p]));

        for (const id of productIds) {
            if (!productById.has(id)) {
                throw new CheckoutError(`Produk dengan ID ${id} tidak ditemukan`, 404);
            }
        }

        // 2. Hitung stok yang sedang ditahan pesanan pending lain.
        //    Dibaca SETELAH produk terkunci, jadi pembayaran yang baru commit pasti sudah terlihat.
        //    Waktu dihitung di sisi database (NOW()) supaya tidak terpengaruh zona waktu Node.
        const [reservedRows] = await connection.query(
            `SELECT oi.product_id, SUM(oi.quantity) AS reserved
             FROM order_items oi
             JOIN orders o ON o.id = oi.order_id
             WHERE oi.product_id IN (?)
               AND o.payment_status = 'pending'
               AND o.created_at > (NOW() - INTERVAL ? MINUTE)
             GROUP BY oi.product_id`,
            [productIds, holdMinutes]
        );
        const reservedByProduct = new Map(reservedRows.map(r => [Number(r.product_id), Number(r.reserved)]));

        // 3. Validasi stok tersedia, hitung total
        let totalAmount = 0;
        const itemDetails = [];
        const orderItems = [];

        for (const id of productIds) {
            const product = productById.get(id);
            const quantity = wanted.get(id);
            const reserved = reservedByProduct.get(id) || 0;
            const available = Math.max(product.stock - reserved, 0);

            if (quantity > available) {
                const heldNote = reserved > 0
                    ? ` (${reserved} sedang ditahan pesanan lain yang belum dibayar)`
                    : '';
                throw new CheckoutError(
                    `Stok produk "${product.name}" tidak mencukupi. Tersisa ${available}${heldNote}, diminta ${quantity}.`
                );
            }

            const price = parseFloat(product.price);
            totalAmount += price * quantity;
            itemDetails.push({ id: String(id), price, quantity, name: product.name });
            orderItems.push({ productId: id, quantity, price });
        }

        // 4. Simpan pesanan + item
        const [orderResult] = await connection.query(
            `INSERT INTO orders (user_id, order_code, total_amount, payment_status)
             VALUES (?, ?, ?, 'pending')`,
            [userId, orderCode, totalAmount]
        );
        const orderId = orderResult.insertId;

        await connection.query(
            `INSERT INTO order_items (order_id, product_id, quantity, price, subtotal) VALUES ?`,
            [orderItems.map(i => [orderId, i.productId, i.quantity, i.price, i.quantity * i.price])]
        );

        await connection.commit();
        return { orderId, totalAmount, itemDetails };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// Update payment status and details
export const updatePaymentStatus = async (orderCode, status, paymentMethod, midtransId, paymentUrl) => {
    const query = `
        UPDATE orders 
        SET payment_status = ?, 
            payment_method = ?, 
            midtrans_transaction_id = ?, 
            payment_url = ?
        WHERE order_code = ? AND payment_status = 'pending'
    `;
    // Syarat 'pending': fungsi ini cuma mengisi detail pembayaran pesanan yang baru dibuat,
    // jadi tidak bisa dipakai untuk menimpa pesanan paid/cancelled.
    const [result] = await pool.query(query, [status, paymentMethod, midtransId, paymentUrl, orderCode]);
    return result;
};

// Simpan channel pembayaran sebenarnya (mis. "Transfer Bank - BCA VA") dan ID transaksi Midtrans.
// Tidak menyentuh payment_status. Pesanan yang sudah dibatalkan pelanggan tidak diubah.
export const updatePaymentChannel = async (orderCode, paymentMethod, midtransTransactionId) => {
    const [result] = await pool.query(
        `UPDATE orders
         SET payment_method = ?,
             midtrans_transaction_id = COALESCE(?, midtrans_transaction_id)
         WHERE order_code = ? AND payment_status <> 'cancelled'`,
        [paymentMethod, midtransTransactionId || null, orderCode]
    );
    return result.affectedRows > 0;
};

// Get order by order code
export const getOrderByCode = async (orderCode) => {
    const [rows] = await pool.query('SELECT * FROM orders WHERE order_code = ?', [orderCode]);
    return rows[0];
};

// Dilempar saat mode strict menemukan stok yang tidak cukup (transaksi di-rollback).
export class InsufficientStockError extends Error {
    constructor(details) {
        super('Stok tidak cukup');
        this.code = 'INSUFFICIENT_STOCK';
        this.details = details; // [{ productId, name, stock, needed }]
    }
}

// Tandai pesanan LUNAS dan kurangi stok dalam SATU transaksi database.
// UPDATE-nya bersyarat (hanya dari 'pending'/'failed'), jadi kalau webhook Midtrans,
// tombol "Cek Status" pelanggan, dan klik admin masuk bersamaan, cuma satu yang
// berhasil (affectedRows = 1) dan hanya satu itu yang memotong stok.
// Return true kalau transisi ini yang berhasil, false kalau sudah paid/cancelled.
//
// Stok yang tidak cukup TIDAK lagi disembunyikan:
// - strict = true  (tombol "Tandai Lunas" admin): semuanya di-rollback dan dilempar
//   InsufficientStockError, jadi admin tahu dan bisa menyelesaikannya.
// - strict = false (webhook/Cek Status Midtrans): uang pelanggan sudah masuk sehingga
//   pembayaran tidak bisa ditolak. Pesanan tetap lunas, stok dikunci di 0, dan dicatat
//   keras di log ([STOK-KURANG]) supaya admin menindaklanjuti (kirim parsial/refund).
export const markOrderPaidAndDecrementStock = async (orderCode, { strict = false } = {}) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const [result] = await connection.query(
            `UPDATE orders SET payment_status = 'paid'
             WHERE order_code = ? AND payment_status IN ('pending', 'failed')`,
            [orderCode]
        );

        if (result.affectedRows === 0) {
            await connection.rollback();
            return false;
        }

        const [items] = await connection.query(
            `SELECT oi.product_id, oi.quantity
             FROM order_items oi
             JOIN orders o ON o.id = oi.order_id
             WHERE o.order_code = ?
             ORDER BY oi.product_id`,   // urutan tetap -> dua transaksi bersamaan tidak saling deadlock
            [orderCode]
        );

        const shortages = [];
        for (const item of items) {
            const [rows] = await connection.query(
                'SELECT name, stock FROM products WHERE id = ? FOR UPDATE',
                [item.product_id]
            );
            const stock = rows[0] ? rows[0].stock : 0;

            if (stock < item.quantity) {
                shortages.push({
                    productId: item.product_id,
                    name: rows[0] ? rows[0].name : '(produk sudah dihapus)',
                    stock,
                    needed: item.quantity
                });
            }

            await connection.query(
                'UPDATE products SET stock = GREATEST(stock - ?, 0) WHERE id = ?',
                [item.quantity, item.product_id]
            );
        }

        if (shortages.length > 0) {
            if (strict) {
                throw new InsufficientStockError(shortages); // catch di bawah -> rollback
            }
            console.error(`[STOK-KURANG] Pesanan ${orderCode} lunas tetapi stok tidak cukup:`, JSON.stringify(shortages));
        }

        await connection.commit();
        return true;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

// Tandai gagal, hanya kalau masih 'pending' (tidak pernah menimpa paid/cancelled)
export const markOrderFailed = async (orderCode) => {
    const [result] = await pool.query(
        `UPDATE orders SET payment_status = 'failed'
         WHERE order_code = ? AND payment_status = 'pending'`,
        [orderCode]
    );
    return result.affectedRows > 0;
};