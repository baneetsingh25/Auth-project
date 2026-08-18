// seed-appwrite.js
const sdk = require('node-appwrite');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

async function run() {
  const endpoint = process.env.APPWRITE_ENDPOINT || 'https://cloud.appwrite.io/v1';
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const apiKey = process.env.APPWRITE_API_KEY;
  const dbId = process.env.APPWRITE_DATABASE_ID || 'auth_project';
  const colId = process.env.APPWRITE_FILES_COLLECTION_ID || 'files';
  const bucketId = process.env.APPWRITE_BUCKET_ID || 'user-files';

  if (!projectId || !apiKey) {
    console.error('Error: APPWRITE_PROJECT_ID and APPWRITE_API_KEY environment variables are required in .env');
    console.error('Copy .env.example to .env and configure your Appwrite admin credentials.');
    process.exit(1);
  }

  console.log(`[Appwrite Seed] Initializing client... Endpoint: ${endpoint}, Project: ${projectId}`);
  const client = new sdk.Client();
  client
    .setEndpoint(endpoint)
    .setProject(projectId)
    .setKey(apiKey);

  const users = new sdk.Users(client);
  const databases = new sdk.Databases(client);
  const storage = new sdk.Storage(client);

  // 1. Create Database if not exists
  let dbExists = false;
  try {
    await databases.get(dbId);
    dbExists = true;
    console.log(`[Appwrite Seed] Database "${dbId}" already exists.`);
  } catch (err) {
    if (err.code !== 404) throw err;
  }

  if (!dbExists) {
    console.log(`[Appwrite Seed] Creating database "${dbId}"...`);
    await databases.create(dbId, dbId);
  }

  // 2. Create Files Collection if not exists
  let colExists = false;
  try {
    await databases.getCollection(dbId, colId);
    colExists = true;
    console.log(`[Appwrite Seed] Collection "${colId}" already exists.`);
  } catch (err) {
    if (err.code !== 404) throw err;
  }

  if (!colExists) {
    console.log(`[Appwrite Seed] Creating collection "${colId}"...`);
    // Create collection with Document-level security enabled
    await databases.createCollection(
      dbId, 
      colId, 
      colId, 
      [
        sdk.Permission.read(sdk.Role.any()),  // Allow queries (document security will filter)
        sdk.Permission.write(sdk.Role.any()), // Allow write operations (document security will check)
      ], 
      true // true = document level security enabled
    );

    // Create attributes
    console.log('[Appwrite Seed] Creating collection attributes...');
    await databases.createStringAttribute(dbId, colId, 'ownerId', 50, true);
    await databases.createStringAttribute(dbId, colId, 'fileName', 255, true);
    await databases.createStringAttribute(dbId, colId, 'mimeType', 100, true);
    await databases.createIntegerAttribute(dbId, colId, 'sizeBytes', true);
    await databases.createStringAttribute(dbId, colId, 'uploadedAt', 50, true);

    // Wait for attributes to be ready
    const attrs = ['ownerId', 'fileName', 'mimeType', 'sizeBytes', 'uploadedAt'];
    for (const attr of attrs) {
      let ready = false;
      while (!ready) {
        try {
          const res = await databases.getAttribute(dbId, colId, attr);
          if (res.status === 'available') {
            ready = true;
          } else {
            console.log(`[Appwrite Seed] Waiting for attribute "${attr}" status is: ${res.status}`);
            await new Promise(r => setTimeout(r, 1000));
          }
        } catch (e) {
          await new Promise(r => setTimeout(r, 1000));
        }
      }
      console.log(`[Appwrite Seed] Attribute "${attr}" is ready.`);
    }
  }

  // 3. Create Storage Bucket if not exists
  let bucketExists = false;
  try {
    await storage.getBucket(bucketId);
    bucketExists = true;
    console.log(`[Appwrite Seed] Storage bucket "${bucketId}" already exists.`);
  } catch (err) {
    if (err.code !== 404) throw err;
  }

  if (!bucketExists) {
    console.log(`[Appwrite Seed] Creating storage bucket "${bucketId}"...`);
    await storage.createBucket(
      bucketId,
      bucketId,
      [
        sdk.Permission.read(sdk.Role.any()), 
        sdk.Permission.write(sdk.Role.any()),
      ],
      true, // fileSecurity enabled
      true, // enabled
      undefined,
      undefined,
      undefined,
      false // encryption
    );
  }

  // 4. Seed users and files
  const seedPath = path.join(__dirname, '..', 'seed-data', 'seed-data.json');
  if (!fs.existsSync(seedPath)) {
    console.error(`Seed data not found at: ${seedPath}`);
    process.exit(1);
  }

  const seedData = JSON.parse(fs.readFileSync(seedPath, 'utf8'));

  for (const u of seedData.users) {
    console.log(`\n[Appwrite Seed] Seeding user: ${u.email} (${u.id})`);
    
    // Check if user already exists
    let existingUser;
    try {
      existingUser = await users.get(u.id);
      console.log(`[Appwrite Seed] User already exists in Appwrite Auth.`);
    } catch (err) {
      if (err.code !== 404) throw err;
    }

    if (!existingUser) {
      // Create user account
      await users.create(u.id, u.email, undefined, u.password, u.profile.displayName);
      console.log(`[Appwrite Seed] Created auth account.`);
    }

    // Set user preferences for custom profile fields
    await users.updatePrefs(u.id, u.profile);
    console.log(`[Appwrite Seed] Set user profile preferences.`);

    // Seed user's files
    for (const f of u.files) {
      console.log(`[Appwrite Seed] Seeding file: ${f.fileName} (${f.sizeBytes} bytes)`);

      // Delete existing storage file to avoid duplicate ID errors
      try {
        await storage.deleteFile(bucketId, f.id);
      } catch (err) {}

      // Delete existing metadata document to avoid duplicate ID errors
      try {
        await databases.deleteDocument(dbId, colId, f.id);
      } catch (err) {}

      // Create a mock binary buffer matching sizeBytes
      const textHeader = `File name: ${f.fileName}\nFile ID: ${f.id}\nOwner: ${u.email} (${u.id})\nMimeType: ${f.mimeType}\nSize: ${f.sizeBytes} bytes\n---------------------------------\n`;
      const headerLength = Buffer.byteLength(textHeader, 'utf8');
      let fileBuffer;
      if (f.sizeBytes > headerLength) {
        const padding = Buffer.alloc(f.sizeBytes - headerLength, 'y');
        fileBuffer = Buffer.concat([Buffer.from(textHeader, 'utf8'), padding]);
      } else {
        fileBuffer = Buffer.from(textHeader, 'utf8').subarray(0, f.sizeBytes);
      }

      // Upload file to storage bucket with user permissions
      await storage.createFile(
        bucketId,
        f.id,
        sdk.InputFile.fromBuffer(fileBuffer, f.fileName),
        [
          sdk.Permission.read(sdk.Role.user(u.id)),
          sdk.Permission.write(sdk.Role.user(u.id)),
        ]
      );
      console.log(`[Appwrite Seed] Uploaded file binary to storage bucket.`);

      // Create document in databases with user permissions
      await databases.createDocument(
        dbId,
        colId,
        f.id,
        {
          ownerId: f.ownerId,
          fileName: f.fileName,
          mimeType: f.mimeType,
          sizeBytes: f.sizeBytes,
          uploadedAt: f.uploadedAt
        },
        [
          sdk.Permission.read(sdk.Role.user(u.id)),
          sdk.Permission.write(sdk.Role.user(u.id)),
        ]
      );
      console.log(`[Appwrite Seed] Inserted file metadata into database collection.`);
    }
  }

  console.log('\n[Appwrite Seed] Database seeding and infrastructure setup completed successfully!');
}

run().catch(err => {
  console.error('[Appwrite Seed] Script failed:', err);
  process.exit(1);
});
