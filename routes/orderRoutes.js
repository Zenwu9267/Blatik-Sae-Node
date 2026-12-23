import express from 'express';
import {
    getUserOrders,
    getOrderDetails,
    getAllOrdersController,
    getSalesReportController,
    updateOrderStatusController,
    updateShippingStatusController,
    deleteOrderController,
    cancelOrderController
} from '../controllers/orderController.js';
import { verifyToken, verifyAdmin } from '../middleware/verifyToken.js';

const router = express.Router();

// Pelanggan (hanya data miliknya sendiri; dicek di controller)
router.get('/history', verifyToken, getUserOrders);
router.get('/details', verifyToken, getOrderDetails);
router.put('/cancel', verifyToken, cancelOrderController);

// Khusus admin
router.get('/list', verifyToken, verifyAdmin, getAllOrdersController);
router.get('/report', verifyToken, verifyAdmin, getSalesReportController);
router.put('/update-status', verifyToken, verifyAdmin, updateOrderStatusController);
router.put('/update-shipping-status', verifyToken, verifyAdmin, updateShippingStatusController);
router.delete('/delete', verifyToken, verifyAdmin, deleteOrderController);

export default router;