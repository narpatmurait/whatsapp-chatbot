const express = require('express');
const ConversationController = require('../controllers/conversationController');
const { requireAuth } = require('../middlewares/authMiddleware');
const { requireFields } = require('../middlewares/validateMiddleware');

const router = express.Router();

router.use(requireAuth);

router.get('/', ConversationController.list);
router.get('/:id', ConversationController.getById);
router.post('/:id/satisfaction', requireFields(['rating']), ConversationController.rateSatisfaction);
router.post('/:id/resolve', ConversationController.resolveHandover);

module.exports = router;
