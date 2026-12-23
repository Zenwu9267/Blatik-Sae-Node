import express from 'express';
import { addToCart, getCart, updateCartItemQuantity, removeCartItemController } from '../controllers/cartController.js';

import { verifyToken } from '../middleware/verifyToken.js';

const router = express.Router();

router.post('/add', verifyToken, addToCart);
router.get('/', verifyToken, getCart);
router.put('/update', verifyToken, updateCartItemQuantity);
router.delete('/remove', verifyToken, removeCartItemController);

export default router;