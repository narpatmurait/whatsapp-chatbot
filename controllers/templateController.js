const TemplateModel = require('../models/templateModel');
const WhatsAppService = require('../services/whatsappService');

const ALLOWED_CATEGORIES = ['UTILITY', 'MARKETING', 'AUTHENTICATION'];
const ALLOWED_STATUSES = ['Approved', 'Pending', 'Rejected'];

function sanitizeTemplatePayload(body = {}, isCreate = false) {
  const payload = { ...body };
  if (payload.template_name !== undefined) {
    payload.template_name = String(payload.template_name || '')
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 100);
    if (!payload.template_name) {
      const err = new Error('Template name must contain letters, numbers, or underscores.');
      err.statusCode = 400;
      throw err;
    }
  } else if (isCreate) {
    const err = new Error('Template name is required.');
    err.statusCode = 400;
    throw err;
  }

  if (payload.body !== undefined) {
    payload.body = String(payload.body || '').trim();
    if (!payload.body) {
      const err = new Error('Template body cannot be empty.');
      err.statusCode = 400;
      throw err;
    }
  }

  if (payload.category !== undefined && !ALLOWED_CATEGORIES.includes(payload.category)) {
    const err = new Error('Invalid template category.');
    err.statusCode = 400;
    throw err;
  }

  if (payload.status !== undefined && !ALLOWED_STATUSES.includes(payload.status)) {
    const err = new Error('Invalid template status.');
    err.statusCode = 400;
    throw err;
  }

  return payload;
}

const TemplateController = {
  async list(_req, res, next) {
    try {
      const templates = await TemplateModel.findAll();
      res.json({ success: true, count: templates.length, data: templates });
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      const template = await TemplateModel.findById(req.params.id);
      if (!template) {
        return res.status(404).json({ success: false, message: 'Template not found' });
      }
      return res.json({ success: true, data: template });
    } catch (err) {
      return next(err);
    }
  },

  async create(req, res, next) {
    try {
      const payload = sanitizeTemplatePayload(req.body, true);
      const template = await TemplateModel.create(payload);
      return res.status(201).json({ success: true, data: template });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY' || err.code === '23505') {
        err.statusCode = 409;
        err.message = 'Template with this name already exists';
      }
      return next(err);
    }
  },

  async update(req, res, next) {
    try {
      const payload = sanitizeTemplatePayload(req.body, false);
      const updated = await TemplateModel.update(req.params.id, payload);
      if (!updated) {
        return res.status(404).json({ success: false, message: 'Template not found' });
      }
      return res.json({ success: true, data: updated });
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY' || err.code === '23505') {
        err.statusCode = 409;
        err.message = 'Template with this name already exists';
      }
      return next(err);
    }
  },

  async syncMeta(req, res, next, { fetchTemplatesFn } = {}) {
    try {
      const fetcher = fetchTemplatesFn || (() => WhatsAppService.fetchMessageTemplates());
      const remote = await fetcher();
      if (!remote?.configured) {
        const local = await TemplateModel.findAll();
        return res.json({
          success: true,
          data: {
            configured: false,
            syncedCount: 0,
            createdCount: 0,
            updatedCount: 0,
            totalLocal: local.length,
            message:
              'Meta WABA credentials not configured (demo mode). Add WHATSAPP_MODE=live, WHATSAPP_BUSINESS_ACCOUNT_ID, and WHATSAPP_ACCESS_TOKEN to sync Meta approval statuses.'
          }
        });
      }

      let updatedCount = 0;
      let createdCount = 0;
      for (const item of remote.templates || []) {
        if (!item.template_name) continue;
        const existing = await TemplateModel.findByName(item.template_name);
        if (existing) {
          await TemplateModel.update(existing.id, {
            category: item.category || existing.category,
            language: item.language || existing.language,
            body: item.body || existing.body,
            status: item.status || existing.status
          });
          updatedCount += 1;
        } else if (item.body) {
          await TemplateModel.create(item);
          createdCount += 1;
        }
      }

      const allTemplates = await TemplateModel.findAll();
      return res.json({
        success: true,
        data: {
          configured: true,
          syncedCount: updatedCount + createdCount,
          createdCount,
          updatedCount,
          totalLocal: allTemplates.length,
          message: `Synced Meta approvals: ${updatedCount} updated, ${createdCount} imported.`
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async remove(req, res, next) {
    try {
      const deleted = await TemplateModel.remove(req.params.id);
      if (!deleted) {
        return res.status(404).json({ success: false, message: 'Template not found' });
      }
      return res.json({ success: true, message: 'Template deleted successfully' });
    } catch (err) {
      return next(err);
    }
  }
};

module.exports = TemplateController;
