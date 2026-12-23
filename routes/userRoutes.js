import express from 'express';
import { getUsers, getUser, editUser, removeUser, changePassword, setUserStatus } from '../controllers/userController.js';
import { verifyToken, verifyAdmin } from '../middleware/verifyToken.js';

const router = express.Router();

router.get('/list', verifyToken, verifyAdmin, getUsers);
router.get('/get', verifyToken, getUser);
router.put('/update', verifyToken, editUser);
router.put('/status', verifyToken, verifyAdmin, setUserStatus);
router.delete('/delete', verifyToken, verifyAdmin, removeUser);
router.put('/change-password', verifyToken, changePassword);

export default router;