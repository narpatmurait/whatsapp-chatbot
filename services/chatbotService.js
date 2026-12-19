const fs = require('fs');
const env = require('../config/env');
const CustomerModel = require('../models/customerModel');
const DocumentModel = require('../models/documentModel');
const ServiceModel = require('../models/serviceModel');
const ConversationModel = require('../models/conversationModel');
const { signDownloadToken } = require('./adminAuthService');
const AuthService = require('./authService');
const AiSearchService = require('./aiSearchService');
const GoogleDriveService = require('./googleDriveService');
const WhatsAppService = require('./whatsappService');
const NotificationService = require('./notificationService');

const CUSTOMER_CATEGORY_LABELS = {
  'Tax Documents': 'GST & Tax Documents',
  'Audit Documents': 'Audit Documents',
  Compliance: 'Compliance Documents',
  Financial: 'Financial & Income Tax Documents',
  Others: 'Company Documents'
};

function getCustomerCategoryLabel(category, overrideLabel = null) {
  if (overrideLabel) return overrideLabel;
  return CUSTOMER_CATEGORY_LABELS[category] || category;
}

function buildMainMenu(customerName = 'there') {
  return [
    `Hello ${customerName} 👋`,
    'Welcome to ABC Consultants.',
    'How can I help you today?',
    '',
    '1. GST Documents',
    '2. Audit Documents',
    '3. Income Tax',
    '4. Company Documents',
    '5. Compliance Documents',
    '6. Talk to Executive'
  ].join('\n');
}

function buildGstMenu() {
  return [
    'Which GST document do you need?',
    '1. GST Certificate',
    '2. GSTR-1',
    '3. GSTR-3B',
    '4. GSTR-9',
    '5. All GST Documents'
  ].join('\n');
}

function buildAuditMenu() {
  return [
    'Available Audit Documents:',
    '1. Audit Report',
    '2. Balance Sheet',
    '3. Profit & Loss',
    '4. Cash Flow',
    '5. Financial Statements'
  ].join('\n');
}

function formatServiceDetails(service) {
  const faqText =
    service.faqs && service.faqs.length
      ? `\n\nFAQs:\n${service.faqs.map((f) => `• ${f.question}\n  ${f.answer}`).join('\n')}`
      : '';
  const docsText =
    service.required_documents && service.required_documents.length
      ? `\nRequired Documents: ${service.required_documents.join(', ')}`
      : '';

  return [
    `*${service.service_name}*`,
    service.description,
    service.processing_time ? `Processing Time: ${service.processing_time}` : null,
    service.charges ? `Charges: ${service.charges}` : null,
    docsText,
    faqText
  ]
    .filter(Boolean)
    .join('\n');
}

function buildSignedDownloadUrl(docId, customerId) {
  const token = signDownloadToken(docId, customerId, 3600);
  return `${env.baseUrl}/api/documents/${docId}/download?token=${encodeURIComponent(token)}`;
}

const ChatbotService = {
  async handleIncomingMessage(mobileNumber, messageText) {
    const startTime = Date.now();
    const trimmed = String(messageText || '').trim();
    const lower = trimmed.toLowerCase();

    const authCheck = await AuthService.verifyCustomerByMobile(mobileNumber);
    const customer = authCheck.customer || null;
    const conversation = await ConversationModel.findOrCreateByNumber(
      mobileNumber,
      customer ? customer.id : null
    );

    await Promise.all([
      customer ? CustomerModel.touchLastChat(customer.id) : Promise.resolve(),
      ConversationModel.addMessage({
        conversation_id: conversation.id,
        sender: 'customer',
        message_text: trimmed,
        delivery_status: 'read'
      })
    ]);

    if (!authCheck.authenticated) {
      const reply = authCheck.message;
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'AUTH_BLOCKED',
        startTime,
        isFailed: true
      });
      return { conversation_id: conversation.id, reply, authenticated: false };
    }

    const isExecutiveRequest =
      lower === '6' ||
      lower === '6. talk to executive' ||
      lower.includes('talk to executive') ||
      lower.includes('human') ||
      lower.includes('support');

    if (authCheck.requiresOtp && !conversation.is_authenticated) {
      if (isExecutiveRequest) {
        await ConversationModel.updateState(conversation.id, {
          escalated_to_human: true,
          current_menu_state: 'HUMAN_HANDOFF'
        });
        await NotificationService.notifyAdmin({
          customerId: customer.id,
          eventType: 'HUMAN_SUPPORT',
          title: 'Human Support Requested',
          message: `${customer.name} (${mobileNumber}) requested to talk to an executive.`
        });
        const reply = 'I have notified our executive team. Someone from ABC Consultants will reach out to you shortly!';
        await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
          intent: 'HUMAN_SUPPORT',
          startTime
        });
        return { conversation_id: conversation.id, reply, escalated: true };
      }

      if (conversation.current_menu_state === 'AWAITING_OTP' && /^\d{6}$/.test(trimmed)) {
        const valid = await AuthService.verifyOtp(mobileNumber, trimmed, customer.id);
        if (valid) {
          await ConversationModel.updateState(conversation.id, {
            is_authenticated: true,
            current_menu_state: 'MAIN_MENU'
          });
          const reply = `OTP verified ✅\n\n${buildMainMenu(customer.name)}`;
          await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
            intent: 'OTP_VERIFIED',
            startTime
          });
          return { conversation_id: conversation.id, reply, authenticated: true };
        }
        const reply = 'Invalid or expired OTP. Please reply with a valid 6-digit OTP or type "Hi" to request a new one.';
        await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
          intent: 'OTP_FAILED',
          startTime,
          isFailed: true
        });
        return { conversation_id: conversation.id, reply, authenticated: false };
      }

      const otp = await AuthService.generateAndStoreOtp(mobileNumber);
      await ConversationModel.updateState(conversation.id, { current_menu_state: 'AWAITING_OTP' });
      const reply = `Hello ${customer.name} 👋 Please verify your identity.\nYour verification OTP is: *${otp}*\nReply with the 6-digit OTP to continue.`;
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'OTP_CHALLENGE',
        startTime
      });
      return { conversation_id: conversation.id, reply, otp_sent: true };
    }

    if (!conversation.is_authenticated) {
      await ConversationModel.updateState(conversation.id, { is_authenticated: true });
    }

    if (['hi', 'hello', 'hey', 'menu', 'main menu', 'start', 'back', '0'].includes(lower)) {
      await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
      const reply = buildMainMenu(customer.name);
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'GREETING_MENU',
        startTime
      });
      return { conversation_id: conversation.id, reply };
    }

    if (isExecutiveRequest) {
      await ConversationModel.updateState(conversation.id, {
        escalated_to_human: true,
        current_menu_state: 'HUMAN_HANDOFF'
      });
      await NotificationService.notifyAdmin({
        customerId: customer.id,
        eventType: 'HUMAN_SUPPORT',
        title: 'Human Support Requested',
        message: `${customer.name} (${mobileNumber}) requested to talk to an executive.`
      });
      const reply = 'I have notified our executive team. Someone from ABC Consultants will reach out to you shortly!';
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'HUMAN_SUPPORT',
        startTime
      });
      return { conversation_id: conversation.id, reply, escalated: true };
    }

    if (conversation.current_menu_state === 'GST_MENU') {
      const gstMap = {
        '1': 'GST Certificate',
        '1. gst certificate': 'GST Certificate',
        'gst certificate': 'GST Certificate',
        '2': 'GSTR-1',
        '2. gstr-1': 'GSTR-1',
        'gstr-1': 'GSTR-1',
        '3': 'GSTR-3B',
        '3. gstr-3b': 'GSTR-3B',
        'gstr-3b': 'GSTR-3B',
        '4': 'GSTR-9',
        '4. gstr-9': 'GSTR-9',
        'gstr-9': 'GSTR-9',
        '5': 'ALL_GST',
        '5. all gst documents': 'ALL_GST',
        '5. all gst docs': 'ALL_GST',
        'all gst documents': 'ALL_GST',
        'all gst docs': 'ALL_GST'
      };
      const choice = gstMap[lower];
      if (choice) {
        await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
        if (choice === 'ALL_GST') {
          return this.sendCategoryDocuments(
            conversation,
            customer,
            'Tax Documents',
            startTime,
            'GST Documents'
          );
        }
        return this.sendMatchingDocument(conversation, customer, {
          category: 'Tax Documents',
          query: choice,
          label: choice,
          startTime
        });
      }
    }

    if (conversation.current_menu_state === 'AUDIT_MENU') {
      const auditMap = {
        '1': 'Audit Report',
        '1. audit report': 'Audit Report',
        'audit report': 'Audit Report',
        '2': 'Balance Sheet',
        '2. balance sheet': 'Balance Sheet',
        'balance sheet': 'Balance Sheet',
        '3': 'Profit & Loss',
        '3. profit & loss': 'Profit & Loss',
        'profit & loss': 'Profit & Loss',
        '4': 'Cash Flow',
        '4. cash flow': 'Cash Flow',
        'cash flow': 'Cash Flow',
        '5': 'ALL_AUDIT',
        '5. financial statements': 'ALL_AUDIT',
        'financial statements': 'ALL_AUDIT'
      };
      const choice = auditMap[lower];
      if (choice) {
        await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
        if (choice === 'ALL_AUDIT') {
          return this.sendCategoryDocuments(
            conversation,
            customer,
            'Audit Documents',
            startTime,
            'Audit & Financial Statements'
          );
        }
        return this.sendMatchingDocument(conversation, customer, {
          category: 'Audit Documents',
          query: choice,
          label: choice,
          startTime
        });
      }
    }

    // Explicit named menu triggers work from any state (MAIN_MENU, HUMAN_HANDOFF, or switching submenus);
    // bare numeric shortcuts ('1'..'5') work in any state outside GST_MENU / AUDIT_MENU.
    const inSubMenu =
      conversation.current_menu_state === 'GST_MENU' ||
      conversation.current_menu_state === 'AUDIT_MENU';
    const allowNumericMenu = !inSubMenu;

    if (
      (allowNumericMenu && lower === '1') ||
      ['1. gst documents', '1. gst', 'gst documents', 'gst docs', 'gst'].includes(lower)
    ) {
      await ConversationModel.updateState(conversation.id, { current_menu_state: 'GST_MENU' });
      const reply = buildGstMenu();
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'GST_MENU',
        startTime
      });
      return { conversation_id: conversation.id, reply };
    }

    if (
      (allowNumericMenu && lower === '2') ||
      ['2. audit documents', '2. audit', 'audit documents', 'audit docs', 'audit'].includes(lower)
    ) {
      await ConversationModel.updateState(conversation.id, { current_menu_state: 'AUDIT_MENU' });
      const reply = buildAuditMenu();
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'AUDIT_MENU',
        startTime
      });
      return { conversation_id: conversation.id, reply };
    }

    if (
      (allowNumericMenu && lower === '3') ||
      ['3. income tax', 'income tax', '3. itr', 'itr'].includes(lower)
    ) {
      await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
      return this.sendMatchingDocument(conversation, customer, {
        category: 'Financial',
        query: 'ITR',
        label: 'Income Tax Return (ITR)',
        startTime
      });
    }

    if (
      (allowNumericMenu && lower === '4') ||
      ['4. company documents', '4. company docs', 'company documents', 'company docs'].includes(lower)
    ) {
      await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
      return this.sendCategoryDocuments(
        conversation,
        customer,
        'Others',
        startTime,
        'Company Documents'
      );
    }

    if (
      (allowNumericMenu && lower === '5') ||
      ['5. compliance', '5. compliance documents', 'compliance', 'compliance documents'].includes(lower)
    ) {
      await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
      return this.sendCategoryDocuments(
        conversation,
        customer,
        'Compliance',
        startTime,
        'Compliance Documents'
      );
    }

    const aiResult = await AiSearchService.analyzeQuery(trimmed, customer.id);

    if (aiResult.intent === 'SERVICES_MENU') {
      if (inSubMenu) {
        await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
      }
      const services = await ServiceModel.findAll({ status: 'Active' });
      const list = services.map((s) => `✔ ${s.service_name}`).join('\n');
      const reply = `We provide:\n\n${list}\n\nReply with the service name to know more.`;
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'SERVICES_MENU',
        confidence: aiResult.confidence,
        startTime
      });
      return { conversation_id: conversation.id, reply };
    }

    if (aiResult.intent === 'SERVICE_INFO' && aiResult.service) {
      if (inSubMenu) {
        await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
      }
      const reply = formatServiceDetails(aiResult.service);
      await this.recordAndSendReply(conversation.id, mobileNumber, reply, {
        intent: 'SERVICE_INFO',
        confidence: aiResult.confidence,
        startTime
      });
      return { conversation_id: conversation.id, reply };
    }

    if (aiResult.intent === 'DOCUMENT_REQUEST') {
      if (inSubMenu) {
        await ConversationModel.updateState(conversation.id, { current_menu_state: 'MAIN_MENU' });
      }
      return this.sendMatchingDocument(conversation, customer, {
        category: aiResult.category,
        query: aiResult.subType || trimmed,
        label: aiResult.subType || 'requested document',
        prematchedDoc: aiResult.matchedDocument,
        confidence: aiResult.confidence,
        startTime
      });
    }

    await NotificationService.notifyAdmin({
      customerId: customer.id,
      eventType: 'LOW_AI_CONFIDENCE',
      title: 'Low AI Confidence Query',
      message: `${customer.name} sent "${trimmed}" and the bot could not match it confidently.`
    });

    const fallbackReply =
      'Sorry, I could not understand that request clearly. Reply "Hi" to see the main menu or "6" to talk to an executive.';
    await this.recordAndSendReply(conversation.id, mobileNumber, fallbackReply, {
      intent: 'UNKNOWN',
      confidence: aiResult.confidence,
      startTime,
      isFailed: true
    });

    return { conversation_id: conversation.id, reply: fallbackReply };
  },

  async sendMatchingDocument(
    conversation,
    customer,
    { category, query, label, prematchedDoc = null, confidence = 0.95, startTime }
  ) {
    let doc = prematchedDoc;
    if (!doc) {
      let docs = await DocumentModel.findForCustomerSearch(customer.id, { category, query });
      if (!docs.length && customer.drive_folder_id && GoogleDriveService.isConfigured()) {
        await GoogleDriveService.syncCustomerFolder(customer).catch(() => {});
        docs = await DocumentModel.findForCustomerSearch(customer.id, { category, query });
      }
      doc = docs[0] || null;
    }

    if (!doc) {
      await NotificationService.notifyAdmin({
        customerId: customer.id,
        eventType: 'UNAVAILABLE_DOCUMENT',
        title: 'Requested Document Unavailable',
        message: `${customer.name} (${customer.mobile_number}) requested "${label}" which is not uploaded.`
      });

      const reply = `Sorry, your ${label} is not available yet. Our team has been notified and will upload it shortly.`;
      await this.recordAndSendReply(conversation.id, customer.mobile_number, reply, {
        intent: 'DOCUMENT_NOT_FOUND',
        confidence,
        startTime,
        isFailed: true
      });
      return { conversation_id: conversation.id, reply, document_found: false };
    }

    const downloadUrl = buildSignedDownloadUrl(doc.id, customer.id);
    await CustomerModel.touchLastDownload(customer.id);

    let mediaBuffer = null;
    if (env.whatsapp.mode === 'live') {
      try {
        if (doc.source_type === 'google_drive' && doc.drive_file_id) {
          mediaBuffer = await GoogleDriveService.downloadFileBuffer(doc.drive_file_id);
        } else if (doc.file_path && fs.existsSync(doc.file_path)) {
          mediaBuffer = fs.readFileSync(doc.file_path);
        }
      } catch {
        mediaBuffer = null;
      }
    }

    const delivery = await WhatsAppService.sendDocument(customer.mobile_number, {
      documentUrl: downloadUrl,
      filename: doc.file_name,
      caption: `Here is your ${doc.document_name} (v${doc.version}).`,
      mediaBuffer
    });

    const reply = `Here is your ${doc.document_name}.\n📄 ${doc.file_name}`;
    await ConversationModel.addMessage({
      conversation_id: conversation.id,
      sender: 'bot',
      message_text: reply,
      intent: 'DOCUMENT_SENT',
      document_id: doc.id,
      ai_confidence: confidence,
      response_time_ms: Date.now() - startTime,
      whatsapp_message_id: delivery?.messageId || null,
      delivery_status: delivery?.deliveryStatus || 'sent'
    });

    return {
      conversation_id: conversation.id,
      reply,
      document_found: true,
      document: {
        id: doc.id,
        document_name: doc.document_name,
        file_name: doc.file_name,
        version: doc.version,
        download_url: downloadUrl
      },
      whatsapp_payload: delivery
    };
  },

  async sendCategoryDocuments(
    conversation,
    customer,
    category,
    startTime,
    displayCategory = null
  ) {
    const categoryLabel = getCustomerCategoryLabel(category, displayCategory);
    let docs = await DocumentModel.findForCustomerSearch(customer.id, { category });
    if (!docs.length && customer.drive_folder_id && GoogleDriveService.isConfigured()) {
      await GoogleDriveService.syncCustomerFolder(customer).catch(() => {});
      docs = await DocumentModel.findForCustomerSearch(customer.id, { category });
    }
    if (!docs.length) {
      await NotificationService.notifyAdmin({
        customerId: customer.id,
        eventType: 'UNAVAILABLE_DOCUMENT',
        title: 'Category Documents Unavailable',
        message: `${customer.name} requested ${categoryLabel}, but no documents were found.`
      });
      const reply = `No documents found under ${categoryLabel} yet. Our team has been notified.`;
      await this.recordAndSendReply(conversation.id, customer.mobile_number, reply, {
        intent: 'DOCUMENT_NOT_FOUND',
        startTime,
        isFailed: true
      });
      return { conversation_id: conversation.id, reply, documents: [] };
    }

    const lines = docs.map(
      (d, idx) => `${idx + 1}. ${d.document_name} (v${d.version})`
    );
    const reply = `Here are your ${categoryLabel}:\n\n${lines.join('\n')}`;
    await CustomerModel.touchLastDownload(customer.id);
    await this.recordAndSendReply(conversation.id, customer.mobile_number, reply, {
      intent: 'CATEGORY_DOCUMENTS_SENT',
      documentId: docs[0].id,
      startTime
    });

    return {
      conversation_id: conversation.id,
      reply,
      documents: docs.map((d) => ({
        id: d.id,
        document_name: d.document_name,
        download_url: buildSignedDownloadUrl(d.id, customer.id)
      }))
    };
  },

  async recordAndSendReply(
    conversationId,
    mobileNumber,
    replyText,
    { intent, confidence = null, documentId = null, startTime, isFailed = false }
  ) {
    let delivery = null;
    let deliveryStatus = 'sent';
    try {
      delivery = await WhatsAppService.sendText(mobileNumber, replyText);
      deliveryStatus = delivery?.deliveryStatus || 'sent';
    } catch (_err) {
      deliveryStatus = 'failed';
    }

    await ConversationModel.addMessage({
      conversation_id: conversationId,
      sender: 'bot',
      message_text: replyText,
      intent,
      document_id: documentId,
      ai_confidence: confidence,
      response_time_ms: Date.now() - startTime,
      is_failed_request: isFailed,
      whatsapp_message_id: delivery?.messageId || null,
      delivery_status: deliveryStatus
    });
  }
};

module.exports = ChatbotService;
