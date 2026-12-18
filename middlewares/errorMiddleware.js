const env = require('../config/env');

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`
  });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, _req, res, _next) {
  const statusCode = err.statusCode || 500;
  const message =
    env.nodeEnv === 'production' && statusCode >= 500
      ? 'Internal Server Error'
      : err.message || 'Internal Server Error';
  res.status(statusCode).json({
    success: false,
    message
  });
}

module.exports = { notFoundHandler, errorHandler };
