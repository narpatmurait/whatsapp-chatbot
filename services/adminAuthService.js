const crypto = require('crypto');
const env = require('../config/env');

const ROLE_PERMISSIONS = {
  Admin: [
    'customers:read',
    'customers:write',
    'customers:delete',
    'documents:read',
    'documents:write',
    'documents:delete',
    'services:read',
    'services:write',
    'services:delete',
    'conversations:read',
    'conversations:write',
    'templates:read',
    'templates:write',
    'templates:delete',
    'notifications:read',
    'notifications:write',
    'users:manage',
    'auth_logs:read'
  ],
  Executive: [
    'customers:read',
    'customers:write',
    'documents:read',
    'documents:write',
    'services:read',
    'conversations:read',
    'conversations:write',
    'templates:read',
    'notifications:read',
    'notifications:write',
    'auth_logs:read'
  ]
};

function getPermissionsForRole(role) {
  return ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.Executive;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const pad = 4 - (str.length % 4 || 4);
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad % 4);
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function signToken(payload, expiresInSeconds = env.auth.tokenExpiryHours * 3600) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const body = base64UrlEncode(JSON.stringify({ ...payload, exp }));
  const signature = crypto
    .createHmac('sha256', env.auth.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;

    const expectedSig = crypto
      .createHmac('sha256', env.auth.jwtSecret)
      .update(`${header}.${body}`)
      .digest('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const decoded = JSON.parse(base64UrlDecode(body));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function signDownloadToken(documentId, customerId = null, ttlSeconds = 3600) {
  return signToken(
    {
      purpose: 'document_download',
      docId: Number(documentId),
      customerId: customerId ? Number(customerId) : null
    },
    ttlSeconds
  );
}

function verifyDownloadToken(token, documentId) {
  const decoded = verifyToken(token);
  if (!decoded || decoded.purpose !== 'document_download') return null;
  if (Number(decoded.docId) !== Number(documentId)) return null;
  return decoded;
}

function generateResetCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function validatePasswordStrength(password) {
  const str = String(password || '');
  if (str.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Za-z]/.test(str) || !/[0-9]/.test(str)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

module.exports = {
  ROLE_PERMISSIONS,
  getPermissionsForRole,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  signDownloadToken,
  verifyDownloadToken,
  generateResetCode,
  validatePasswordStrength
};
