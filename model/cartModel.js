import pool from '../config/db.js';

// Get cart by user ID
export const getCartByUserId = async (userId) => {
    const [rows] = await pool.query('SELECT * FROM carts WHERE user_id = ?', [userId]);
    return rows[0];
};

// Create new cart
export const createCart = async (userId) => {
    const [result] = await pool.query('INSERT INTO carts (user_id) VALUES (?)', [userId]);
    return result.insertId;
};

// Get item in cart by product ID
export const getCartItemByProduct = async (cartId, productId) => {
    const [rows] = await pool.query(
        'SELECT * FROM cart_items WHERE cart_id = ? AND product_id = ?',
        [cartId, productId]
    );
    return rows[0];
};

// Add item to cart
export const addItemToCart = async (cartId, productId, quantity, subtotal) => {
    const [result] = await pool.query(
        'INSERT INTO cart_items (cart_id, product_id, quantity, subtotal) VALUES (?, ?, ?, ?)',
        [cartId, productId, quantity, subtotal]
    );
    return result.insertId;
};

// Update cart item quantity and subtotal
export const updateCartItem = async (itemId, quantity, subtotal) => {
    const [result] = await pool.query(
        'UPDATE cart_items SET quantity = ?, subtotal = ? WHERE id = ?',
        [quantity, subtotal, itemId]
    );
    return result;
};

// Get all items in a cart with product details
export const getCartItems = async (cartId) => {
    const query = `
        SELECT ci.id, ci.cart_id, ci.product_id, ci.quantity, ci.subtotal, 
               p.name, p.price, p.image_url
        FROM cart_items ci
        JOIN products p ON ci.product_id = p.id
        WHERE ci.cart_id = ?
    `;
    const [rows] = await pool.query(query, [cartId]);
    return rows;
};

// Remove item from cart
export const removeCartItem = async (itemId) => {
    const [result] = await pool.query('DELETE FROM cart_items WHERE id = ?', [itemId]);
    return result;
};

// Get cart item by ID
export const getCartItemById = async (itemId) => {
    const [rows] = await pool.query('SELECT * FROM cart_items WHERE id = ?', [itemId]);
    return rows[0];
};


// Pemilik (user_id) dari sebuah item keranjang, dipakai untuk cek kepemilikan
export const getCartItemOwnerId = async (itemId) => {
    const [rows] = await pool.query(
        'SELECT c.user_id FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE ci.id = ?',
        [itemId]
    );
    return rows[0] ? rows[0].user_id : null;
};