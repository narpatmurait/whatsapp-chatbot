const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const morgan = require('morgan');
const env = require('./config/env');
const db = require('./config/db');
const apiRoutes = require('./routes');
const NotificationService = require('./services/notificationService');
const { notFoundHandler, errorHandler } = require('./middlewares/errorMiddleware');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'same-site' },
    contentSecurityPolicy: false
  })
);

function isDevLanOrigin(origin) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/i.test(
    origin
  );
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (env.corsOrigins.includes(origin)) return callback(null, true);
      if (env.nodeEnv !== 'production' && isDevLanOrigin(origin)) {
        return callback(null, true);
      }
      const err = new Error('Origin not allowed by CORS policy');
      err.statusCode = 403;
      return callback(err);
    },
    credentials: true
  })
);

app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    }
  })
);
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

if (env.nodeEnv !== 'test') {
  app.use(morgan('dev'));
}

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 120 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many authentication attempts. Please wait 15 minutes and try again.'
  }
});

const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.nodeEnv === 'test' ? 1000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Rate limit exceeded. Please slow down requests.'
  }
});

app.use('/api/auth/login', authRateLimiter);
app.use('/api/auth/register', authRateLimiter);
app.use('/api/auth/forgot-password', authRateLimiter);
app.use('/api/auth/reset-password', authRateLimiter);
app.use('/api', apiRateLimiter);

app.get('/health', async (_req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({
      success: true,
      status: 'ok',
      database: env.db.client,
      configReady: env.configErrors.length === 0,
      ...(env.configErrors.length ? { configWarnings: env.configErrors } : {})
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      status: 'error',
      database: env.nodeEnv === 'production' ? 'unavailable' : err.message,
      configReady: env.configErrors.length === 0,
      ...(env.configErrors.length ? { configWarnings: env.configErrors } : {})
    });
  }
});

app.use('/api', (req, res, next) => {
  if (env.nodeEnv === 'production' && env.configErrors.length > 0) {
    return res.status(503).json({
      success: false,
      message: `Production environment configuration incomplete: ${env.configErrors.join(' ')}`
    });
  }
  return next();
});

app.use('/api', apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

if (require.main === module) {
  app.listen(env.port, () => {
    console.log(`Server running on ${env.baseUrl} (mode: ${env.whatsapp.mode})`);
    const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
    setInterval(() => {
      NotificationService.runExpiryCheck(7).catch(() => {});
    }, TWELVE_HOURS_MS).unref();
  });
}

module.exports = app;
