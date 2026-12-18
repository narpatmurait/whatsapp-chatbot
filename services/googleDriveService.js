const crypto = require('crypto');
const env = require('../config/env');
const CustomerModel = require('../models/customerModel');
const DocumentModel = require('../models/documentModel');
const PdfExtractorService = require('./pdfExtractorService');

const CATEGORY_HINTS = [
  { keywords: ['gst certificate', 'gst cert', 'gst_cert'], category: 'Tax Documents', subType: 'GST Certificate' },
  { keywords: ['gstr-1', 'gstr1', 'gstr 1'], category: 'Tax Documents', subType: 'GSTR-1' },
  { keywords: ['gstr-3b', 'gstr3b', 'gstr 3b'], category: 'Tax Documents', subType: 'GSTR-3B' },
  { keywords: ['gstr-9', 'gstr9', 'gstr 9'], category: 'Tax Documents', subType: 'GSTR-9' },
  { keywords: ['gst registration'], category: 'Tax Documents', subType: 'GST Registration' },
  { keywords: ['gst'], category: 'Tax Documents', subType: 'GST Returns' },
  { keywords: ['balance sheet', 'balancesheet'], category: 'Audit Documents', subType: 'Balance Sheet' },
  { keywords: ['profit', 'p&l'], category: 'Audit Documents', subType: 'Profit & Loss' },
  { keywords: ['cash flow'], category: 'Audit Documents', subType: 'Cash Flow' },
  { keywords: ['tax audit'], category: 'Audit Documents', subType: 'Tax Audit' },
  { keywords: ['audit'], category: 'Audit Documents', subType: 'Audit Report' },
  { keywords: ['pan'], category: 'Compliance', subType: 'PAN' },
  { keywords: ['tan'], category: 'Compliance', subType: 'TAN' },
  { keywords: ['msme'], category: 'Compliance', subType: 'MSME' },
  { keywords: ['udyam'], category: 'Compliance', subType: 'UDYAM' },
  { keywords: ['fssai'], category: 'Compliance', subType: 'FSSAI' },
  { keywords: ['shop license'], category: 'Compliance', subType: 'Shop License' },
  { keywords: ['bank statement', 'statement'], category: 'Financial', subType: 'Bank Statement' },
  { keywords: ['itr', 'income tax'], category: 'Financial', subType: 'ITR' },
  { keywords: ['salary'], category: 'Financial', subType: 'Salary Report' }
];

let cachedToken = null;
let cachedTokenExpiry = 0;

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function extractDriveId(urlOrId) {
  const raw = String(urlOrId || '').trim();
  if (!raw) return null;

  const folderMatch = raw.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return { type: 'folder', id: folderMatch[1] };

  const fileMatch = raw.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch) return { type: 'file', id: fileMatch[1] };

  const queryMatch = raw.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryMatch) return { type: 'unknown', id: queryMatch[1] };

  if (/^[a-zA-Z0-9_-]{10,120}$/.test(raw)) {
    return { type: 'unknown', id: raw };
  }

  return null;
}

function inferCategoryAndSubType(fileName, folderHint = '') {
  const combined = `${folderHint} ${fileName}`.toLowerCase();
  for (const hint of CATEGORY_HINTS) {
    if (hint.keywords.some((kw) => combined.includes(kw))) {
      return { category: hint.category, subType: hint.subType };
    }
  }
  return { category: 'Others', subType: 'Custom Documents' };
}

function parseServiceAccountCredentials() {
  const raw = env.googleDrive.serviceAccountJson;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed.private_key) {
      parsed.private_key = String(parsed.private_key).replace(/\\n/g, '\n');
    }
    return parsed.client_email && parsed.private_key ? parsed : null;
  } catch {
    return null;
  }
}

async function getAccessToken() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedTokenExpiry > nowSec + 60) {
    return cachedToken;
  }

  const creds = parseServiceAccountCredentials();
  if (!creds) return null;

  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec
    })
  );

  const unsigned = `${header}.${claim}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(unsigned)
    .sign(creds.private_key, 'base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`
    })
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Google OAuth failed: ${txt}`);
  }

  const data = await res.json();
  cachedToken = data.access_token;
  cachedTokenExpiry = nowSec + Number(data.expires_in || 3600);
  return cachedToken;
}

async function driveApiJson(url) {
  const token = await getAccessToken();
  const headers = {};
  let finalUrl = url;

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (env.googleDrive.apiKey) {
    const sep = url.includes('?') ? '&' : '?';
    finalUrl = `${url}${sep}key=${encodeURIComponent(env.googleDrive.apiKey)}`;
  } else {
    const err = new Error(
      'Google Drive folder sync requires GOOGLE_SERVICE_ACCOUNT_JSON (recommended) or GOOGLE_API_KEY.'
    );
    err.statusCode = 400;
    throw err;
  }

  const res = await fetch(finalUrl, { headers });
  if (!res.ok) {
    const bodyText = await res.text();
    const err = new Error(`Google Drive API error (${res.status}): ${bodyText.slice(0, 220)}`);
    err.statusCode = res.status === 404 ? 404 : 502;
    throw err;
  }
  return res.json();
}

async function listPdfFiles(folderId, { depth = 1, folderHint = '' } = {}) {
  const q = `'${folderId}' in parents and trashed = false`;
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
    pageSize: '200',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true'
  });

  const data = await driveApiJson(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
  const items = Array.isArray(data.files) ? data.files : [];
  const pdfs = [];

  for (const item of items) {
    if (
      item.mimeType === 'application/pdf' ||
      String(item.name || '').toLowerCase().endsWith('.pdf')
    ) {
      pdfs.push({ ...item, folderHint });
    } else if (depth > 0 && item.mimeType === 'application/vnd.google-apps.folder') {
      const subPdfs = await listPdfFiles(item.id, { depth: depth - 1, folderHint: item.name });
      pdfs.push(...subPdfs);
    }
  }

  return pdfs;
}

async function downloadFileBuffer(fileId) {
  const token = await getAccessToken();
  const headers = {};
  let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (env.googleDrive.apiKey) {
    url = `${url}&key=${encodeURIComponent(env.googleDrive.apiKey)}`;
  } else {
    url = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
  }

  const res = await fetch(url, { headers, redirect: 'follow' });
  if (!res.ok) {
    const err = new Error(
      `Unable to download Google Drive file (${res.status}). Verify permissions or Service Account access.`
    );
    err.statusCode = 502;
    throw err;
  }

  const arrayBuffer = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!PdfExtractorService.hasPdfMagicHeaderBuffer(buffer)) {
    const err = new Error(
      'Google Drive link did not return a valid PDF binary (the file may require Service Account share permission).'
    );
    err.statusCode = 400;
    throw err;
  }

  return buffer;
}

async function getFileMetadata(fileId) {
  try {
    const params = new URLSearchParams({
      fields: 'id,name,mimeType,size,modifiedTime,webViewLink',
      supportsAllDrives: 'true'
    });
    return await driveApiJson(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`
    );
  } catch {
    return null;
  }
}

const GoogleDriveService = {
  extractDriveId,
  inferCategoryAndSubType,
  listPdfFiles,
  downloadFileBuffer,
  getFileMetadata,

  isConfigured() {
    return Boolean(parseServiceAccountCredentials() || env.googleDrive.apiKey);
  },

  async syncCustomerFolder(
    customer,
    folderInput,
    { listFilesFn = listPdfFiles, downloadFn = downloadFileBuffer } = {}
  ) {
    const targetInput = folderInput || customer.drive_folder_url || customer.drive_folder_id;
    const parsed = extractDriveId(targetInput);
    if (!parsed) {
      const err = new Error('Please provide a valid Google Drive Folder link or ID.');
      err.statusCode = 400;
      throw err;
    }

    if (
      folderInput &&
      (folderInput !== customer.drive_folder_url || parsed.id !== customer.drive_folder_id)
    ) {
      await CustomerModel.update(customer.id, {
        drive_folder_id: parsed.id,
        drive_folder_url: String(folderInput).trim()
      });
    }

    const remoteFiles = await listFilesFn(parsed.id, { depth: 1 });
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const file of remoteFiles) {
      const existing = await DocumentModel.findByDriveFileId(customer.id, file.id);
      const remoteModified = file.modifiedTime ? new Date(file.modifiedTime) : null;
      const localModified = existing?.drive_modified_at ? new Date(existing.drive_modified_at) : null;

      if (
        existing &&
        remoteModified &&
        localModified &&
        remoteModified.getTime() <= localModified.getTime()
      ) {
        skippedCount += 1;
        continue;
      }

      const buffer = await downloadFn(file.id);
      const extracted = await PdfExtractorService.extractFromBuffer(buffer);
      const cleanTitle = String(file.name || 'Document.pdf').replace(/\.pdf$/i, '').trim();
      const { category, subType } = inferCategoryAndSubType(file.name, file.folderHint);

      if (existing) {
        await DocumentModel.update(existing.id, {
          document_name: cleanTitle,
          extracted_text: extracted.text || existing.extracted_text,
          ai_index_status: extracted.status,
          indexed_at: new Date(),
          drive_web_link: file.webViewLink || existing.drive_web_link,
          drive_modified_at: remoteModified || new Date(),
          status: 'Available'
        });
        updatedCount += 1;
      } else {
        await DocumentModel.create({
          customer_id: customer.id,
          document_name: cleanTitle,
          category,
          sub_type: subType,
          file_name: file.name || `${cleanTitle}.pdf`,
          file_path: `gdrive://${file.id}`,
          file_size: Number(file.size || buffer.length),
          upload_date: new Date().toISOString().slice(0, 10),
          version: '1.0',
          remarks: file.folderHint ? `Synced from Drive (${file.folderHint})` : 'Synced from Google Drive',
          extracted_text: extracted.text || null,
          uploaded_by: 'Google Drive Sync',
          ai_index_status: extracted.status,
          indexed_at: new Date(),
          status: 'Available',
          source_type: 'google_drive',
          drive_file_id: file.id,
          drive_web_link: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
          drive_modified_at: remoteModified || new Date()
        });
        createdCount += 1;
      }
    }

    await CustomerModel.touchDriveSync(customer.id);
    return {
      folderId: parsed.id,
      totalRemoteFiles: remoteFiles.length,
      createdCount,
      updatedCount,
      skippedCount
    };
  }
};

module.exports = GoogleDriveService;
