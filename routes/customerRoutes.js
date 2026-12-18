const express = require('express');
const CustomerController = require('../controllers/customerController');
const { requireAuth, requireRole } = require('../middlewares/authMiddleware');
const { requireFields } = require('../middlewares/validateMiddleware');

const router = express.Router();

router.use(requireAuth);

router.get('/', CustomerController.list);
router.get('/:id', CustomerController.getById);
router.get('/:id/dashboard', CustomerController.getDashboard);
router.get('/:id/activity', CustomerController.getActivity);
router.post('/', requireFields(['name', 'mobile_number']), CustomerController.create);
router.post('/:id/sync-drive', CustomerController.syncDrive);
router.put('/:id', CustomerController.update);
router.delete('/:id', requireRole('Admin'), CustomerController.remove);

module.exports = router;
