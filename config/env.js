const dotenv = require('dotenv');

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';
const jwtSecret = process.env.JWT_SECRET || 'demo_jwt_secret_change_in_production';
const whatsappVerifyToken = process.env.WHATSAPP_VERIFY_TOKEN || 'demo_verify_token';
const whatsappMode = process.env.WHATSAPP_MODE || 'demo';
const whatsappAppSecret = process.env.WHATSAPP_APP_SECRET || '';
const databaseUrl = process.env.DATABASE_URL || '';
const isPostgres =
  databaseUrl.startsWith('postgres://') ||
  databaseUrl.startsWith('postgresql://') ||
  String(process.env.DB_CLIENT || '').toLowerCase() === 'postgres';

const corsOrigins = String(
  process.env.CORS_ORIGIN ||
    (nodeEnv === 'production'
      ? ''
      : 'http://localhost:5173,http://127.0.0.1:5173,http://192.168.29.138:5173')
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const configErrors = [];
if (nodeEnv === 'production') {
  if (!process.env.JWT_SECRET || jwtSecret.length < 32 || jwtSecret.startsWith('demo_') || jwtSecret.startsWith('CHANGE_ME')) {
    configErrors.push('JWT_SECRET must be set to a strong 32+ char secret in production.');
  }
  if (!process.env.WHATSAPP_VERIFY_TOKEN || whatsappVerifyToken === 'demo_verify_token' || whatsappVerifyToken.startsWith('CHANGE_ME')) {
    configErrors.push('WHATSAPP_VERIFY_TOKEN must be explicitly configured in production.');
  }
  if (whatsappMode === 'live' && !whatsappAppSecret) {
    configErrors.push('WHATSAPP_APP_SECRET must be set when WHATSAPP_MODE=live.');
  }
  if (!corsOrigins.length) {
    configErrors.push('CORS_ORIGIN must list allowed frontend origin(s) in production.');
  }
}

module.exports = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv,
  configErrors,
  baseUrl: process.env.BASE_URL || 'http://localhost:5000',
  corsOrigins,
  db: {
    client: isPostgres ? 'postgres' : 'mysql',
    isPostgres,
    url: databaseUrl,
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'whatsapp_dms'
  },
  auth: {
    requireOtp: String(process.env.REQUIRE_OTP).toLowerCase() === 'true',
    otpExpiryMinutes: Number(process.env.OTP_EXPIRY_MINUTES) || 5,
    jwtSecret,
    tokenExpiryHours: Number(process.env.TOKEN_EXPIRY_HOURS) || 24
  },
  whatsapp: {
    mode: whatsappMode,
    verifyToken: whatsappVerifyToken,
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '',
    appSecret: whatsappAppSecret
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini'
  },
  googleDrive: {
    serviceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '',
    apiKey: process.env.GOOGLE_API_KEY || '',
    rootFolderId: process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || ''
  },
  email: {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
    user: String(process.env.SMTP_USER || '').trim(),
    pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, ''),
    from: String(process.env.SMTP_FROM || process.env.SMTP_USER || '').trim(),
    enabled: Boolean(
      String(process.env.SMTP_USER || '').trim() &&
        String(process.env.SMTP_PASS || '').replace(/\s+/g, '')
    )
  }
};
