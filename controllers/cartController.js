import {
    getCartByUserId,
    createCart,
    getCartItemByProduct,
    addItemToCart,
    updateCartItem,
    getCartItems,
    removeCartItem,
    getCartItemById,
    getCartItemOwnerId
} from '../model/cartModel.js';
import { getProductWithAvailability } from '../model/productModel.js';

// Batas jumlah per produk di keranjang.
// Stok tersedia > 0  -> maksimal sebesar stok tersedia.
// Stok tersedia = 0  -> produk pre-order, batas mengikuti batas di halaman produk (100).
const PREORDER_LIMIT = 100;
const maxQtyFor = (product) => {
    const available = parseInt(product.available) || 0;
    return available > 0 ? available : PREORDER_LIMIT;
};

// Add item to cart
export const addToCart = async (req, res) => {
    const { userId, productId, quantity } = req.body;

    if (!userId || !productId || !quantity) {
        return res.status(400).json({ message: 'ID pengguna, ID produk, dan jumlah wajib diisi' });
    }

    // Keranjang hanya boleh diubah pemiliknya (id diambil dari token, bukan dari klien)
    if (Number(userId) !== Number(req.user.id)) {
        return res.status(403).json({ message: 'Akses Ditolak. Anda tidak berhak mengubah keranjang pengguna lain' });
    }

    try {
        // 1. Check if product exists and get price
        const product = await getProductWithAvailability(productId);
        if (!product) {
            return res.status(404).json({ message: 'Produk tidak ditemukan' });
        }
        const price = parseFloat(product.price);
        const maxQty = maxQtyFor(product);

        // 2. Check if user has a cart, create if not
        let cart = await getCartByUserId(userId);
        if (!cart) {
            const cartId = await createCart(userId);
            cart = { id: cartId };
        }

        // 3. Check if item already in cart
        const existingItem = await getCartItemByProduct(cart.id, productId);

        const alreadyInCart = existingItem ? existingItem.quantity : 0;
        if (alreadyInCart + parseInt(quantity) > maxQty) {
            const room = Math.max(maxQty - alreadyInCart, 0);
            return res.status(400).json({
                error: true,
                max: maxQty,
                message: room === 0
                    ? `Jumlah "${product.name}" di keranjang sudah mencapai batas stok (${maxQty}).`
                    : `Stok "${product.name}" tersisa ${maxQty}. Kamu sudah punya ${alreadyInCart} di keranjang, jadi hanya bisa menambah ${room} lagi.`
            });
        }

        if (existingItem) {
            // Update quantity
            const newQuantity = existingItem.quantity + parseInt(quantity);
            const newSubtotal = newQuantity * price;
            await updateCartItem(existingItem.id, newQuantity, newSubtotal);
            return res.status(200).json({ message: 'Item keranjang berhasil diperbarui' });
        } else {
            // Add new item
            const subtotal = parseInt(quantity) * price;
            await addItemToCart(cart.id, productId, parseInt(quantity), subtotal);
            return res.status(201).json({ message: 'Produk berhasil ditambahkan ke keranjang' });
        }

    } catch (error) {
        console.error('Error adding to cart:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Get cart details
export const getCart = async (req, res) => {
    const { userId } = req.query;

    if (!userId) {
        return res.status(400).json({ message: 'ID pengguna wajib diisi' });
    }

    // Keranjang hanya boleh dilihat pemiliknya
    if (Number(userId) !== Number(req.user.id)) {
        return res.status(403).json({ message: 'Akses Ditolak. Anda tidak berhak melihat keranjang pengguna lain' });
    }

    try {
        const cart = await getCartByUserId(userId);
        if (!cart) {
            return res.status(200).json({ 
                message: 'Keranjang kosong', 
                data: { items: [], total_amount: 0 } 
            });
        }

        const rawItems = await getCartItems(cart.id);

        // Sertakan stok tersedia & batas jumlah supaya tampilan keranjang bisa membatasi input
        const items = await Promise.all(rawItems.map(async (item) => {
            const product = await getProductWithAvailability(item.product_id);
            return {
                ...item,
                available: product ? parseInt(product.available) || 0 : 0,
                max_quantity: product ? maxQtyFor(product) : PREORDER_LIMIT
            };
        }));

        // Calculate total amount
        const totalAmount = items.reduce((sum, item) => sum + parseFloat(item.subtotal), 0);

        res.status(200).json({
            data: {
                cart_id: cart.id,
                items: items,
                total_amount: totalAmount
            }
        });

    } catch (error) {
        console.error('Error getting cart:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Update cart item quantity
export const updateCartItemQuantity = async (req, res) => {
    const { itemId, quantity } = req.body;

    if (!itemId || !quantity) {
        return res.status(400).json({ message: 'ID item dan jumlah wajib diisi' });
    }

    try {
        const item = await getCartItemById(itemId);
        if (!item) {
            return res.status(404).json({ message: 'Item keranjang tidak ditemukan' });
        }

        // Item hanya boleh diubah oleh pemilik keranjangnya
        const ownerId = await getCartItemOwnerId(itemId);
        if (Number(ownerId) !== Number(req.user.id)) {
            return res.status(403).json({ message: 'Akses Ditolak. Anda tidak berhak mengubah item keranjang pengguna lain' });
        }

        const product = await getProductWithAvailability(item.product_id);
        if (!product) {
            return res.status(404).json({ message: 'Produk tidak ditemukan' });
        }

        const maxQty = maxQtyFor(product);
        if (parseInt(quantity) > maxQty) {
            return res.status(400).json({
                error: true,
                max: maxQty,
                message: `Stok "${product.name}" hanya tersisa ${maxQty}. Jumlah tidak bisa melebihi stok yang tersedia.`
            });
        }

        const price = parseFloat(product.price);
        const newSubtotal = parseInt(quantity) * price;

        await updateCartItem(itemId, parseInt(quantity), newSubtotal);

        res.status(200).json({ message: 'Item keranjang berhasil diperbarui' });

    } catch (error) {
        console.error('Error updating cart item:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};

// Remove item from cart
export const removeCartItemController = async (req, res) => {
    const { itemId } = req.body;

    if (!itemId) {
        return res.status(400).json({ message: 'ID item wajib diisi' });
    }

    try {
        const item = await getCartItemById(itemId);
        if (!item) {
            return res.status(404).json({ message: 'Item keranjang tidak ditemukan' });
        }

        // Item hanya boleh dihapus oleh pemilik keranjangnya
        const ownerId = await getCartItemOwnerId(itemId);
        if (Number(ownerId) !== Number(req.user.id)) {
            return res.status(403).json({ message: 'Akses Ditolak. Anda tidak berhak menghapus item keranjang pengguna lain' });
        }

        await removeCartItem(itemId);

        res.status(200).json({ message: 'Produk berhasil dihapus dari keranjang' });

    } catch (error) {
        console.error('Error removing cart item:', error);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};