const db = require('../config/db');
const { getMobileVariants, normalizeIndianMobile } = require('../utils/phoneUtils');

const ConversationModel = {
  async findOrCreateByNumber(whatsappNumber, customerId = null) {
    const variants = getMobileVariants(whatsappNumber);
    const placeholders = variants.map(() => '?').join(', ');
    const [rows] = variants.length
      ? await db.query(
          `SELECT * FROM conversations WHERE whatsapp_number IN (${placeholders}) ORDER BY id DESC LIMIT 1`,
          variants
        )
      : [[]];

    if (rows[0]) {
      if (customerId && !rows[0].customer_id) {
        await db.query('UPDATE conversations SET customer_id = ? WHERE id = ?', [
          customerId,
          rows[0].id
        ]);
        rows[0].customer_id = customerId;
      }
      return rows[0];
    }

    const canonicalNumber = normalizeIndianMobile(whatsappNumber) || whatsappNumber;
    const [result] = await db.query(
      `INSERT INTO conversations (customer_id, whatsapp_number, current_menu_state, is_authenticated)
       VALUES (?, ?, 'MAIN_MENU', FALSE)`,
      [customerId, canonicalNumber]
    );

    const [created] = await db.query('SELECT * FROM conversations WHERE id = ?', [result.insertId]);
    return created[0];
  },

  async updateState(id, updates) {
    const fields = [];
    const params = [];

    for (const [key, val] of Object.entries(updates)) {
      fields.push(`${key} = ?`);
      params.push(val);
    }

    if (!fields.length) return;
    fields.push('last_message_at = NOW()');
    params.push(id);

    await db.query(`UPDATE conversations SET ${fields.join(', ')} WHERE id = ?`, params);
  },

  async addMessage(data) {
    const [result] = await db.query(
      `INSERT INTO messages
        (conversation_id, sender, message_text, intent, document_id, ai_confidence, response_time_ms, is_failed_request, whatsapp_message_id, delivery_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.conversation_id,
        data.sender,
        data.message_text,
        data.intent || null,
        data.document_id || null,
        data.ai_confidence ?? null,
        data.response_time_ms ?? null,
        Boolean(data.is_failed_request),
        data.whatsapp_message_id || null,
        data.delivery_status || 'sent'
      ]
    );
    await db.query('UPDATE conversations SET last_message_at = NOW() WHERE id = ?', [
      data.conversation_id
    ]);
    return result.insertId;
  },

  async updateDeliveryStatus(whatsappMessageId, status) {
    if (!whatsappMessageId) return false;
    const allowed = ['queued', 'sent', 'delivered', 'read', 'failed'];
    if (!allowed.includes(status)) return false;
    const [result] = await db.query(
      'UPDATE messages SET delivery_status = ? WHERE whatsapp_message_id = ?',
      [status, whatsappMessageId]
    );
    return result.affectedRows > 0;
  },

  async findAll() {
    const [rows] = await db.query(
      `SELECT conv.*, c.name AS customer_name, c.company_name, c.customer_code,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = conv.id) AS message_count
       FROM conversations conv
       LEFT JOIN customers c ON conv.customer_id = c.id
       ORDER BY conv.last_message_at DESC`
    );
    if (!rows.length) return [];

    const [allMessages] = await db.query(
      `SELECT m.*, d.document_name, d.file_name
       FROM messages m
       LEFT JOIN documents d ON m.document_id = d.id
       ORDER BY m.created_at ASC, m.id ASC`
    );

    const byConv = new Map();
    for (const msg of allMessages) {
      if (!byConv.has(msg.conversation_id)) byConv.set(msg.conversation_id, []);
      byConv.get(msg.conversation_id).push(msg);
    }

    return rows.map((conv) => ({
      ...conv,
      messages: byConv.get(conv.id) || []
    }));
  },

  async findWithMessages(id) {
    const [convs] = await db.query(
      `SELECT conv.*, c.name AS customer_name, c.company_name, c.customer_code
       FROM conversations conv
       LEFT JOIN customers c ON conv.customer_id = c.id
       WHERE conv.id = ?`,
      [id]
    );
    if (!convs[0]) return null;

    const [messages] = await db.query(
      `SELECT m.*, d.document_name, d.file_name
       FROM messages m
       LEFT JOIN documents d ON m.document_id = d.id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC, m.id ASC`,
      [id]
    );

    return { ...convs[0], messages };
  },

  async setSatisfaction(id, rating) {
    await db.query('UPDATE conversations SET satisfaction_rating = ? WHERE id = ?', [rating, id]);
  },

  async resolveEscalation(id) {
    const [result] = await db.query(
      "UPDATE conversations SET escalated_to_human = FALSE, current_menu_state = 'MAIN_MENU', last_message_at = NOW() WHERE id = ?",
      [id]
    );
    return result.affectedRows > 0;
  }
};

module.exports = ConversationModel;
