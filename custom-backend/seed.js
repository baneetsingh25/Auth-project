// seed.js
const db = require('./db');
const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');

async function seed() {
  const seedPath = path.join(__dirname, '..', 'seed-data', 'seed-data.json');
  if (!fs.existsSync(seedPath)) {
    console.error(`Seed data not found at: ${seedPath}`);
    process.exit(1);
  }

  const data = JSON.parse(fs.readFileSync(seedPath, 'utf8'));

  // Ensure migrations have run first
  await db.runMigrations();

  for (const u of data.users) {
    console.log(`[Seed] Seeding user: ${u.email}`);
    
    // Hash password using Bcrypt
    const passwordHash = await bcrypt.hash(u.password, 10);
    
    // Insert user
    await db.query(
      `INSERT INTO users (id, email, password_hash, full_name, display_name, bio, created_at, role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET 
         email = EXCLUDED.email,
         password_hash = EXCLUDED.password_hash, 
         full_name = EXCLUDED.full_name, 
         display_name = EXCLUDED.display_name, 
         bio = EXCLUDED.bio, 
         role = EXCLUDED.role`,
      [
        u.id,
        u.email.toLowerCase().trim(),
        passwordHash,
        u.profile.fullName,
        u.profile.displayName,
        u.profile.bio,
        u.profile.createdAt,
        u.profile.role,
      ]
    );

    // Insert files
    for (const f of u.files) {
      console.log(`[Seed] Seeding file: ${f.fileName} (${f.sizeBytes} bytes) for user: ${u.email}`);

      // Create a mock buffer of exactly sizeBytes
      const textHeader = `File name: ${f.fileName}\nFile ID: ${f.id}\nOwner: ${u.email} (${u.id})\nMimeType: ${f.mimeType}\nSize: ${f.sizeBytes} bytes\n---------------------------------\n`;
      const headerLength = Buffer.byteLength(textHeader, 'utf8');
      
      let fileBuffer;
      if (f.sizeBytes > headerLength) {
        const padding = Buffer.alloc(f.sizeBytes - headerLength, 'x'); // fill rest with padding bytes
        fileBuffer = Buffer.concat([Buffer.from(textHeader, 'utf8'), padding]);
      } else {
        fileBuffer = Buffer.from(textHeader, 'utf8').subarray(0, f.sizeBytes);
      }

      await db.query(
        `INSERT INTO files (id, owner_id, file_name, mime_type, size_bytes, uploaded_at, file_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET 
           owner_id = EXCLUDED.owner_id, 
           file_name = EXCLUDED.file_name, 
           mime_type = EXCLUDED.mime_type, 
           size_bytes = EXCLUDED.size_bytes, 
           uploaded_at = EXCLUDED.uploaded_at, 
           file_data = EXCLUDED.file_data`,
        [
          f.id,
          f.ownerId,
          f.fileName,
          f.mimeType,
          f.sizeBytes,
          f.uploadedAt,
          fileBuffer
        ]
      );
    }
  }

  console.log('[Seed] Seeding completed successfully!');
  await db.pool.end();
}

seed().catch(err => {
  console.error('[Seed] Seeding database failed:', err);
  db.pool.end();
});
