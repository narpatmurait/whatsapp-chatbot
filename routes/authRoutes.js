const express = require('express');
const AuthController = require('../controllers/authController');
const { requireAuth, requireRole } = require('../middlewares/authMiddleware');
const { requireFields } = require('../middlewares/validateMiddleware');

const router = express.Router();

router.get('/status', AuthController.status);
router.post('/register', requireFields(['full_name', 'email', 'password']), AuthController.register);
router.post('/login', requireFields(['email', 'password']), AuthController.login);
router.post('/forgot-password', requireFields(['email']), AuthController.forgotPassword);
router.post(
  '/reset-password',
  requireFields(['email', 'reset_code', 'new_password']),
  AuthController.resetPassword
);

router.get('/me', requireAuth, AuthController.me);
router.put('/profile', requireAuth, requireFields(['full_name']), AuthController.updateProfile);
router.put(
  '/password',
  requireAuth,
  requireFields(['current_password', 'new_password']),
  AuthController.changePassword
);

router.get('/users', requireAuth, requireRole('Admin'), AuthController.listUsers);
router.post(
  '/users',
  requireAuth,
  requireRole('Admin'),
  requireFields(['full_name', 'email', 'password']),
  AuthController.createStaffUser
);
router.patch('/users/:id', requireAuth, requireRole('Admin'), AuthController.updateUserRoleAndStatus);
router.get('/logs', requireAuth, requireRole('Admin'), AuthController.listAuthLogs);

router.get('/settings', requireAuth, AuthController.getSettings);
router.put('/settings', requireAuth, requireRole('Admin'), AuthController.updateSettings);

module.exports = router;
