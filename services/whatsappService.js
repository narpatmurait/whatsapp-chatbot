const crypto = require('crypto');
const env = require('../config/env');

function toMetaRecipient(to) {
  return String(to ?? '').replace(/\D/g, '');
}

const WhatsAppService = {
  async uploadMediaBuffer(buffer, filename = 'document.pdf', mimeType = 'application/pdf') {
    if (
      env.whatsapp.mode !== 'live' ||
      !env.whatsapp.accessToken ||
      !env.whatsapp.phoneNumberId ||
      !Buffer.isBuffer(buffer)
    ) {
      return null;
    }

    const url = `https://graph.facebook.com/v20.0/${env.whatsapp.phoneNumberId}/media`;
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([buffer], { type: mimeType }), filename);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.whatsapp.accessToken}`
      },
      body: form
    });

    if (!response.ok) {
      return null;
    }
    const data = await response.json();
    return data?.id || null;
  },

  async sendText(to, text) {
    if (env.whatsapp.mode !== 'live' || !env.whatsapp.accessToken || !env.whatsapp.phoneNumberId) {
      return {
        mode: 'demo',
        messageId: `sim_${crypto.randomUUID()}`,
        deliveryStatus: 'delivered',
        to,
        type: 'text',
        body: text
      };
    }

    const url = `https://graph.facebook.com/v20.0/${env.whatsapp.phoneNumberId}/messages`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.whatsapp.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toMetaRecipient(to),
        type: 'text',
        text: { body: text }
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`WhatsApp API error: ${errText}`);
    }

    const data = await response.json();
    return {
      ...data,
      mode: 'live',
      messageId: data.messages?.[0]?.id || null,
      deliveryStatus: 'sent'
    };
  },

  async sendDocument(to, { documentUrl, filename, caption, mediaBuffer = null }) {
    if (env.whatsapp.mode !== 'live' || !env.whatsapp.accessToken || !env.whatsapp.phoneNumberId) {
      return {
        mode: 'demo',
        messageId: `sim_${crypto.randomUUID()}`,
        deliveryStatus: 'delivered',
        to,
        type: 'document',
        document: {
          link: documentUrl,
          filename,
          caption
        }
      };
    }

    // Prefer direct Meta /media upload when buffer is provided (avoids Vercel 4.5MB download ceiling)
    const mediaId = mediaBuffer ? await this.uploadMediaBuffer(mediaBuffer, filename) : null;
    const documentPayload = mediaId
      ? { id: mediaId, filename, caption }
      : { link: documentUrl, filename, caption };

    const url = `https://graph.facebook.com/v20.0/${env.whatsapp.phoneNumberId}/messages`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.whatsapp.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toMetaRecipient(to),
        type: 'document',
        document: documentPayload
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`WhatsApp API document error: ${errText}`);
    }

    const data = await response.json();
    return {
      ...data,
      mode: 'live',
      mediaId,
      messageId: data.messages?.[0]?.id || null,
      deliveryStatus: 'sent'
    };
  }
};

module.exports = WhatsAppService;
