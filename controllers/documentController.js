const fs = require('fs');
const path = require('path');
const AuthLogModel = require('../models/authLogModel');
const DocumentModel = require('../models/documentModel');
const CustomerModel = require('../models/customerModel');
const { uploadsDir } = require('../middlewares/uploadMiddleware');
const GoogleDriveService = require('../services/googleDriveService');
const NotificationService = require('../services/notificationService');
const PdfExtractorService = require('../services/pdfExtractorService');

const UPLOADS_ROOT = path.resolve(uploadsDir);

function hasPdfMagicHeader(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(5);
    const bytesRead = fs.readSync(fd, buf, 0, 5, 0);
    fs.closeSync(fd);
    return bytesRead === 5 && buf.toString('ascii') === '%PDF-';
  } catch {
    return false;
  }
}

const DocumentController = {
  async list(req, res, next) {
    try {
      const docs = await DocumentModel.findAll({
        customer_id: req.query.customer_id,
        category: req.query.category,
        sub_type: req.query.sub_type,
        status: req.query.status
      });
      res.json({ success: true, count: docs.length, data: docs });
    } catch (err) {
      next(err);
    }
  },

  async getById(req, res, next) {
    try {
      const doc = await DocumentModel.findById(req.params.id);
      if (!doc) {
        return res.status(404).json({ success: false, message: 'Document not found' });
      }
      return res.json({ success: true, data: doc });
    } catch (err) {
      return next(err);
    }
  },

  async upload(req, res, next) {
    try {
      const customer = await CustomerModel.findById(req.body.customer_id);
      if (!customer) {
        if (req.file?.path) fs.unlink(req.file.path, () => {});
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }

      // Google Drive Link / Folder Mode (no multipart PDF upload needed)
      const driveUrl = String(req.body.drive_url || '').trim();
      if (!req.file && driveUrl) {
        const parsed = GoogleDriveService.extractDriveId(driveUrl);
        if (!parsed) {
          return res.status(400).json({
            success: false,
            message: 'Invalid Google Drive file or folder link.'
          });
        }

        if (parsed.type === 'folder') {
          const summary = await GoogleDriveService.syncCustomerFolder(customer, driveUrl);
          return res.status(201).json({
            success: true,
            syncedFolder: true,
            data: summary
          });
        }

        const buffer = await GoogleDriveService.downloadFileBuffer(parsed.id);
        const extracted = await PdfExtractorService.extractFromBuffer(buffer);
        const meta = await GoogleDriveService.getFileMetadata(parsed.id);
        const remoteName = meta?.name || req.body.document_name || `Drive_${parsed.id}.pdf`;
        const inferred = GoogleDriveService.inferCategoryAndSubType(remoteName);

        const doc = await DocumentModel.create({
          customer_id: customer.id,
          document_name: req.body.document_name || remoteName.replace(/\.pdf$/i, ''),
          category: req.body.category || inferred.category,
          sub_type: req.body.sub_type || inferred.subType,
          file_name: remoteName.toLowerCase().endsWith('.pdf') ? remoteName : `${remoteName}.pdf`,
          file_path: `gdrive://${parsed.id}`,
          file_size: Number(meta?.size || buffer.length),
          upload_date: req.body.upload_date,
          expiry_date: req.body.expiry_date || null,
          version: req.body.version || '1.0',
          remarks: req.body.remarks || 'Linked from Google Drive',
          extracted_text: extracted.text || null,
          uploaded_by: req.body.uploaded_by || req.user?.full_name || 'Admin',
          ai_index_status: extracted.status,
          indexed_at: new Date(),
          status: req.body.status || 'Available',
          source_type: 'google_drive',
          drive_file_id: parsed.id,
          drive_web_link: meta?.webViewLink || driveUrl,
          drive_modified_at: meta?.modifiedTime ? new Date(meta.modifiedTime) : new Date()
        });

        await NotificationService.notifyCustomer({
          customerId: customer.id,
          mobileNumber: customer.mobile_number,
          eventType: 'DOCUMENT_UPLOADED',
          title: 'New Document Linked',
          message: `Your document "${doc.document_name}" (v${doc.version}) is now available.`
        });

        return res.status(201).json({ success: true, data: doc });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: 'Provide either a PDF file upload or a Google Drive URL (drive_url).'
        });
      }

      if (!hasPdfMagicHeader(req.file.path)) {
        fs.unlink(req.file.path, () => {});
        return res.status(400).json({
          success: false,
          message: 'Uploaded file is not a valid PDF binary (missing %PDF- signature).'
        });
      }

      const extracted = await PdfExtractorService.extractFromFile(req.file.path);

      const doc = await DocumentModel.create({
        customer_id: customer.id,
        document_name: req.body.document_name || req.file.originalname,
        category: req.body.category || 'Others',
        sub_type: req.body.sub_type || null,
        file_name: req.file.originalname,
        file_path: req.file.path,
        file_size: req.file.size,
        upload_date: req.body.upload_date,
        expiry_date: req.body.expiry_date || null,
        version: req.body.version || '1.0',
        remarks: req.body.remarks || null,
        extracted_text: extracted.text || null,
        uploaded_by: req.body.uploaded_by || req.user?.full_name || 'Admin',
        ai_index_status: extracted.status,
        indexed_at: new Date(),
        status: req.body.status || 'Available',
        source_type: 'upload'
      });

      await NotificationService.notifyCustomer({
        customerId: customer.id,
        mobileNumber: customer.mobile_number,
        eventType: 'DOCUMENT_UPLOADED',
        title: 'New Document Uploaded',
        message: `Your document "${doc.document_name}" (v${doc.version}) has been uploaded.`
      });

      return res.status(201).json({ success: true, data: doc });
    } catch (err) {
      if (req.file?.path) {
        fs.unlink(req.file.path, () => {});
      }
      await NotificationService.notifyAdmin({
        customerId: req.body.customer_id || null,
        eventType: 'DOCUMENT_UPLOAD_FAILED',
        title: 'Document Upload Failed',
        message: `Failed to upload document: ${err.message}`
      }).catch(() => {});
      return next(err);
    }
  },

  async syncDriveAll(_req, res, next) {
    try {
      const customers = await CustomerModel.findAll({ status: 'Active' });
      const driveCustomers = customers.filter((c) => c.drive_folder_id || c.drive_folder_url);

      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      const errors = [];

      for (const cust of driveCustomers) {
        try {
          const summary = await GoogleDriveService.syncCustomerFolder(cust);
          createdCount += summary.createdCount;
          updatedCount += summary.updatedCount;
          skippedCount += summary.skippedCount;
        } catch (err) {
          errors.push({ customerId: cust.id, name: cust.name, error: err.message });
        }
      }

      return res.json({
        success: true,
        data: {
          syncedCustomers: driveCustomers.length,
          createdCount,
          updatedCount,
          skippedCount,
          errors
        }
      });
    } catch (err) {
      return next(err);
    }
  },

  async download(req, res, next) {
    try {
      const doc = await DocumentModel.findById(req.params.id);
      if (!doc) {
        return res.status(404).json({ success: false, message: 'Document not found' });
      }

      if (req.downloadGrant) {
        if (
          req.downloadGrant.customerId &&
          Number(req.downloadGrant.customerId) !== Number(doc.customer_id)
        ) {
          return res.status(403).json({ success: false, message: 'Signed link does not match document owner' });
        }

        const owner = await CustomerModel.findById(doc.customer_id);
        if (!owner || owner.status !== 'Active') {
          return res.status(403).json({
            success: false,
            message: 'Document access revoked because customer account is inactive'
          });
        }
      }

      const logDownload = () =>
        AuthLogModel.create({
          actor_type: req.user ? 'admin' : 'customer',
          actor_identifier: req.user ? req.user.email : `cust:${doc.customer_id}`,
          user_id: req.user?.id || null,
          customer_id: doc.customer_id,
          action: 'DOCUMENT_DOWNLOAD',
          status: 'success',
          ip_address: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || null,
          details: `Downloaded "${doc.document_name}" (v${doc.version})`
        }).catch(() => {});

      if (doc.source_type === 'google_drive' && doc.drive_file_id) {
        const buffer = await GoogleDriveService.downloadFileBuffer(doc.drive_file_id);
        await CustomerModel.touchLastDownload(doc.customer_id);
        await logDownload();

        const safeFileName = String(doc.file_name || 'document.pdf').replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
        return res.send(buffer);
      }

      const absolutePath = path.resolve(doc.file_path);
      if (!absolutePath.startsWith(UPLOADS_ROOT)) {
        return res.status(403).json({ success: false, message: 'Invalid storage file path' });
      }
      if (!fs.existsSync(absolutePath)) {
        return res.status(404).json({ success: false, message: 'PDF file missing from storage' });
      }

      await CustomerModel.touchLastDownload(doc.customer_id);
      await logDownload();
      return res.download(absolutePath, doc.file_name);
    } catch (err) {
      return next(err);
    }
  },

  async update(req, res, next) {
    try {
      const existing = await DocumentModel.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Document not found' });
      }

      let extracted = { text: existing.extracted_text, status: existing.ai_index_status };
      if (!existing.extracted_text) {
        if (existing.source_type === 'google_drive' && existing.drive_file_id) {
          const buf = await GoogleDriveService.downloadFileBuffer(existing.drive_file_id).catch(() => null);
          if (buf) extracted = await PdfExtractorService.extractFromBuffer(buf);
        } else if (existing.file_path && fs.existsSync(path.resolve(existing.file_path))) {
          extracted = await PdfExtractorService.extractFromFile(existing.file_path);
        }
      }

      const nextStatus =
        extracted.status === 'Indexed'
          ? 'Indexed'
          : existing.extracted_text
            ? existing.ai_index_status
            : extracted.status;

      const updated = await DocumentModel.update(req.params.id, {
        ...req.body,
        extracted_text: extracted.text || existing.extracted_text,
        ai_index_status: nextStatus,
        indexed_at: extracted.text && !existing.extracted_text ? new Date() : existing.indexed_at
      });

      return res.json({ success: true, data: updated });
    } catch (err) {
      return next(err);
    }
  },

  async reindex(req, res, next) {
    try {
      const existing = await DocumentModel.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Document not found' });
      }

      let extracted;
      if (existing.source_type === 'google_drive' && existing.drive_file_id) {
        const buf = await GoogleDriveService.downloadFileBuffer(existing.drive_file_id);
        extracted = await PdfExtractorService.extractFromBuffer(buf);
      } else {
        extracted = await PdfExtractorService.extractFromFile(existing.file_path);
      }

      const updated = await DocumentModel.update(req.params.id, {
        extracted_text: extracted.text || null,
        ai_index_status: extracted.status,
        indexed_at: new Date()
      });
      return res.json({ success: true, data: updated });
    } catch (err) {
      return next(err);
    }
  },

  async remove(req, res, next) {
    try {
      const doc = await DocumentModel.findById(req.params.id);
      if (!doc) {
        return res.status(404).json({ success: false, message: 'Document not found' });
      }
      await DocumentModel.remove(req.params.id);
      if (doc.source_type !== 'google_drive' && doc.file_path && fs.existsSync(doc.file_path)) {
        fs.unlink(doc.file_path, () => {});
      }
      return res.json({ success: true, message: 'Document deleted successfully' });
    } catch (err) {
      return next(err);
    }
  }
};

module.exports = DocumentController;
