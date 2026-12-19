const express = require('express');
const TemplateController = require('../controllers/templateController');
const { requireAuth, requireRole } = require('../middlewares/authMiddleware');
const { requireFields } = require('../middlewares/validateMiddleware');

const router = express.Router();

router.use(requireAuth);

router.get('/', TemplateController.list);
router.get('/:id', TemplateController.getById);
router.post('/sync-meta', requireRole('Admin'), TemplateController.syncMeta);
router.post('/', requireRole('Admin'), requireFields(['template_name', 'body']), TemplateController.create);
router.put('/:id', requireRole('Admin'), TemplateController.update);
router.delete('/:id', requireRole('Admin'), TemplateController.remove);

module.exports = router;
