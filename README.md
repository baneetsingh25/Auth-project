# Auth & File Access System (Dual Backends: Custom vs. Appwrite)

This repository contains two separate implementations of a secure Login, Registration, Logout, Profile, and File Access system:
1. **Custom Backend**: Built with Node.js, Express, and PostgreSQL, using JWT authentication.
2. **Managed Backend**: Built with Appwrite (Auth, Database, Storage), using the Appwrite Web SDK.

Both implementations integrate seamlessly with the provided testing client (`index.html`) using a toggleable interface.

**GitHub Repository Link:** (https://github.com/baneetsingh25/Auth-project.git)


---


## Workspace Structure
- [`frontend/`](authproject/frontend/) - Contains the testing client (`index.html`), mock API (`mock-api.js`), and the Appwrite adapter (`appwrite-adapter.js`).
- [`custom-backend/`](authproject/custom-backend/) - Contains the Express/PostgreSQL source code, schemas, and local seeding script.
- [`appwrite-backend/`](authproject/appwrite-backend/) - Contains the Appwrite database setup and administrative seeding script.
- [`seed-data/`](authproject/seed-data/) - Holds the common sample data (`seed-data.json`) used for seeding both databases.

---

## 1. Architectural & Security Design Decisions

### JWT vs. Session-Based Authentication
* **Custom Backend (JWT-based)**: We chose **JSON Web Tokens (JWT)** for our custom backend because they are stateless, client-manageable, and standard for RESTful architectures. The token is sent in the `Authorization: Bearer <token>` header, making it easy to store in the client DOM (matching the UI's design). To meet the strict server-side logout requirements, we created a database blocklist table that tracks revoked tokens.
* **Appwrite Backend (Session-based)**: Appwrite uses stateful, server-managed sessions. When a user logs in, the Web SDK initiates a session and sets an `HttpOnly` secure cookie. This offers stronger protection against XSS (Cross-Site Scripting) since the token is inaccessible to client-side scripts.

### Logout Implementation Under the Hood
* **Custom Backend**: When a user clicks logout, a `POST /logout` request is sent. The server extracts the token, decodes its expiration time, and inserts it into the `invalidated_tokens` table. In subsequent requests, the verification middleware checks this blocklist. A background interval runs every hour to delete expired tokens from the blocklist to prevent table bloat.
* **Appwrite Backend**: The client adapter calls `account.deleteSession('current')`. The Appwrite server instantly deletes the session record from the database and instructs the browser to delete the session cookies.

### User Data Isolation
* **Custom Backend**:
  * **Zero Client-Side Trust**: All user actions (`GET /me`, `GET /files`, `GET /files/:id`) are identified by the user ID stored inside the signed, tamper-proof JWT.
  * **Explicit Ownership Verification**: When a user queries `GET /files/:id`, the query retrieves the file from PostgreSQL. If the file is missing, it returns `404 Not Found`. If the file belongs to another user, it returns `403 Forbidden` rather than a 404, strictly satisfying the requirement of differentiating between nonexistent and unauthorized files.
* **Appwrite Backend**:
  * **Server-Side Document Security**: We configured both the `files` collection and the `user-files` storage bucket to use **Document Security** (Document-Level Permissions).
  * **Role-Based Access Control**: During seeding, each file and document is created with explicit permissions: `read("user:<userId>")` and `write("user:<userId>")`. Appwrite's internal API engine rejects any read/write request for documents not owned by the active session. The client adapter also validates the owner ID and returns `403 Forbidden` if a mismatch is found.

### Appwrite: Managed vs. Custom Configurations
* **Handled Automatically by Appwrite**:
  * Secure password hashing using Argon2/Bcrypt.
  * User accounts lifecycle and email/password session verification.
  * Cookie management, security headers, and brute force/rate limiting protection.
  * Storage binary file hosting, MIME detection, and chunked uploads.
* **Configured Customly**:
  * Database schema setup (`files` collection and collection attributes).
  * Enable Document Security on database collections and storage buckets.
  * User profile attributes stored and fetched from User Preferences (`prefs`).
  * Admin seeding script using Node.js SDK to create database tables, seed records, and upload files.

### Future Improvements
1. **HttpOnly Cookie Storage**: In the custom backend, store the JWT in an `HttpOnly`, `Secure` cookie rather than the browser DOM to mitigate XSS vulnerabilities.
2. **Redis-based Blocklist**: Use Redis for the token blocklist instead of PostgreSQL to reduce database overhead during session verification.
3. **JWT Refresh Tokens**: Implement short-lived access tokens (e.g., 10 mins) paired with longer-lived refresh tokens to limit the lifespan of a stolen token.

---

## 2. Setup & Execution Instructions

### Prerequisites
* **Node.js** (v16 or higher)
* **PostgreSQL** running locally
* **Appwrite Cloud** or local instance (for the Appwrite backend)

---

### Setup A: Custom Backend (Node/PostgreSQL)

1. Open a terminal and navigate to the `custom-backend` directory:
   ```bash
   cd custom-backend
   ```
2. Install the backend dependencies:
   ```bash
   npm install
   ```
3. Configure the Database connection:
   * Copy `.env.example` to `.env`.
   * Open `.env` and fill in your PostgreSQL credentials (`DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_PORT`).
   * Create the database in PostgreSQL if it doesn't already exist (e.g., `CREATE DATABASE auth_project;`).
4. Seed the Database:
   * Run the seed script to run migrations, create tables, and populate Alice, Bob, and Carol accounts and files:
     ```bash
     npm run seed
     ```
5. Start the backend server:
   ```bash
   npm start
   ```
   The backend will run on `http://localhost:3000`.

---

### Setup B: Appwrite Backend

1. Navigate to the `appwrite-backend` directory:
   ```bash
   cd appwrite-backend
   ```
2. Install the Appwrite Node SDK:
   ```bash
   npm install
   ```
3. Configure Appwrite Admin credentials:
   * Copy `.env.example` to `.env`.
   * Log into your Appwrite Console, create a new project, and go to **API Keys** to generate an Admin Key with permissions (`users.read`, `users.write`, `databases.read`, `databases.write`, `collections.read`, `collections.write`, `attributes.read`, `attributes.write`, `documents.read`, `documents.write`, `buckets.read`, `buckets.write`, `files.read`, `files.write`).
   * Add your `APPWRITE_PROJECT_ID` and `APPWRITE_API_KEY` to the `.env` file.
4. Run the administrative seed script:
   * This script will programmatically set up your Database, create the `files` collection with attributes, create the storage bucket `user-files`, register the users, and upload the seeded files:
     ```bash
     npm run seed
     ```
5. Note the generated IDs and enter them in the testing client UI (`index.html`) when running in "Appwrite" mode.

---

### Setup C: Running the Frontend Client

1. Open `frontend/index.html` directly in a browser or serve it using any local server (e.g. `npx serve frontend` or VS Code Live Server).
2. To test:
   * **Mock Mode**: Select "Mock" and click the quick-fill users.
   * **Custom Mode**: Select "Custom REST backend", input your Base URL (`http://localhost:3000`), make sure your custom server is running, and test the routes.
   * **Appwrite Mode**: Select "Appwrite", configure your Endpoint, Project ID, Database ID, Files collection ID, and Storage bucket ID, then perform register, login, profile queries, and downloads.
