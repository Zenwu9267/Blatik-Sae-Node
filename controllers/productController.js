import dotenv from 'dotenv';
dotenv.config();

import { getCategoryById } from '../model/categoryModel.js';
import {
    createProduct,
    getProductById,
    getProductWithAvailability,
    updateProduct,
    deleteProduct,
    getListProducts,
    getTotalProducts
} from '../model/productModel.js';

// =========================
// ADD PRODUCT
// =========================
export const addProduct = async (req, res) => {
    // console.log("BODY:", req.body);
    const { name, categoryId, desc, price, stock, imageUrl } = req.body;

    // Validasi input
if (!name || !categoryId || !price || !stock) {
    return res.status(400).json({
        message: 'Nama, kategori, harga, dan stok wajib diisi.'
    });
}

if (name.trim().length < 3) {
    return res.status(400).json({
        message: 'Nama produk minimal 3 karakter.'
    });
}

if (Number(price) <= 0) {
    return res.status(400).json({
        message: 'Harga harus lebih dari 0.'
    });
}

if (Number(stock) < 0) {
    return res.status(400).json({
        message: 'Stok tidak boleh kurang dari 0.'
    });
}

    try {
        const checkCategory = await getCategoryById(categoryId);
        if (!checkCategory) {
            return res.status(404).json({ message: 'Kategori yang dipilih tidak ditemukan' });
        }

        const productId = await createProduct(name, categoryId, desc, price, stock, imageUrl);

        res.status(201).json({
            message: 'Produk berhasil ditambahkan',
            productId
        });
    } catch (error) {
        console.error('Error create product: ', error);
        res.status(500).json({ message: 'Terjadi kesalahan server.' });
    }
};

// =========================
// GET PRODUCT
// =========================
export const getProduct = async (req, res) => {
    const { productId } = req.query;

    try {
        // stock = stok fisik, reserved = ditahan pesanan belum bayar, available = stok yang bisa dibeli
        const result = await getProductWithAvailability(productId);

        if (!result) {
            return res.status(404).json({ message: 'Produk tidak ditemukan' });
        }

        return res.status(200).json({ data: result });
    } catch (error) {
        console.error('Eror get product: ', error);
        return res.status(500).json({ message: 'Terjadi kesalahan server' });
    }
};

// =========================
// EDIT PRODUCT
// =========================
export const editProduct = async (req, res) => {
    const { productId, name, categoryId, desc, price, stock, imageUrl } = req.body;

    if (name && name.trim().length < 3) {
    return res.status(400).json({
        message: 'Nama produk minimal 3 karakter.'
    });
}

if (price !== undefined && Number(price) <= 0) {
    return res.status(400).json({
        message: 'Harga harus lebih dari 0.'
    });
}

if (stock !== undefined && Number(stock) < 0) {
    return res.status(400).json({
        message: 'Stok tidak boleh kurang dari 0.'
    });
}

    try {
        const existingProduct = await getProductById(productId);
        if (!existingProduct) {
            return res.status(404).json({ message: 'Produk tidak ditemukan' });
        }

        if (categoryId) {
            const checkCategory = await getCategoryById(categoryId);
            if (!checkCategory) {
                return res.status(404).json({ message: 'Kategori tidak ditemukan' });
            }
        }

        await updateProduct(productId, name ?? null, categoryId ?? null, desc ?? null, price ?? null, stock ?? null, imageUrl ?? null);

        return res.status(200).json({ message: 'Berhasil memperbaharui produk' });
    } catch (error) {
        console.error('Error update produk: ', error);
        return res.status(500).json({ message: 'Terjadi kesalahan server' });
    }
};

// =========================
// DELETE PRODUCT
// =========================
export const removeProduct = async (req, res) => {
    const { productId } = req.body;

    try {
        const existingProduct = await getProductById(productId);
        if (!existingProduct) {
            return res.status(404).json({ message: 'Produk tidak ditemukan' });
        }

        await deleteProduct(productId);

        return res.status(200).json({ message: 'Berhasil menghapus produk' });
    } catch (error) {
        console.error('Error delete produk: ', error);
        return res.status(500).json({ message: 'Terjadi kesalahan server' });
    }
};

// =========================
// SEARCH & PAGINATION
// =========================
export const searchProduct = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = req.query.limit ? parseInt(req.query.limit) : 10000;
        const offset = (page - 1) * limit;
        const search = req.query.search || '';

        const listProducts = await getListProducts(search, limit, offset);
        const countTotalProducts = await getTotalProducts(search);

        const totalPages = Math.ceil(countTotalProducts / limit);

        res.status(200).json({
            current_page: page,
            total_items: countTotalProducts,
            total_pages: totalPages,
            per_page: limit,
            products: listProducts
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: 'Terjadi kesalahan pada server' });
    }
};