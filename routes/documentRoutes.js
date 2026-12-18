const express = require('express');
const DocumentController = require('../controllers/documentController');
const {
  requireAuth,
  requireAuthOrSignedDownload,
  requireRole
} = require('../middlewares/authMiddleware');
const { uploadPdf } = require('../middlewares/uploadMiddleware');
const { requireFields } = require('../middlewares/validateMiddleware');

const router = express.Router();

router.get('/', requireAuth, DocumentController.list);
router.post('/sync-drive-all', requireAuth, requireRole('Admin'), DocumentController.syncDriveAll);
router.get('/:id', requireAuth, DocumentController.getById);
router.get('/:id/download', requireAuthOrSignedDownload, DocumentController.download);
router.post(
  '/',
  requireAuth,
  uploadPdf.single('file'),
  requireFields(['customer_id']),
  DocumentController.upload
);
router.post('/:id/reindex', requireAuth, requireRole('Admin'), DocumentController.reindex);
router.put('/:id', requireAuth, requireRole('Admin'), DocumentController.update);
router.delete('/:id', requireAuth, requireRole('Admin'), DocumentController.remove);

module.exports = router;
