// index.js
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('./db');
const authenticateToken = require('./auth');
const { apiLimiter, checkLockout, recordFailure, resetAttempts } = require('./rateLimiter');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'supersecretjwtkey123!@#';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '30m';

// Middlewares
app.use(cors({
  origin: '*', // For local testing, allow any client origin
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());

// Apply global rate limiting to all requests
app.use(apiLimiter);

// Clean up expired tokens from blocklist once an hour
setInterval(async () => {
  try {
    const res = await db.query('DELETE FROM invalidated_tokens WHERE expires_at < NOW()');
    if (res.rowCount > 0) {
      console.log(`[Blocklist] Purged ${res.rowCount} expired tokens.`);
    }
  } catch (err) {
    console.error('[Blocklist] Purge failed:', err);
  }
}, 60 * 60 * 1000);

// --- Public Endpoints ---

/**
 * POST /register
 */
app.post('/register', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  try {
    // 1. Check if user already exists
    const userCheck = await db.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase().trim()]);
    if (userCheck.rows.length > 0) {
      return res.status(409).json({ error: 'An account with that email already exists' });
    }

    // 2. Hash password with Bcrypt
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    // 3. Create user record
    const id = 'usr_' + Math.random().toString(36).slice(2, 8);
    const displayName = email.split('@')[0];
    
    await db.query(
      `INSERT INTO users (id, email, password_hash, display_name, role) 
       VALUES ($1, $2, $3, $4, $5)`,
      [id, email.toLowerCase().trim(), passwordHash, displayName, 'user']
    );

    res.status(201).json({ id, email });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /login
 */
app.post('/login', checkLockout, async (req, res) => {
  const { email, password } = req.body;
  const GENERIC_ERROR = 'Invalid email or password';

  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  try {
    const key = email.toLowerCase().trim();
    
    // 1. Fetch user by email
    const userRes = await db.query('SELECT * FROM users WHERE email = $1', [key]);
    const user = userRes.rows[0];

    if (!user) {
      recordFailure(key);
      return res.status(401).json({ error: GENERIC_ERROR });
    }

    // 2. Compare password hash
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      recordFailure(key);
      return res.status(401).json({ error: GENERIC_ERROR });
    }

    // 3. Reset failed login attempts on success
    resetAttempts(key);

    // 4. Generate JWT
    const token = jwt.sign(
      { id: user.id, email: user.email },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    res.status(200).json({
      token,
      user: {
        id: user.id,
        email: user.email
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// --- Protected Endpoints ---

/**
 * POST /logout
 */
app.post('/logout', authenticateToken, async (req, res) => {
  try {
    // Save token in the invalidated_tokens table so it is instantly revoked server-side
    await db.query(
      'INSERT INTO invalidated_tokens (token, expires_at) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [req.token, req.tokenExpiresAt]
    );
    res.status(200).json({ message: 'Logged out' });
  } catch (err) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /me
 */
app.get('/me', authenticateToken, async (req, res) => {
  try {
    const userRes = await db.query(
      'SELECT id, email, full_name, display_name, bio, created_at, role FROM users WHERE id = $1',
      [req.user.id]
    );
    const user = userRes.rows[0];
    if (!user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    res.status(200).json({
      id: user.id,
      email: user.email,
      profile: {
        fullName: user.full_name,
        displayName: user.display_name,
        bio: user.bio,
        createdAt: user.created_at,
        role: user.role
      }
    });
  } catch (err) {
    console.error('GET /me error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /files
 */
app.get('/files', authenticateToken, async (req, res) => {
  try {
    const filesRes = await db.query(
      'SELECT id, owner_id, file_name, mime_type, size_bytes, uploaded_at FROM files WHERE owner_id = $1',
      [req.user.id]
    );

    const files = filesRes.rows.map(f => ({
      id: f.id,
      ownerId: f.owner_id,
      fileName: f.file_name,
      mimeType: f.mime_type,
      sizeBytes: f.size_bytes,
      uploadedAt: f.uploaded_at
    }));

    res.status(200).json({ files });
  } catch (err) {
    console.error('GET /files error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /files/:id
 */
app.get('/files/:id', authenticateToken, async (req, res) => {
  try {
    const fileRes = await db.query(
      'SELECT id, owner_id, file_name, mime_type, size_bytes, uploaded_at FROM files WHERE id = $1',
      [req.params.id]
    );
    
    const file = fileRes.rows[0];
    if (!file) {
      return res.status(404).json({ error: 'File not found' });
    }

    // User data isolation check
    if (file.owner_id !== req.user.id) {
      return res.status(403).json({ error: 'You do not have access to this file' });
    }

    res.status(200).json({
      file: {
        id: file.id,
        ownerId: file.owner_id,
        fileName: file.file_name,
        mimeType: file.mime_type,
        sizeBytes: file.size_bytes,
        uploadedAt: file.uploaded_at
      }
    });
  } catch (err) {
    console.error('GET /files/:id error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /files/:id/download
 */
app.get('/files/:id/download', authenticateToken, async (req, res) => {
  try {
    const fileRes = await db.query(
      'SELECT owner_id, file_name, mime_type, file_data FROM files WHERE id = $1',
      [req.params.id]
    );

    const file = fileRes.rows[0];
    if (!file) {
      return res.status(404).send('File not found');
    }

    // User data isolation check
    if (file.owner_id !== req.user.id) {
      return res.status(403).send('Forbidden');
    }

    // Set download headers
    res.setHeader('Content-Type', file.mime_type);
    res.setHeader('Content-Disposition', `attachment; filename="${file.file_name}"`);
    res.send(file.file_data);
  } catch (err) {
    console.error('Download error:', err);
    res.status(500).send('Internal server error');
  }
});

// Start DB migrations and start listening
db.runMigrations().then(() => {
  app.listen(PORT, () => {
    console.log(`[Custom Backend] Server is running on http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});
