const COUNTRY_RULES = [
  { code: '971', pattern: /^\d{8,9}$/ }, // UAE
  { code: '966', pattern: /^\d{9}$/ },   // Saudi Arabia
  { code: '974', pattern: /^\d{8}$/ },   // Qatar
  { code: '968', pattern: /^\d{8}$/ },   // Oman
  { code: '973', pattern: /^\d{8}$/ },   // Bahrain
  { code: '965', pattern: /^\d{8}$/ },   // Kuwait
  { code: '977', pattern: /^9\d{9}$/ },  // Nepal
  { code: '880', pattern: /^1\d{9}$/ },  // Bangladesh
  { code: '91', pattern: /^[6-9]\d{9}$/ }, // India (default)
  { code: '44', pattern: /^\d{10}$/ },   // UK
  { code: '65', pattern: /^\d{8}$/ },    // Singapore
  { code: '61', pattern: /^\d{9}$/ },    // Australia
  { code: '49', pattern: /^\d{10,11}$/ },// Germany
  { code: '1', pattern: /^[2-9]\d{9}$/ } // USA / Canada
];

/**
 * Normalize an Indian (default +91) or international phone number to canonical E.164 (+<cc><digits>).
 * Accepts "+91 98765 43210", "9876543210" (default +91), "+971 50 123 4567", "971501234567", etc.
 * Returns null if invalid.
 */
function normalizePhoneNumber(value) {
  let raw = String(value ?? '').trim();
  if (!raw) return null;
  if (raw.startsWith('00')) {
    raw = `+${raw.slice(2)}`;
  }

  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  if (raw.startsWith('+')) {
    for (const rule of COUNTRY_RULES) {
      if (digits.startsWith(rule.code)) {
        let national = digits.slice(rule.code.length);
        if (national.startsWith('0') && rule.pattern.test(national.slice(1))) {
          national = national.slice(1);
        }
        if (rule.pattern.test(national)) {
          return `+${rule.code}${national}`;
        }
        return null;
      }
    }
    return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }

  // Default India (+91) bare formats
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `+91${digits}`;
  }
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return `+91${digits.slice(1)}`;
  }
  if (/^91[6-9]\d{9}$/.test(digits)) {
    return `+${digits}`;
  }

  // Meta webhook / raw digits with non-India dial code (e.g. 971501234567 or 14155550199)
  for (const rule of COUNTRY_RULES) {
    if (digits.startsWith(rule.code)) {
      const national = digits.slice(rule.code.length);
      if (rule.pattern.test(national)) {
        return `+${rule.code}${national}`;
      }
    }
  }

  return null;
}

function extractIndianMobileDigits(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  let tenDigits = digits;
  if (digits.length === 12 && digits.startsWith('91')) {
    tenDigits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    tenDigits = digits.slice(1);
  }
  return /^[6-9]\d{9}$/.test(tenDigits) ? tenDigits : null;
}

/**
 * Build canonical lookup variants (+<cc>..., <cc>..., and 10-digit for +91)
 * so DB & Meta webhook lookups always match.
 */
function getMobileVariants(value) {
  const trimmed = String(value ?? '').trim();
  const canonical = normalizePhoneNumber(trimmed);
  const variants = new Set();

  if (trimmed) variants.add(trimmed);
  if (canonical) {
    variants.add(canonical);
    variants.add(canonical.slice(1)); // digits with country code (Meta webhook format)
    if (canonical.startsWith('+91') && canonical.length === 13) {
      variants.add(canonical.slice(3)); // legacy 10-digit local format
    }
  } else {
    const rawDigits = trimmed.replace(/\D/g, '');
    if (rawDigits) variants.add(rawDigits);
  }

  return [...variants];
}

function isValidGstin(value) {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(
    String(value ?? '').trim().toUpperCase()
  );
}

function isValidPan(value) {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(value ?? '').trim().toUpperCase());
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value ?? '').trim());
}

function isGstinPanMatch(gstin, pan) {
  const g = String(gstin ?? '').trim().toUpperCase();
  const p = String(pan ?? '').trim().toUpperCase();
  if (!g || !p) return true;
  if (g.length < 12) return false;
  return g.slice(2, 12) === p;
}

module.exports = {
  extractIndianMobileDigits,
  normalizePhoneNumber,
  normalizeIndianMobile: normalizePhoneNumber,
  getMobileVariants,
  isValidGstin,
  isValidPan,
  isValidEmail,
  isGstinPanMatch
};
