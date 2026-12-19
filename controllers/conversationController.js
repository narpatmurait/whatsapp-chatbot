const ConversationModel = require('../models/conversationModel');

const ConversationController = {
  async list(_req, res, next) {
    try {
      const conversations = await ConversationModel.findAll();
      res.json({ success: true, count: conversations.length, data: conversations });
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      const conversation = await ConversationModel.findWithMessages(req.params.id);
      if (!conversation) {
        return res.status(404).json({ success: false, message: 'Conversation not found' });
      }
      return res.json({ success: true, data: conversation });
    } catch (err) {
      return next(err);
    }
  },

  async rateSatisfaction(req, res, next) {
    try {
      const rating = Number(req.body.rating);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        return res.status(400).json({ success: false, message: 'Rating must be an integer between 1 and 5' });
      }
      const existing = await ConversationModel.findWithMessages(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Conversation not found' });
      }
      await ConversationModel.setSatisfaction(req.params.id, rating);
      return res.json({ success: true, message: 'Satisfaction rating saved' });
    } catch (err) {
      return next(err);
    }
  },

  async resolveHandover(req, res, next) {
    try {
      const existing = await ConversationModel.findWithMessages(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Conversation not found' });
      }

      const note = String(req.body?.resolution_note || '').trim();
      const messageText =
        note ||
        'Executive handover marked as resolved. Reply "Hi" anytime to open the main menu.';

      await ConversationModel.resolveEscalation(req.params.id);
      await ConversationModel.addMessage({
        conversation_id: existing.id,
        sender: 'admin',
        message_text: messageText,
        intent: 'EXECUTIVE_RESOLVED',
        delivery_status: 'sent'
      });

      const updated = await ConversationModel.findWithMessages(req.params.id);
      return res.json({ success: true, message: 'Escalation resolved', data: updated });
    } catch (err) {
      return next(err);
    }
  }
};

module.exports = ConversationController;
