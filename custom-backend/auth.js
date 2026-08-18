// auth.js
const jwt = require('jsonwebtoken');
const db = require('./db');
require('dotenv').config();

const JWT_SECRET = process.env.JWT_SECRET || 'supersecretjwtkey123!@#';

/**
 * Middleware: Validates JWT Bearer Token and verifies server-side invalidation
 */
async function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Extract Bearer token

  if (!token) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  try {
    // 1. Verify the JWT signature & expiration
    const decoded = jwt.verify(token, JWT_SECRET);

    // 2. Verify token is NOT in the database blocklist (server-side invalidation)
    const blocklistCheck = await db.query(
      'SELECT token FROM invalidated_tokens WHERE token = $1',
      [token]
    );

    if (blocklistCheck.rows.length > 0) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    // Attach decoded user and current token info to request
    req.user = {
      id: decoded.id,
      email: decoded.email,
    };
    req.token = token;
    req.tokenExpiresAt = new Date(decoded.exp * 1000); // Expiration timestamp

    next();
  } catch (err) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
}

module.exports = authenticateToken;
