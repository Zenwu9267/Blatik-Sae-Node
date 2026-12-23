import express from 'express';
import { getDashboardStats } from '../controllers/dashboardController.js';

import { verifyToken, verifyAdmin } from '../middleware/verifyToken.js';

const router = express.Router();

router.get('/stats', verifyToken, verifyAdmin, getDashboardStats);

export default router;