import express from 'express';
import { createTransaction, notificationHandler, syncPaymentStatus } from '../controllers/transactionController.js';
import { verifyToken } from '../middleware/verifyToken.js';

const router = express.Router();

router.post('/create', verifyToken, createTransaction);
router.post('/check-status', verifyToken, syncPaymentStatus);
// Webhook dari server Midtrans: tanpa token (keasliannya diverifikasi lewat Midtrans)
router.post('/notification', notificationHandler);

export default router;