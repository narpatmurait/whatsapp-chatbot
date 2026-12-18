const CustomerModel = require('../models/customerModel');
const DocumentModel = require('../models/documentModel');
const NotificationModel = require('../models/notificationModel');
const EmailService = require('./emailService');
const WhatsAppService = require('./whatsappService');

const NotificationService = {
  async notifyAdmin({ customerId = null, eventType, title, message }) {
    return NotificationModel.create({
      recipient_type: 'admin',
      customer_id: customerId,
      event_type: eventType,
      title,
      message,
      delivery_status: 'delivered'
    });
  },

  async notifyCustomer({ customerId, mobileNumber = null, eventType, title, message }) {
    let deliveryStatus = 'sent';
    let targetMobile = mobileNumber;
    let customerRecord = null;

    if (customerId) {
      customerRecord = await CustomerModel.findById(customerId);
      if (!targetMobile) {
        targetMobile = customerRecord?.mobile_number || null;
      }
    }

    if (targetMobile) {
      try {
        const waRes = await WhatsAppService.sendText(targetMobile, `${title}\n${message}`);
        deliveryStatus = waRes?.deliveryStatus || 'sent';
      } catch (_err) {
        deliveryStatus = 'failed';
      }
    }

    if (customerRecord?.email && EmailService.isConfigured()) {
      EmailService.sendCustomerAlertEmail({
        to: customerRecord.email,
        customerName: customerRecord.name,
        title,
        message
      }).catch((mailErr) => {
        console.error('[EmailService] Failed customer alert email:', mailErr.message);
      });
    }

    return NotificationModel.create({
      recipient_type: 'customer',
      customer_id: customerId,
      event_type: eventType,
      title,
      message,
      delivery_status: deliveryStatus
    });
  },

  async runExpiryCheck(daysAhead = 7) {
    const expiringDocs = await DocumentModel.findExpiringWithinDays(daysAhead);
    const created = [];

    for (const doc of expiringDocs) {
      const isExpired = new Date(doc.expiry_date) < new Date(new Date().toDateString());
      const title = isExpired
        ? `Document Expired: ${doc.document_name}`
        : `Document Expiring Soon: ${doc.document_name}`;

      const alreadyNotified = await NotificationModel.existsRecent({
        customer_id: doc.customer_id,
        event_type: 'DOCUMENT_EXPIRES',
        title,
        hours: 24
      });

      if (alreadyNotified) continue;

      const expiryStr = String(doc.expiry_date).slice(0, 10);
      const message = isExpired
        ? `Your ${doc.document_name} expired on ${expiryStr}. Please share updated renewal documents.`
        : `Reminder: Your ${doc.document_name} expires on ${expiryStr}. Please renew on time.`;

      const notif = await this.notifyCustomer({
        customerId: doc.customer_id,
        mobileNumber: doc.mobile_number,
        eventType: 'DOCUMENT_EXPIRES',
        title,
        message
      });
      created.push(notif);
    }

    return {
      scannedCount: expiringDocs.length,
      sentCount: created.length,
      notifications: created
    };
  },

  async notifyServiceStatusChange(service, previousStatus) {
    if (!service || previousStatus === service.status) return { sentCount: 0 };
    const activeCustomers = await CustomerModel.findAll({ status: 'Active' });
    let sentCount = 0;

    for (const cust of activeCustomers) {
      await this.notifyCustomer({
        customerId: cust.id,
        mobileNumber: cust.mobile_number,
        eventType: 'SERVICE_STATUS_CHANGED',
        title: `Service Update: ${service.service_name}`,
        message: `${service.service_name} is now ${service.status}. Contact ABC Consultants or reply on WhatsApp for details.`
      });
      sentCount += 1;
    }
    return { sentCount };
  }
};

module.exports = NotificationService;
