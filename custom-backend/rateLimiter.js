// rateLimiter.js
const rateLimit = require('express-rate-limit');

// IP-based General API Rate Limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per 15 mins
  message: { error: 'Too many requests from this IP, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Account Lockout State (email-based lockout)
const failedAttempts = new Map();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000; // 60 seconds

/**
 * Middleware: Checks if an email is currently locked out due to repeated failed logins
 */
function checkLockout(req, res, next) {
  const { email } = req.body;
  if (!email) return next();

  const record = failedAttempts.get(email.toLowerCase().trim());
  if (record && record.lockedUntil && Date.now() < record.lockedUntil) {
    const waitSeconds = Math.ceil((record.lockedUntil - Date.now()) / 1000);
    return res.status(429).json({
      error: `Too many failed attempts. Try again in ${waitSeconds} seconds.`
    });
  }
  next();
}

/**
 * Record a failed login attempt for an email
 */
function recordFailure(email) {
  if (!email) return;
  const key = email.toLowerCase().trim();
  const record = failedAttempts.get(key) || { count: 0, lockedUntil: 0 };

  // If previous lockout has expired, reset count
  if (record.lockedUntil && Date.now() > record.lockedUntil) {
    record.count = 0;
    record.lockedUntil = 0;
  }

  record.count += 1;
  if (record.count >= MAX_FAILED_ATTEMPTS) {
    record.lockedUntil = Date.now() + LOCKOUT_MS;
    record.count = 0; // Reset counter for next lockout cycle
  }
  failedAttempts.set(key, record);
}

/**
 * Reset failed login attempts on successful login
 */
function resetAttempts(email) {
  if (!email) return;
  failedAttempts.delete(email.toLowerCase().trim());
}

module.exports = {
  apiLimiter,
  checkLockout,
  recordFailure,
  resetAttempts,
};
