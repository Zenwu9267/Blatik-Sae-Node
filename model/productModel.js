import pool from '../config/db.js';
import { getStockHoldMinutes } from './transactionModel.js';

// ===== STOK DITAHAN =====
// Rumus SAMA dengan pengecekan checkout (createOrderWithReservation di transactionModel):
//   ditahan  = jumlah di pesanan 'pending' yang umurnya masih di bawah masa tahan
//   tersedia = stok fisik - ditahan (minimal 0)
// `stock` tetap stok FISIK (dipakai form edit admin), jadi angka baru dikirim lewat kolom
// `reserved` dan `available`. Kalau rumus di checkout diubah, ubah juga di sini.
const RESERVED_JOIN = `
    LEFT JOIN (
        SELECT oi.product_id, CAST(SUM(oi.quantity) AS SIGNED) AS reserved
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.payment_status = 'pending'
          AND o.created_at > (NOW() - INTERVAL ? MINUTE)
        GROUP BY oi.product_id
    ) r ON r.product_id = p.id
`;
const RESERVED_COLUMNS = `
    CAST(COALESCE(r.reserved, 0) AS SIGNED) AS reserved,
    CAST(GREATEST(p.stock - COALESCE(r.reserved, 0), 0) AS SIGNED) AS available
`;

export const createProduct = async (name, categoryId, desc, price, stock, image_url) => {
    const [result] = await pool.query('INSERT INTO products (category_id, name, description, price, stock, image_url) VALUES (?, ?, ?, ?, ?, ?)', [categoryId, name, desc, price, stock, image_url]);
    return result.insertId;
}

export const getProductById = async (productId) => {
    const [rows] = await pool.query('SELECT * FROM products WHERE id = ?', [productId]);

    return rows[0];
}

// Detail produk + stok ditahan/tersedia (untuk halaman detail & form edit admin).
// getProductById polos tetap dipakai untuk validasi di controller.
export const getProductWithAvailability = async (productId) => {
    const [rows] = await pool.query(`
        SELECT p.*, ${RESERVED_COLUMNS}
        FROM products p
        ${RESERVED_JOIN}
        WHERE p.id = ?
    `, [getStockHoldMinutes(), productId]);

    return rows[0];
}

export const updateProduct = async (productId, name, categoryId, desc, price, stock, image_url) => {
    await pool.query(`
        UPDATE products SET 
            name = COALESCE(?, name),
            category_id = COALESCE(?, category_id),
            description = COALESCE(?, description),
            price = COALESCE(?, price),
            stock = COALESCE(?, stock),
            image_url = COALESCE(?, image_url)
        WHERE id = ?
    `, [name, categoryId, desc, price, stock, image_url, productId]);
};

export const deleteProduct = async (productId) => {
    await pool.query('DELETE FROM products WHERE id = ?', [productId]);
}

export const searchProductByKeyword = async (keyword) => {
    const result = await pool.query ("SELECT * FROM products WHERE name LIKE CONCAT('%', ?, '%') OR description LIKE CONCAT('%', ?, '%')", [keyword, keyword]);

    return result[0];
}

export const getListProducts = async (search, limit, offset) => {
    const [rows] = await pool.query(`
        SELECT p.*, c.name AS category_name, ${RESERVED_COLUMNS}
        FROM products p
        LEFT JOIN categories c ON p.category_id = c.id
        ${RESERVED_JOIN}
        WHERE p.name LIKE CONCAT('%', ?, '%')
        ORDER BY p.created_at DESC
        LIMIT ? OFFSET ?
        `, [getStockHoldMinutes(), search, limit, offset]);

    return rows;
}

export const getTotalProducts = async (search) => {
    const [[{ total }]] = await pool.query(`
      SELECT COUNT(*) as total
      FROM products
      WHERE name LIKE CONCAT('%', ?, '%')
    `, [search]);

    return total;
}

// Laporan stok (untuk halaman Laporan Penjualan): stok fisik, ditahan, dan tersedia per produk.
// Rumus `reserved` / `available` sama dengan daftar produk dan checkout.
export const getStockReport = async () => {
    const [rows] = await pool.query(`
        SELECT p.id, p.name, c.name AS category_name, p.stock, ${RESERVED_COLUMNS}
        FROM products p
        LEFT JOIN categories c ON p.category_id = c.id
        ${RESERVED_JOIN}
        ORDER BY p.name ASC
    `, [getStockHoldMinutes()]);

    return rows;
};