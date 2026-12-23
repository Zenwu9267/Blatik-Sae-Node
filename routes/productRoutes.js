import express from 'express';
import { addProduct, getProduct, editProduct, removeProduct, searchProduct } from '../controllers/productController.js'
import { verifyToken, verifyAdmin } from '../middleware/verifyToken.js';

const router = express.Router();

router.get('/display_product', searchProduct);
router.get('/get_product', getProduct);
router.post('/add_product', verifyToken, verifyAdmin, addProduct);
router.post('/update_product', verifyToken, verifyAdmin, editProduct);
router.delete('/remove_product', verifyToken, verifyAdmin, removeProduct);

export default router;