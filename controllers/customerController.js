const db = require('../config/db');
const AuthLogModel = require('../models/authLogModel');
const CustomerModel = require('../models/customerModel');
const GoogleDriveService = require('../services/googleDriveService');
const {
  normalizePhoneNumber,
  isValidGstin,
  isValidPan,
  isValidEmail,
  isGstinPanMatch
} = require('../utils/phoneUtils');

function badRequest(message, field) {
  const err = new Error(message);
  err.statusCode = 400;
  if (field) err.field = field;
  return err;
}

function validateAndNormalizeCustomerPayload(body = {}, existing = null) {
  const payload = { ...body };

  if (payload.name !== undefined) {
    payload.name = String(payload.name || '').trim();
    if (payload.name.length < 2) {
      throw badRequest('Customer name must be at least 2 characters.', 'name');
    }
  }

  if (payload.company_name !== undefined) {
    const trimmedCompany = String(payload.company_name || '').trim();
    payload.company_name = trimmedCompany || null;
    if (trimmedCompany && trimmedCompany.length < 2) {
      throw badRequest('Company name must be at least 2 characters.', 'company_name');
    }
  }

  if (payload.mobile_number !== undefined) {
    const normalized = normalizePhoneNumber(payload.mobile_number);
    if (!normalized) {
      throw badRequest(
        'Enter a valid mobile number with country code (default +91 India).',
        'mobile_number'
      );
    }
    payload.mobile_number = normalized;
  }

  if (payload.email !== undefined) {
    const trimmedEmail = String(payload.email || '').trim();
    payload.email = trimmedEmail || null;
    if (trimmedEmail && !isValidEmail(trimmedEmail)) {
      throw badRequest('Enter a valid email address.', 'email');
    }
  }

  if (payload.gst_number !== undefined) {
    const cleanGst = String(payload.gst_number || '').trim().toUpperCase();
    payload.gst_number = cleanGst || null;
    if (cleanGst && !isValidGstin(cleanGst)) {
      throw badRequest('Enter a valid 15-character GSTIN.', 'gst_number');
    }
  }

  if (payload.pan_number !== undefined) {
    const cleanPan = String(payload.pan_number || '').trim().toUpperCase();
    payload.pan_number = cleanPan || null;
    if (cleanPan && !isValidPan(cleanPan)) {
      throw badRequest('Enter a valid 10-character PAN.', 'pan_number');
    }
  }

  const effectiveGst =
    payload.gst_number !== undefined ? payload.gst_number : existing?.gst_number;
  const effectivePan =
    payload.pan_number !== undefined ? payload.pan_number : existing?.pan_number;

  if (effectiveGst && effectivePan && !isGstinPanMatch(effectiveGst, effectivePan)) {
    throw badRequest(
      'GSTIN characters 3–12 must match the customer PAN number.',
      'gst_number'
    );
  }

  if (payload.status !== undefined && !['Active', 'Inactive'].includes(payload.status)) {
    throw badRequest('Account status must be Active or Inactive.', 'status');
  }

  return payload;
}

function withParsedDriveFolder(body = {}) {
  const payload = { ...body };
  if (payload.drive_folder_url !== undefined) {
    const trimmedUrl = String(payload.drive_folder_url || '').trim();
    if (!trimmedUrl) {
      payload.drive_folder_url = null;
      payload.drive_folder_id = null;
    } else {
      const parsed = GoogleDriveService.extractDriveId(trimmedUrl);
      if (!parsed) {
        const err = new Error('Invalid Google Drive folder URL or ID.');
        err.statusCode = 400;
        throw err;
      }
      payload.drive_folder_url = trimmedUrl;
      payload.drive_folder_id = parsed.id;
    }
  }
  return payload;
}

const CustomerController = {
  async list(req, res, next) {
    try {
      const customers = await CustomerModel.findAll({
        status: req.query.status,
        search: req.query.search
      });
      res.json({ success: true, count: customers.length, data: customers });
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      const customer = await CustomerModel.findById(req.params.id);
      if (!customer) {
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }
      return res.json({ success: true, data: customer });
    } catch (err) {
      return next(err);
    }
  },

  async getDashboard(req, res, next) {
    try {
      const dashboard = await CustomerModel.getDashboard(req.params.id);
      if (!dashboard) {
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }
      return res.json({ success: true, data: dashboard });
    } catch (err) {
      return next(err);
    }
  },

  async getActivity(req, res, next) {
    try {
      const customer = await CustomerModel.findById(req.params.id);
      if (!customer) {
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }

      const [docs] = await db.query(
        'SELECT id, document_name, category, version, uploaded_by, created_at FROM documents WHERE customer_id = ? ORDER BY created_at DESC LIMIT 20',
        [customer.id]
      );
      const [msgs] = await db.query(
        `SELECT m.id, m.sender, m.message_text, m.intent, m.delivery_status, m.created_at
         FROM messages m
         JOIN conversations c ON m.conversation_id = c.id
         WHERE c.customer_id = ?
         ORDER BY m.created_at DESC
         LIMIT 25`,
        [customer.id]
      );
      const [notifs] = await db.query(
        'SELECT id, event_type, title, message, delivery_status, created_at FROM notifications WHERE customer_id = ? ORDER BY created_at DESC LIMIT 20',
        [customer.id]
      );
      const authLogs = await AuthLogModel.findByCustomer(customer.id, 15);

      const timeline = [
        ...docs.map((d) => ({
          id: `doc-${d.id}`,
          kind: 'Document',
          title: `Uploaded ${d.document_name} (v${d.version})`,
          detail: `${d.category} · By ${d.uploaded_by}`,
          timestamp: d.created_at
        })),
        ...msgs.map((m) => ({
          id: `msg-${m.id}`,
          kind: 'WhatsApp',
          title:
            m.sender === 'customer'
              ? 'Customer WhatsApp message'
              : `Bot response (${m.intent || 'REPLY'} · ${m.delivery_status || 'sent'})`,
          detail: String(m.message_text || '').slice(0, 140),
          timestamp: m.created_at
        })),
        ...notifs.map((n) => ({
          id: `notif-${n.id}`,
          kind: 'Notification',
          title: n.title,
          detail: `${n.message} (${n.delivery_status || 'sent'})`,
          timestamp: n.created_at
        })),
        ...authLogs.map((a) => ({
          id: `auth-${a.id}`,
          kind: 'Auth',
          title: `${a.action} (${a.status})`,
          detail: a.details || a.actor_identifier,
          timestamp: a.created_at
        }))
      ]
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, 35);

      return res.json({
        success: true,
        count: timeline.length,
        data: timeline
      });
    } catch (err) {
      return next(err);
    }
  },

  async create(req, res, next) {
    try {
      const payload = validateAndNormalizeCustomerPayload(withParsedDriveFolder(req.body));
      const existingMobile = await CustomerModel.findDuplicateByMobile(payload.mobile_number);
      if (existingMobile) {
        return res.status(409).json({
          success: false,
          field: 'mobile_number',
          message: 'A customer with this mobile number already exists.'
        });
      }
      const customer = await CustomerModel.create(payload);
      return res.status(201).json({ success: true, data: customer });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY' || err.code === '23505') {
        err.statusCode = 409;
        err.message = 'Customer with this mobile number or customer_code already exists';
      }
      return next(err);
    }
  },

  async update(req, res, next) {
    try {
      const existing = await CustomerModel.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }
      const payload = validateAndNormalizeCustomerPayload(
        withParsedDriveFolder(req.body),
        existing
      );
      if (payload.mobile_number) {
        const existingMobile = await CustomerModel.findDuplicateByMobile(
          payload.mobile_number,
          existing.id
        );
        if (existingMobile) {
          return res.status(409).json({
            success: false,
            field: 'mobile_number',
            message: 'A customer with this mobile number already exists.'
          });
        }
      }
      const updated = await CustomerModel.update(req.params.id, payload);
      return res.json({ success: true, data: updated });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY' || err.code === '23505') {
        err.statusCode = 409;
        err.message = 'Customer with this mobile number or customer_code already exists';
      }
      return next(err);
    }
  },

  async syncDrive(req, res, next) {
    try {
      const customer = await CustomerModel.findById(req.params.id);
      if (!customer) {
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }

      const summary = await GoogleDriveService.syncCustomerFolder(
        customer,
        req.body?.drive_folder_url
      );
      const refreshed = await CustomerModel.findById(customer.id);
      return res.json({
        success: true,
        data: {
          ...summary,
          customer: refreshed
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async remove(req, res, next) {
    try {
      const deleted = await CustomerModel.remove(req.params.id);
      if (!deleted) {
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }
      return res.json({ success: true, message: 'Customer deleted successfully' });
    } catch (err) {
      return next(err);
    }
  }
};

module.exports = CustomerController;
