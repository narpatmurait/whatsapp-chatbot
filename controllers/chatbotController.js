const crypto = require('crypto');
const env = require('../config/env');
const ConversationModel = require('../models/conversationModel');
const ChatbotService = require('../services/chatbotService');

function verifyMetaSignature(req) {
  const secret = env.whatsapp.appSecret;
  if (!secret) {
    // Mandatory in production; skipped only in local demo dev when no app secret configured
    return env.nodeEnv !== 'production';
  }

  const signatureHeader = String(req.headers['x-hub-signature-256'] || '').trim();
  if (!signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const rawPayload = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const expected =
    'sha256=' + crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');

  const providedBuf = Buffer.from(signatureHeader);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

const ChatbotController = {
  verifyWebhook(req, res) {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token === env.whatsapp.verifyToken) {
      return res.status(200).send(challenge);
    }
    return res.status(403).json({ success: false, message: 'Webhook verification failed' });
  },

  async receiveWebhook(req, res, next) {
    try {
      if (!verifyMetaSignature(req)) {
        return res.status(401).json({
          success: false,
          message: 'Invalid or missing X-Hub-Signature-256 webhook signature'
        });
      }

      const entry = req.body.entry?.[0];
      const change = entry?.changes?.[0]?.value;

      // Update delivery status when Meta sends status webhooks (sent / delivered / read / failed)
      const statuses = Array.isArray(change?.statuses) ? change.statuses : [];
      for (const st of statuses) {
        if (st.id && st.status) {
          await ConversationModel.updateDeliveryStatus(st.id, st.status).catch(() => {});
        }
      }

      const msg = change?.messages?.[0];
      if (!msg) {
        return res.status(200).json({ success: true, statusesProcessed: statuses.length });
      }

      const from = msg.from;
      const text = msg.text?.body || msg.button?.text || '';
      const result = await ChatbotService.handleIncomingMessage(from, text);

      return res.status(200).json({ success: true, data: result });
    } catch (err) {
      return next(err);
    }
  },

  async simulateMessage(req, res, next) {
    try {
      const { mobile_number, message } = req.body;
      const result = await ChatbotService.handleIncomingMessage(mobile_number, message);
      return res.json({ success: true, data: result });
    } catch (err) {
      return next(err);
    }
  }
};

module.exports = ChatbotController;
