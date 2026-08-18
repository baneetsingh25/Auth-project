// db.js
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

// Initialize PG Connection Pool
const pool = new Pool({
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT || '5432', 10),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

/**
 * Execute a database query
 */
async function query(text, params) {
  return pool.query(text, params);
}

/**
 * Reads schema.sql and runs migrations to set up tables automatically
 */
async function runMigrations() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Schema file not found at: ${schemaPath}`);
  }
  const sql = fs.readFileSync(schemaPath, 'utf8');
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');
    console.log('[Database] Migrations ran successfully.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[Database] Migration failed:', err);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  query,
  pool,
  runMigrations,
};
