const express = require('express');
const NotificationController = require('../controllers/notificationController');
const { requireAuth, requireRole } = require('../middlewares/authMiddleware');
const { requireFields } = require('../middlewares/validateMiddleware');

const router = express.Router();

router.use(requireAuth);

router.get('/', NotificationController.list);
router.post('/', requireFields(['recipient_type', 'event_type', 'title', 'message']), NotificationController.create);
router.post('/expiry-check', requireRole('Admin'), NotificationController.runExpiryCheck);
router.post('/compliance-reminder', requireRole('Admin'), NotificationController.sendComplianceReminder);
router.post(
  '/filing-completed',
  requireFields(['customer_id', 'filing_name']),
  NotificationController.notifyFilingCompleted
);
router.patch('/read-all', NotificationController.markAllAsRead);
router.patch('/:id/read', NotificationController.markAsRead);

module.exports = router;
