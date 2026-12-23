import pool from '../config/db.js';

export const getCategoryById = async (categoryId) => {
    const [rows] = await pool.query('SELECT * FROM categories WHERE id = ?', [categoryId]);
    return rows[0];
}

export const getCategoryByName = async (name) => {
    const [rows] = await pool.query('SELECT * FROM categories WHERE name = ?', [name]);
    return rows[0];
}

export const getAllCategories = async () => {
    const [rows] = await pool.query("SELECT * FROM categories ORDER BY id DESC");
    return rows;
};


export const createCategory = async (name, desc, imageUrl) => {
    if (imageUrl !== null) {
        const [result] = await pool.query('INSERT INTO categories (name, description, image_url) VALUES (?, ?, ?)', [name, desc, imageUrl]);
        return result.insertId;
    } else {
        const [result] = await pool.query('INSERT INTO categories (name, description) VALUES (?, ?)', [name, desc]);
        return result.insertId;
    }
}

export const updateCategory = async (categoryId, name, desc, imageUrl) => {
    await pool.query(
        `UPDATE categories SET
            name = COALESCE(?, name),
            description = COALESCE(?, description),
            image_url = COALESCE(?, image_url)
        WHERE id = ?`,
        [name ?? null, desc ?? null, imageUrl ?? null, categoryId]
    );
}

export const deleteCategory = async (categoryId) => {
    await pool.query('DELETE FROM categories WHERE id = ?', [categoryId]);
}