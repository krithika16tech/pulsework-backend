const express = require('express');
const {
  register,
  login,
  logout,
  getMe,
  updateProfile,
  getAdminOverview,
} = require('../Controllers/authController');
const { protect, requireAdmin } = require('../Middleware/authMiddleware');

const router = express.Router();

router.post('/register', register);
router.post('/login', login);
router.post('/logout', logout);
router.get('/me', protect, getMe);
router.put('/me', protect, updateProfile);
router.get('/admin/overview', protect, requireAdmin, getAdminOverview);

module.exports = router;
