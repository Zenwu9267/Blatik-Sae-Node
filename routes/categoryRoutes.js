import express from 'express';
import { addCategory, editCategory, getCategory, removeCategory, getListCategories } from '../controllers/categoryController.js'
import { verifyToken, verifyAdmin } from '../middleware/verifyToken.js';

const router = express.Router();

router.get('/get_category', getCategory);
router.get('/list_categories', getListCategories);
router.post('/create_category', verifyToken, verifyAdmin, addCategory);
router.post('/update_category', verifyToken, verifyAdmin, editCategory);
router.delete('/remove_category', verifyToken, verifyAdmin, removeCategory);

export default router;