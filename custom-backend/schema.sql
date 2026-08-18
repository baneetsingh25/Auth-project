-- schema.sql
-- PostgreSQL Database Schema for Custom Auth & File Access System

-- Create Users table
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(50) PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  full_name VARCHAR(255) DEFAULT '',
  display_name VARCHAR(100) DEFAULT '',
  bio TEXT DEFAULT '',
  role VARCHAR(50) DEFAULT 'user'
);

-- Create Files table (with binary data storage in BYTEA)
CREATE TABLE IF NOT EXISTS files (
  id VARCHAR(50) PRIMARY KEY,
  owner_id VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  file_data BYTEA NOT NULL
);

-- Create Table to track invalidated JWT tokens (token blocklist)
CREATE TABLE IF NOT EXISTS invalidated_tokens (
  token TEXT PRIMARY KEY,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

-- Indexing for quick lookups on owner_id and token expiration
CREATE INDEX IF NOT EXISTS idx_files_owner_id ON files(owner_id);
CREATE INDEX IF NOT EXISTS idx_invalidated_tokens_expires_at ON invalidated_tokens(expires_at);
