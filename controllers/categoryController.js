import dotenv from 'dotenv';
dotenv.config();

import { getCategoryByName, createCategory, getCategoryById, updateCategory, deleteCategory, getAllCategories } from '../model/categoryModel.js';

export const addCategory = async (req, res) => {
    const { name, desc, imageUrl } = req.body;

    try {
        const existingCategory = await getCategoryByName(name);
        if (existingCategory) {
            return res.status(400).json({ message: 'Nama kategori sudah digunakan'});
        }

        const categoryId = await createCategory(name, desc, imageUrl);

        return res.status(201).json({ message: 'Kategori berhasil ditambahkan'});
    } catch (error) {
        console.error('Error create category: ', error);
        return res.status(500).json({ message: 'Terjadi kesalahan server'});
    }
};

export const getCategory = async (req,res) => {
    const {categoryId} = req.query;

    try {
        const result = await getCategoryById(categoryId);

        if (!result) {
            return res.status(404).json({message: 'Kategori tidak ditemukan'});
        }

        // return res.json({ result });
        return res.status(200).json({ data: result });
    } catch (error) {
        console.error('Error get category: ', error);
        return res.status(500).json({message: 'Terjadi kesalahan server'});
    }
}

export const getListCategories = async (req, res) => {
    try {
        const categories = await getAllCategories(); // ambil semua kategori

        return res.status(200).json(categories);
    } catch (error) {
        console.error("Error get categories:", error);
        return res.status(500).json({ message: "Terjadi kesalahan server" });
    }
};

export const editCategory = async (req, res) => {
    const {categoryId, name, desc, imageUrl } = req.body;
    const existingCategory = await getCategoryById(categoryId);

    if (!existingCategory) {
        return res.status(404).json({ message: 'Kategori tidak ditemukan' });
    }

    try {
        await updateCategory(categoryId, name ?? null, desc ?? null, imageUrl ?? null);

        return res.status(200).json({ message: 'Kategori berhasil diperbaharui' })
    } catch (error) {
        console.error('Error update category: ', error);
        return res.status(500).json({ message: 'Terjadi kesalahan server'});
    }
}

export const removeCategory = async (req, res) => {
    const {categoryId} = req.body;

    const existingCategory = await getCategoryById(categoryId);
    if (!existingCategory) {
        return res.status(404).json({ message: 'Kategori tidak ditemukan'});
    }

    try {
        await deleteCategory(categoryId);

        return res.status(200).json({ message: 'Berhasil menghapus kategori'})
    } catch (error) {
        console.error('Error remove category: ', error);
        return res.status(500).json({ message: 'Terjadi kesalahan server'});
    }
}