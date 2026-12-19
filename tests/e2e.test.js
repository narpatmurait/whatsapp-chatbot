const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const env = require('../config/env');
const db = require('../config/db');
const UserModel = require('../models/userModel');
const AuthService = require('../services/authService');
const GoogleDriveService = require('../services/googleDriveService');
const { hashPassword, signToken } = require('../services/adminAuthService');
const app = require('../server');

let server;
let baseUrl;
let adminToken;
let execToken;
let adminUserId;
let execUserId;
let customerId;
let inactiveCustomerId;
let docV1Id;
let docV2Id;
let serviceId;
let templateId;
let signedDownloadUrl;

function createMinimalPdfBuffer(textContent) {
  const escaped = String(textContent).replace(/[()\\]/g, '\\$&');
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${obj}\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, 'utf8');
}

async function apiFetch(path, { method = 'GET', token, body, isFormData = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !isFormData) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body)
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, headers: res.headers, data };
}

before(async () => {
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  // Delete uploaded E2E test PDFs via API so disk files in uploads/ are also unlinked
  for (const docId of [docV2Id, docV1Id]) {
    if (docId && adminToken) {
      await apiFetch(`/api/documents/${docId}`, {
        method: 'DELETE',
        token: adminToken
      }).catch(() => {});
    }
  }
  // Clean up test conversations & messages created during this E2E run before deleting customers
  if (customerId) {
    await db.query('DELETE FROM conversations WHERE customer_id = ?', [customerId]).catch(() => {});
  }
  if (inactiveCustomerId) {
    await db.query('DELETE FROM conversations WHERE customer_id = ?', [inactiveCustomerId]).catch(() => {});
  }
  await db.query("DELETE FROM conversations WHERE whatsapp_number LIKE '%91999000%'").catch(() => {});

  // Clean up only the test records created during this E2E run
  if (customerId) {
    await db.query('DELETE FROM customers WHERE id = ?', [customerId]).catch(() => {});
  }
  if (inactiveCustomerId) {
    await db.query('DELETE FROM customers WHERE id = ?', [inactiveCustomerId]).catch(() => {});
  }
  if (serviceId) {
    await db.query('DELETE FROM services WHERE id = ?', [serviceId]).catch(() => {});
  }
  if (templateId) {
    await db.query('DELETE FROM whatsapp_templates WHERE id = ?', [templateId]).catch(() => {});
  }
  if (adminUserId) {
    await db.query('DELETE FROM users WHERE id = ?', [adminUserId]).catch(() => {});
  }
  if (execUserId) {
    await db.query('DELETE FROM users WHERE id = ?', [execUserId]).catch(() => {});
  }
  await db
    .query("DELETE FROM auth_logs WHERE actor_identifier LIKE '%e2etest%' OR actor_identifier LIKE '%91999000%' OR actor_identifier LIKE '%9199911%' OR actor_identifier LIKE '%9198700%'")
    .catch(() => {});
  await db
    .query("DELETE FROM notifications WHERE message LIKE '%91999000%' OR message LIKE '%9199911%' OR message LIKE '%9198700%' OR title LIKE '%E2E%' OR message LIKE '%E2E%'")
    .catch(() => {});

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await db.end();
});

describe('End-to-End Backend & Checklist Verification', () => {
  it('13.1 & 2.x: Single-Admin Registration Lock, Staff Creation, Uniform Reset, Profile, RBAC & 401 Protection', async () => {
    // Unauthenticated access to admin route must return 401
    const unauth = await apiFetch('/api/customers');
    assert.equal(unauth.status, 401);

    // Public auth status check must report registrationOpen=false if Admin already exists
    const authStatus = await apiFetch('/api/auth/status');
    assert.equal(authStatus.status, 200);
    assert.equal(authStatus.data.data.singleAdminMode, true);

    const adminEmail = `admin_e2etest_${Date.now()}@abcconsultants.in`;
    if (authStatus.data.data.registrationOpen) {
      const regAdmin = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: {
          full_name: 'E2E Admin',
          firm_name: 'ABC Consultants',
          email: adminEmail,
          password: 'Password123'
        }
      });
      assert.equal(regAdmin.status, 201);
      adminToken = regAdmin.data.data.token;
      adminUserId = regAdmin.data.data.user.id;
    } else {
      // Admin already exists: public /register must be blocked with 403
      const blockedReg = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: {
          full_name: 'Attacker Admin',
          email: adminEmail,
          password: 'Password123'
        }
      });
      assert.equal(blockedReg.status, 403);

      // Provision isolated E2E test Admin record via model for test harness
      const testAdmin = await UserModel.create({
        full_name: 'E2E Admin',
        firm_name: 'ABC Consultants',
        email: adminEmail,
        password_hash: hashPassword('Password123'),
        role: 'Admin'
      });
      adminUserId = testAdmin.id;
      adminToken = signToken({ id: testAdmin.id, email: testAdmin.email, role: 'Admin' });
    }

    // Create Executive staff account via Admin-only endpoint (role=Admin must be rejected)
    const execEmail = `exec_e2etest_${Date.now()}@abcconsultants.in`;
    const promoteAttempt = await apiFetch('/api/auth/users', {
      method: 'POST',
      token: adminToken,
      body: {
        full_name: 'Invalid Second Admin',
        email: execEmail,
        password: 'Password123',
        role: 'Admin'
      }
    });
    assert.equal(promoteAttempt.status, 400);

    const createExec = await apiFetch('/api/auth/users', {
      method: 'POST',
      token: adminToken,
      body: {
        full_name: 'E2E Executive',
        firm_name: 'ABC Consultants',
        email: execEmail,
        password: 'Password123',
        role: 'Executive'
      }
    });
    assert.equal(createExec.status, 201);
    execUserId = createExec.data.data.id;
    assert.equal(createExec.data.data.role, 'Executive');

    const execLogin = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email: execEmail, password: 'Password123' }
    });
    assert.equal(execLogin.status, 200);
    execToken = execLogin.data.data.token;

    // Single-Admin invariant: cannot promote Executive to Admin or downgrade Admin
    const patchPromote = await apiFetch(`/api/auth/users/${execUserId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { role: 'Admin' }
    });
    assert.equal(patchPromote.status, 400);

    const patchDemote = await apiFetch(`/api/auth/users/${adminUserId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { role: 'Executive' }
    });
    assert.equal(patchDemote.status, 400);

    // Executive cannot list users or auth logs (403 RBAC)
    const execListUsers = await apiFetch('/api/auth/users', { token: execToken });
    assert.equal(execListUsers.status, 403);
    const execLogs = await apiFetch('/api/auth/logs', { token: execToken });
    assert.equal(execLogs.status, 403);

    // Forgot & Reset Password flow: response must NOT leak resetCode or email existence
    const forgot = await apiFetch('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: adminEmail }
    });
    assert.equal(forgot.status, 200);
    assert.equal(forgot.data.data.resetCode, undefined);

    const [[resetRow]] = await db.query(
      'SELECT reset_token FROM password_resets WHERE email = ? AND is_used = FALSE ORDER BY id DESC LIMIT 1',
      [adminEmail.toLowerCase()]
    );
    assert.ok(resetRow?.reset_token);

    const reset = await apiFetch('/api/auth/reset-password', {
      method: 'POST',
      body: { email: adminEmail, reset_code: resetRow.reset_token, new_password: 'NewPassword123' }
    });
    assert.equal(reset.status, 200);

    const loginNew = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email: adminEmail, password: 'NewPassword123' }
    });
    assert.equal(loginNew.status, 200);
    adminToken = loginNew.data.data.token;

    // Update Admin profile & verify persisted settings endpoint
    const updProfile = await apiFetch('/api/auth/profile', {
      method: 'PUT',
      token: adminToken,
      body: { full_name: 'E2E Admin Updated', firm_name: 'ABC Tax Desk' }
    });
    assert.equal(updProfile.status, 200);
    assert.equal(updProfile.data.data.user.fullName, 'E2E Admin Updated');

    const getSettings = await apiFetch('/api/auth/settings', { token: adminToken });
    assert.equal(getSettings.status, 200);
    assert.equal(typeof getSettings.data.data.wa_require_otp, 'boolean');
  });

  it('13.2 & 13.6: Customer CRUD, +91 Normalization, Duplicate Mobile, PAN-GSTIN Match, Per-Customer Services & Activity', async () => {
    const mobile10 = `999000${String(Date.now()).slice(-4)}`;
    const mobile = `91${mobile10}`;
    const expectedNormalized = `+91${mobile10}`;

    // Mismatched PAN vs GSTIN must be rejected (400)
    const badPanGst = await apiFetch('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Mismatch Test',
        company_name: 'Mismatch Co',
        mobile_number: mobile,
        gst_number: '27AABCM1234F1Z5',
        pan_number: 'ZZZZZ9999Z',
        status: 'Active'
      }
    });
    assert.equal(badPanGst.status, 400);

    const created = await apiFetch('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Karan Malhotra',
        company_name: 'Malhotra Steels Pvt Ltd',
        mobile_number: mobile,
        email: 'karan@malhotrasteels.in',
        gst_number: '27AABCM1234F1Z5',
        pan_number: 'AABCM1234F',
        status: 'Active'
      }
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.data.mobile_number, expectedNormalized);
    customerId = created.data.data.id;

    // Duplicate mobile in 10-digit or +91 format must be rejected (409)
    const dupCreate = await apiFetch('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Duplicate Mobile Test',
        company_name: 'Dup Co',
        mobile_number: mobile10,
        status: 'Active'
      }
    });
    assert.equal(dupCreate.status, 409);

    // Inactive customer for unauthorized access test
    const inactiveMobile = `91999000${String(Date.now() + 1).slice(-4)}`;
    const createdInactive = await apiFetch('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Inactive Client',
        company_name: 'Dormant Co',
        mobile_number: inactiveMobile,
        status: 'Inactive'
      }
    });
    assert.equal(createdInactive.status, 201);
    inactiveCustomerId = createdInactive.data.data.id;

    // Duplicate mobile check on PUT /api/customers/:id must also return 409
    const dupUpdate = await apiFetch(`/api/customers/${inactiveCustomerId}`, {
      method: 'PUT',
      token: adminToken,
      body: { mobile_number: mobile10 }
    });
    assert.equal(dupUpdate.status, 409);

    // Edit customer name + toggle status Active -> Inactive -> Active
    const toggledOff = await apiFetch(`/api/customers/${customerId}`, {
      method: 'PUT',
      token: adminToken,
      body: { status: 'Inactive' }
    });
    assert.equal(toggledOff.status, 200);
    assert.equal(toggledOff.data.data.status, 'Inactive');

    const editedBack = await apiFetch(`/api/customers/${customerId}`, {
      method: 'PUT',
      token: adminToken,
      body: { name: 'Karan Malhotra Updated', status: 'Active' }
    });
    assert.equal(editedBack.status, 200);
    assert.equal(editedBack.data.data.name, 'Karan Malhotra Updated');
    assert.equal(editedBack.data.data.status, 'Active');

    const dash = await apiFetch(`/api/customers/${customerId}/dashboard`, { token: adminToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.data.total_documents, 0);
    assert.equal(dash.data.data.services_active, 0);

    // Executive cannot delete customer (403)
    const execDel = await apiFetch(`/api/customers/${customerId}`, {
      method: 'DELETE',
      token: execToken
    });
    assert.equal(execDel.status, 403);

    // Admin can create international (+971 UAE) customer and delete a disposable customer record
    const uaeMobile = `+97150${String(Date.now() + 9).slice(-7)}`;
    const tempCust = await apiFetch('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Dubai Client', company_name: 'Dubai Holdings LLC', mobile_number: uaeMobile }
    });
    assert.equal(tempCust.status, 201);
    assert.equal(tempCust.data.data.mobile_number, uaeMobile);
    const adminDel = await apiFetch(`/api/customers/${tempCust.data.data.id}`, {
      method: 'DELETE',
      token: adminToken
    });
    assert.equal(adminDel.status, 200);
  });

  it('13.3-13.5 & 7.x & 8.9: PDF Magic Bytes, Text Extraction, Versioning, Re-index & Signed Download', async () => {
    // Reject spoofed non-PDF binary even with .pdf extension
    const fakeFd = new FormData();
    fakeFd.append('file', new Blob([Buffer.from('NOT_A_PDF_SCRIPT')], { type: 'application/pdf' }), 'spoof.pdf');
    fakeFd.append('customer_id', String(customerId));
    const fakeUpload = await apiFetch('/api/documents', {
      method: 'POST',
      token: adminToken,
      body: fakeFd,
      isFormData: true
    });
    assert.equal(fakeUpload.status, 400);

    const pdf1 = createMinimalPdfBuffer('GST Certificate Registration 27AABCM1234F1Z5 v1');
    const fd1 = new FormData();
    fd1.append('file', new Blob([pdf1], { type: 'application/pdf' }), 'gst_cert_v1.pdf');
    fd1.append('customer_id', String(customerId));
    fd1.append('document_name', 'GST Certificate');
    fd1.append('category', 'Tax Documents');
    fd1.append('sub_type', 'GST Certificate');
    fd1.append('version', '1.0');
    fd1.append('expiry_date', new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));

    const up1 = await apiFetch('/api/documents', {
      method: 'POST',
      token: adminToken,
      body: fd1,
      isFormData: true
    });
    assert.equal(up1.status, 201);
    docV1Id = up1.data.data.id;
    assert.equal(up1.data.data.ai_index_status, 'Indexed');
    assert.ok(up1.data.data.extracted_text.includes('27AABCM1234F1Z5'));

    // Upload v2.0 so latest version test verifies v2.0 selection
    const pdf2 = createMinimalPdfBuffer('GST Certificate Latest Version 2.0 Verified');
    const fd2 = new FormData();
    fd2.append('file', new Blob([pdf2], { type: 'application/pdf' }), 'gst_cert_v2.pdf');
    fd2.append('customer_id', String(customerId));
    fd2.append('document_name', 'GST Certificate');
    fd2.append('category', 'Tax Documents');
    fd2.append('sub_type', 'GST Certificate');
    fd2.append('version', '2.0');

    const up2 = await apiFetch('/api/documents', {
      method: 'POST',
      token: adminToken,
      body: fd2,
      isFormData: true
    });
    assert.equal(up2.status, 201);
    docV2Id = up2.data.data.id;

    // Re-index endpoint
    const reindex = await apiFetch(`/api/documents/${docV2Id}/reindex`, {
      method: 'POST',
      token: adminToken
    });
    assert.equal(reindex.status, 200);
    assert.equal(reindex.data.data.ai_index_status, 'Indexed');

    // Public download without token or JWT must return 401
    const unauthDl = await apiFetch(`/api/documents/${docV2Id}/download`);
    assert.equal(unauthDl.status, 401);

    // Edit document metadata (must preserve extracted_text & Indexed status)
    const editDoc = await apiFetch(`/api/documents/${docV1Id}`, {
      method: 'PUT',
      token: adminToken,
      body: {
        document_name: 'GST Certificate Updated',
        remarks: 'Verified E2E metadata edit',
        version: '1.1',
        status: 'Available'
      }
    });
    assert.equal(editDoc.status, 200);
    assert.equal(editDoc.data.data.document_name, 'GST Certificate Updated');
    assert.equal(editDoc.data.data.ai_index_status, 'Indexed');
    assert.ok(editDoc.data.data.extracted_text.includes('27AABCM1234F1Z5'));

    // Invalid Google Drive link must return 400
    const badDriveLink = await apiFetch('/api/documents', {
      method: 'POST',
      token: adminToken,
      body: { customer_id: customerId, drive_url: 'https://example.com/not-a-drive-link' }
    });
    assert.equal(badDriveLink.status, 400);

    // Upload disposable PDF and verify RBAC + Delete
    const tempPdf = createMinimalPdfBuffer('Disposable Delete Test PDF');
    const fdTemp = new FormData();
    fdTemp.append('file', new Blob([tempPdf], { type: 'application/pdf' }), 'temp_delete.pdf');
    fdTemp.append('customer_id', String(customerId));
    fdTemp.append('document_name', 'Disposable Temp PDF');
    const upTemp = await apiFetch('/api/documents', {
      method: 'POST',
      token: adminToken,
      body: fdTemp,
      isFormData: true
    });
    assert.equal(upTemp.status, 201);
    const tempDocId = upTemp.data.data.id;

    const execDocDel = await apiFetch(`/api/documents/${tempDocId}`, {
      method: 'DELETE',
      token: execToken
    });
    assert.equal(execDocDel.status, 403);

    const adminDocDel = await apiFetch(`/api/documents/${tempDocId}`, {
      method: 'DELETE',
      token: adminToken
    });
    assert.equal(adminDocDel.status, 200);

    // Authenticated download succeeds
    const authDl = await apiFetch(`/api/documents/${docV2Id}/download`, { token: adminToken });
    assert.equal(authDl.status, 200);
  });

  it('13.7-13.15: WhatsApp Chatbot Menu, AI Search, Latest Version, Auth Block, Services & Handover', async () => {
    const custRes = await apiFetch(`/api/customers/${customerId}`, { token: adminToken });
    const mobile = custRes.data.data.mobile_number;

    const inactiveRes = await apiFetch(`/api/customers/${inactiveCustomerId}`, { token: adminToken });
    const inactiveMobile = inactiveRes.data.data.mobile_number;

    // Create an active service for FAQ query & verify per-customer service assignment (BUG-25)
    const srv = await apiFetch('/api/services', {
      method: 'POST',
      token: adminToken,
      body: {
        service_name: 'E2E GST Filing',
        description: 'Monthly GSTR-3B filing service',
        charges: 'INR 1,500',
        processing_time: '2 days',
        status: 'Active'
      }
    });
    assert.equal(srv.status, 201);
    serviceId = srv.data.data.id;

    const assignSrv = await apiFetch(`/api/customers/${customerId}`, {
      method: 'PUT',
      token: adminToken,
      body: { service_ids: [serviceId] }
    });
    assert.equal(assignSrv.status, 200);

    const custDashAfter = await apiFetch(`/api/customers/${customerId}/dashboard`, { token: adminToken });
    assert.equal(custDashAfter.data.data.services_active, 1);

    const otherDash = await apiFetch(`/api/customers/${inactiveCustomerId}/dashboard`, { token: adminToken });
    assert.equal(otherDash.data.data.services_active, 0);

    // Create, Duplicate 409, Edit, Meta Approval Sync & RBAC Delete for WA Templates
    const tplName = `e2e_tpl_${Date.now()}`;
    const tpl = await apiFetch('/api/templates', {
      method: 'POST',
      token: adminToken,
      body: {
        template_name: tplName,
        category: 'UTILITY',
        language: 'en_US',
        body: 'Hello {{1}}'
      }
    });
    assert.equal(tpl.status, 201);
    templateId = tpl.data.data.id;

    const dupTpl = await apiFetch('/api/templates', {
      method: 'POST',
      token: adminToken,
      body: { template_name: tplName, body: 'Duplicate body' }
    });
    assert.equal(dupTpl.status, 409);

    const updTpl = await apiFetch(`/api/templates/${templateId}`, {
      method: 'PUT',
      token: adminToken,
      body: {
        template_name: tplName,
        category: 'MARKETING',
        language: 'en_IN',
        body: 'Hello {{1}}, updated notice for {{2}}',
        status: 'Pending'
      }
    });
    assert.equal(updTpl.status, 200);
    assert.equal(updTpl.data.data.status, 'Pending');
    assert.equal(updTpl.data.data.category, 'MARKETING');

    const syncMetaDemo = await apiFetch('/api/templates/sync-meta', {
      method: 'POST',
      token: adminToken
    });
    assert.equal(syncMetaDemo.status, 200);
    assert.equal(syncMetaDemo.data.data.configured, false);

    // Executive cannot create or delete templates (403 RBAC)
    const execTplDel = await apiFetch(`/api/templates/${templateId}`, {
      method: 'DELETE',
      token: execToken
    });
    assert.equal(execTplDel.status, 403);

    // Disposable template create + delete check
    const tempTpl = await apiFetch('/api/templates', {
      method: 'POST',
      token: adminToken,
      body: { template_name: `e2e_del_${Date.now()}`, body: 'Temporary template' }
    });
    assert.equal(tempTpl.status, 201);
    const adminTplDel = await apiFetch(`/api/templates/${tempTpl.data.data.id}`, {
      method: 'DELETE',
      token: adminToken
    });
    assert.equal(adminTplDel.status, 200);

    // 1. Greeting menu
    const hi = await apiFetch('/api/chatbot/simulate', {
      method: 'POST',
      token: adminToken,
      body: { mobile_number: mobile, message: 'Hi' }
    });
    assert.equal(hi.status, 200, JSON.stringify(hi.data));
    assert.ok(hi.data.data.reply.includes('1. GST Documents'));

    // 2. GST submenu shortcut
    const gstMenu = await apiFetch('/api/chatbot/simulate', {
      method: 'POST',
      token: adminToken,
      body: { mobile_number: mobile, message: '1. GST Documents' }
    });
    assert.equal(gstMenu.status, 200);
    assert.ok(gstMenu.data.data.reply.includes('Which GST document'));

    // 3. Select option 1 -> latest version (v2.0) with signed URL
    const gstDoc = await apiFetch('/api/chatbot/simulate', {
      method: 'POST',
      token: adminToken,
      body: { mobile_number: mobile, message: '1' }
    });
    assert.equal(gstDoc.status, 200);
    assert.equal(gstDoc.data.data.document_found, true);
    assert.equal(gstDoc.data.data.document.version, '2.0');
    signedDownloadUrl = gstDoc.data.data.document.download_url;
    assert.ok(signedDownloadUrl.includes('?token='));

    // Verify signed URL works without Bearer header
    const signedUrlPath = new URL(signedDownloadUrl).pathname + new URL(signedDownloadUrl).search;
    const signedDl = await apiFetch(signedUrlPath);
    assert.equal(signedDl.status, 200);

    // 4. Service FAQ response
    const srvAsk = await apiFetch('/api/chatbot/simulate', {
      method: 'POST',
      token: adminToken,
      body: { mobile_number: mobile, message: 'Tell me about E2E GST Filing' }
    });
    assert.equal(srvAsk.status, 200);
    assert.ok(srvAsk.data.data.reply.includes('Monthly GSTR-3B filing service'));

    // 5. Human handover
    const handover = await apiFetch('/api/chatbot/simulate', {
      method: 'POST',
      token: adminToken,
      body: { mobile_number: mobile, message: '6' }
    });
    assert.equal(handover.status, 200);
    assert.equal(handover.data.data.escalated, true);

    // 6. Unauthorized / Inactive customer blocked
    const blocked = await apiFetch('/api/chatbot/simulate', {
      method: 'POST',
      token: adminToken,
      body: { mobile_number: inactiveMobile, message: 'Hi' }
    });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.data.data.authenticated, false);
  });

  it('13.16 & 4.8 & 8.10 & 11.x: Expiry Check, Filing Completed, Service Status Change, Activity & Auth Logs', async () => {
    const expCheck = await apiFetch('/api/notifications/expiry-check', {
      method: 'POST',
      token: adminToken,
      body: { days_ahead: 7 }
    });
    assert.equal(expCheck.status, 200);
    assert.ok(expCheck.data.data.scannedCount >= 1);
    assert.ok(expCheck.data.data.sentCount >= 1);

    const filing = await apiFetch('/api/notifications/filing-completed', {
      method: 'POST',
      token: adminToken,
      body: { customer_id: customerId, filing_name: 'E2E GSTR-3B' }
    });
    assert.equal(filing.status, 201);

    const srvChange = await apiFetch(`/api/services/${serviceId}`, {
      method: 'PUT',
      token: adminToken,
      body: { status: 'Inactive' }
    });
    assert.equal(srvChange.status, 200);

    // Send Alert (Admin) + Compliance Reminder (Customer) + Mark read single & all + Team tab
    const sendAlert = await apiFetch('/api/notifications', {
      method: 'POST',
      token: adminToken,
      body: {
        recipient_type: 'admin',
        event_type: 'GENERAL_ALERT',
        title: 'E2E Advisory Alert',
        message: 'E2E compliance notice verification'
      }
    });
    assert.equal(sendAlert.status, 201);
    const alertId = sendAlert.data.data.id;

    const sendReminder = await apiFetch('/api/notifications/compliance-reminder', {
      method: 'POST',
      token: adminToken,
      body: {
        customer_id: customerId,
        title: 'E2E GST Filing Reminder',
        message: 'Submit GSTR-1 invoices for E2E verification.'
      }
    });
    assert.equal(sendReminder.status, 201);

    const markOne = await apiFetch(`/api/notifications/${alertId}/read`, {
      method: 'PATCH',
      token: adminToken
    });
    assert.equal(markOne.status, 200);

    // Snapshot pre-existing unread IDs so read-all check never mutates live DB unread badges
    const [unreadBefore] = await db.query('SELECT id FROM notifications WHERE is_read = FALSE');
    const markAll = await apiFetch('/api/notifications/read-all', {
      method: 'PATCH',
      token: adminToken
    });
    assert.equal(markAll.status, 200);
    if (unreadBefore.length > 0) {
      const restoreIds = unreadBefore.map((r) => r.id);
      const ph = restoreIds.map(() => '?').join(', ');
      await db.query(`UPDATE notifications SET is_read = FALSE WHERE id IN (${ph})`, restoreIds);
    }

    const activity = await apiFetch(`/api/customers/${customerId}/activity`, { token: adminToken });
    assert.equal(activity.status, 200);
    assert.ok(activity.data.data.length >= 3);

    // Auth Logs & Team tab APIs
    const logs = await apiFetch('/api/auth/logs', { token: adminToken });
    assert.equal(logs.status, 200);
    assert.ok(logs.data.data.length >= 1);

    const teamList = await apiFetch('/api/auth/users', { token: adminToken });
    assert.equal(teamList.status, 200);
    assert.ok(teamList.data.data.some((u) => u.id === execUserId));

    const toggleExec = await apiFetch(`/api/auth/users/${execUserId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'Inactive' }
    });
    assert.equal(toggleExec.status, 200);
    assert.equal(toggleExec.data.data.status, 'Inactive');
    await apiFetch(`/api/auth/users/${execUserId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'Active' }
    });

    // OTP attempt lockout check (5 wrong tries invalidate the OTP)
    const testMobile = `91999000${String(Date.now()).slice(-4)}`;
    await AuthService.generateAndStoreOtp(testMobile);
    for (let i = 0; i < 5; i += 1) {
      const ok = await AuthService.verifyOtp(testMobile, '000000');
      assert.equal(ok, false);
    }
    const [otpRows] = await db.query(
      'SELECT is_used, failed_attempts FROM otp_verifications WHERE mobile_number = ? ORDER BY id DESC LIMIT 1',
      [testMobile]
    );
    assert.equal(Boolean(otpRows[0]?.is_used), true);
    assert.equal(Number(otpRows[0]?.failed_attempts), 5);
    await db.query('DELETE FROM otp_verifications WHERE mobile_number = ?', [testMobile]).catch(() => {});
  });

  it('Google Drive Folder Sync, Meta Webhook HMAC + Statuses & Live DB OTP Toggle', async () => {
    // 1. Verify Drive URL extraction & category inference
    const folderParsed = GoogleDriveService.extractDriveId(
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr'
    );
    assert.deepEqual(folderParsed, { type: 'folder', id: '1AbCdEfGhIjKlMnOpQr' });
    const fileParsed = GoogleDriveService.extractDriveId(
      'https://drive.google.com/file/d/9XyZ1234567890AbCdE/view?usp=sharing'
    );
    assert.deepEqual(fileParsed, { type: 'file', id: '9XyZ1234567890AbCdE' });
    assert.deepEqual(GoogleDriveService.inferCategoryAndSubType('GSTR-3B_Dec_2026.pdf'), {
      category: 'Tax Documents',
      subType: 'GSTR-3B'
    });

    // 2. Verify Google Drive sync populates Neon documents + extracted_text + skips unchanged
    const drivePdfBuf = createMinimalPdfBuffer('GSTR-3B Return Summary 27AABCM1234F1Z5');
    const [custRows] = await db.query('SELECT * FROM customers WHERE id = ?', [customerId]);
    const cust = custRows[0];

    const fakeDriveId = `e2e_drive_file_${Date.now()}`;
    const fakeModified = '2026-12-18T10:00:00.000Z';
    const syncRes1 = await GoogleDriveService.syncCustomerFolder(
      cust,
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr',
      {
        listFilesFn: async () => [
          {
            id: fakeDriveId,
            name: 'GSTR-3B_Dec_2026.pdf',
            size: String(drivePdfBuf.length),
            modifiedTime: fakeModified,
            webViewLink: `https://drive.google.com/file/d/${fakeDriveId}/view`
          }
        ],
        downloadFn: async () => drivePdfBuf
      }
    );
    assert.equal(syncRes1.createdCount, 1);

    const syncRes2 = await GoogleDriveService.syncCustomerFolder(
      cust,
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr',
      {
        listFilesFn: async () => [
          {
            id: fakeDriveId,
            name: 'GSTR-3B_Dec_2026.pdf',
            size: String(drivePdfBuf.length),
            modifiedTime: fakeModified
          }
        ],
        downloadFn: async () => drivePdfBuf
      }
    );
    assert.equal(syncRes2.skippedCount, 1);

    // 3. Verify Meta Webhook X-Hub-Signature-256 HMAC verification & status updates
    const prevSecret = env.whatsapp.appSecret;
    env.whatsapp.appSecret = 'e2e_test_meta_app_secret_12345';
    try {
      const webhookPayload = JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [{ from: cust.mobile_number, text: { body: 'Send my GSTR-3B' } }]
                }
              }
            ]
          }
        ]
      });

      const badRes = await fetch(`${baseUrl}/api/chatbot/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hub-signature-256': 'sha256=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef'
        },
        body: webhookPayload
      });
      assert.equal(badRes.status, 401);

      const goodSig =
        'sha256=' + crypto.createHmac('sha256', env.whatsapp.appSecret).update(webhookPayload).digest('hex');
      const goodRes = await fetch(`${baseUrl}/api/chatbot/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-hub-signature-256': goodSig
        },
        body: webhookPayload
      });
      assert.equal(goodRes.status, 200);
      const goodJson = await goodRes.json();
      assert.equal(goodJson.data.document_found, true);

      const simMsgId = goodJson.data.whatsapp_payload?.messageId;
      assert.ok(simMsgId);

      const statusPayload = JSON.stringify({
        entry: [{ changes: [{ value: { statuses: [{ id: simMsgId, status: 'read' }] } }] }]
      });
      const statusSig =
        'sha256=' + crypto.createHmac('sha256', env.whatsapp.appSecret).update(statusPayload).digest('hex');
      const statusRes = await fetch(`${baseUrl}/api/chatbot/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': statusSig },
        body: statusPayload
      });
      assert.equal(statusRes.status, 200);

      const [msgRows] = await db.query(
        'SELECT delivery_status FROM messages WHERE whatsapp_message_id = ? LIMIT 1',
        [simMsgId]
      );
      assert.equal(msgRows[0]?.delivery_status, 'read');
    } finally {
      env.whatsapp.appSecret = prevSecret;
    }

    // 4. Verify persisted system_settings.wa_require_otp enforces OTP live in chatbot flow
    const otpMobile = `91999000${String(Date.now() + 7).slice(-4)}`;
    const otpCustRes = await apiFetch('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: { name: 'OTP Test Client', company_name: 'OTP Co', mobile_number: otpMobile, status: 'Active' }
    });
    assert.equal(otpCustRes.status, 201);
    const otpCustId = otpCustRes.data.data.id;

    try {
      await apiFetch('/api/auth/settings', {
        method: 'PUT',
        token: adminToken,
        body: { wa_require_otp: true }
      });

      const challenge = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: otpMobile, message: 'Hi' }
      });
      assert.equal(challenge.status, 200);
      assert.equal(challenge.data.data.otp_sent, true);
      const otpMatch = challenge.data.data.reply.match(/\*(\d{6})\*/);
      assert.ok(otpMatch?.[1]);

      const verified = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: otpMobile, message: otpMatch[1] }
      });
      assert.equal(verified.status, 200);
      assert.equal(verified.data.data.authenticated, true);
      assert.ok(verified.data.data.reply.includes('1. GST Documents'));
    } finally {
      await apiFetch('/api/auth/settings', {
        method: 'PUT',
        token: adminToken,
        body: { wa_require_otp: false }
      }).catch(() => {});
      await db.query('DELETE FROM otp_verifications WHERE mobile_number = ?', [otpMobile]).catch(() => {});
      await db.query('DELETE FROM conversations WHERE customer_id = ?', [otpCustId]).catch(() => {});
      await db.query('DELETE FROM customers WHERE id = ?', [otpCustId]).catch(() => {});
    }
  });

  it('BUG-02, BUG-15, Unregistered Reply, Handover Resolve & CSAT Rating', async () => {
    const mobile = `9198700${String(Date.now()).slice(-5)}`;
    const unregisteredMobile = `9199911${String(Date.now()).slice(-5)}`;

    // 1. Unregistered number reply
    const unreg = await apiFetch('/api/chatbot/simulate', {
      method: 'POST',
      token: adminToken,
      body: { mobile_number: unregisteredMobile, message: 'Hi' }
    });
    assert.equal(unreg.status, 200);
    assert.equal(unreg.data.data.authenticated, false);
    assert.ok(unreg.data.data.reply.toLowerCase().includes('not registered'));
    await db.query("DELETE FROM conversations WHERE whatsapp_number LIKE '%9199911%'").catch(() => {});
    await db.query("DELETE FROM notifications WHERE message LIKE '%9199911%'").catch(() => {});

    // Create active customer for routing, category labels, handover resolve & CSAT
    const custRes = await apiFetch('/api/customers', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Inbox Flow Client',
        company_name: 'Flow Traders',
        mobile_number: mobile,
        status: 'Active'
      }
    });
    assert.equal(custRes.status, 201);
    const custId = custRes.data.data.id;

    try {
      // 2. BUG-15: Customer-facing category names (never raw 'Others')
      const companyRes = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '4. Company Documents' }
      });
      assert.equal(companyRes.status, 200);
      assert.ok(companyRes.data.data.reply.includes('Company Documents'));
      assert.ok(!companyRes.data.data.reply.includes('Others'));

      const complianceRes = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '5. Compliance Documents' }
      });
      assert.equal(complianceRes.status, 200);
      assert.ok(complianceRes.data.data.reply.includes('Compliance Documents'));

      // 3. BUG-02: Consistent menu routing across states
      const enterGst = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '1' }
      });
      assert.ok(enterGst.data.data.reply.includes('Which GST document'));

      // Switch directly from GST_MENU -> AUDIT_MENU
      const switchAudit = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '2. Audit Documents' }
      });
      assert.ok(switchAudit.data.data.reply.includes('Available Audit Documents'));

      // Select '5. Financial Statements' inside AUDIT_MENU -> friendly label & resets to MAIN_MENU
      const auditAll = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '5. Financial Statements' }
      });
      assert.ok(auditAll.data.data.reply.includes('Audit & Financial Statements'));

      // Enter GST_MENU then go back via 'back'
      await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '1' }
      });
      const backMenu = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: 'back' }
      });
      assert.ok(backMenu.data.data.reply.includes('1. GST Documents'));

      // 4. Talk to Executive handover -> numeric '1' still works from HUMAN_HANDOFF -> then Resolve
      const escalate = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '6' }
      });
      assert.equal(escalate.data.data.escalated, true);
      const convId = escalate.data.data.conversation_id;

      const gstFromHandoff = await apiFetch('/api/chatbot/simulate', {
        method: 'POST',
        token: adminToken,
        body: { mobile_number: mobile, message: '1' }
      });
      assert.ok(gstFromHandoff.data.data.reply.includes('Which GST document'));

      // Resolve handover
      const resolved = await apiFetch(`/api/conversations/${convId}/resolve`, {
        method: 'POST',
        token: adminToken,
        body: { resolution_note: 'Called customer and shared filing update.' }
      });
      assert.equal(resolved.status, 200);
      assert.equal(Boolean(resolved.data.data.escalated_to_human), false);
      assert.equal(resolved.data.data.current_menu_state, 'MAIN_MENU');
      assert.ok(
        resolved.data.data.messages.some(
          (m) => m.sender === 'admin' && m.intent === 'EXECUTIVE_RESOLVED'
        )
      );

      // 5. CSAT rating (valid 5 + invalid 6)
      const badRating = await apiFetch(`/api/conversations/${convId}/satisfaction`, {
        method: 'POST',
        token: adminToken,
        body: { rating: 6 }
      });
      assert.equal(badRating.status, 400);

      const goodRating = await apiFetch(`/api/conversations/${convId}/satisfaction`, {
        method: 'POST',
        token: adminToken,
        body: { rating: 5 }
      });
      assert.equal(goodRating.status, 200);

      const afterConv = await apiFetch(`/api/conversations/${convId}`, { token: adminToken });
      assert.equal(Number(afterConv.data.data.satisfaction_rating), 5);
    } finally {
      await db.query('DELETE FROM notifications WHERE customer_id = ?', [custId]).catch(() => {});
      await db.query('DELETE FROM conversations WHERE customer_id = ?', [custId]).catch(() => {});
      await db.query('DELETE FROM customers WHERE id = ?', [custId]).catch(() => {});
    }
  });
});
