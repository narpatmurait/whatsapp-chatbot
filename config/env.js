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

if (nodeEnv === 'production') {
  if (!process.env.JWT_SECRET || jwtSecret.length < 32 || jwtSecret.startsWith('demo_') || jwtSecret.startsWith('CHANGE_ME')) {
    throw new Error('FATAL: JWT_SECRET must be set to a strong random value (at least 32 characters) in production.');
  }
  if (!process.env.WHATSAPP_VERIFY_TOKEN || whatsappVerifyToken === 'demo_verify_token' || whatsappVerifyToken.startsWith('CHANGE_ME')) {
    throw new Error('FATAL: WHATSAPP_VERIFY_TOKEN must be explicitly configured in production.');
  }
  if (whatsappMode === 'live' && !whatsappAppSecret) {
    throw new Error('FATAL: WHATSAPP_APP_SECRET must be set when WHATSAPP_MODE=live to verify Meta webhook signatures.');
  }
  if (!corsOrigins.length) {
    throw new Error('FATAL: CORS_ORIGIN must list allowed frontend origin(s) in production.');
  }
}

module.exports = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv,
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
    appSecret: whatsappAppSecret
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini'
  }
};
