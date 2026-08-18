// appwrite-adapter.js
/**
 * appwrite-adapter.js
 * -------------------
 * Intercepts window.fetch calls when the "Appwrite" backend mode is selected in index.html,
 * translating API calls directly into Appwrite Web SDK operations.
 */
(function () {
  // We'll declare global variables for Appwrite services that will be initialized dynamically
  let sdk, account, databases, storage;

  function initAppwrite() {
    const endpoint = document.getElementById('awEndpoint').value.trim();
    const projectId = document.getElementById('awProjectId').value.trim();

    if (!endpoint || !projectId || projectId === 'YOUR_PROJECT_ID') {
      throw new Error("Please configure a valid Appwrite Endpoint and Project ID in the settings form.");
    }

    // Reuse existing client or re-instantiate if details changed
    if (!sdk || sdk.config.endpoint !== endpoint || sdk.config.project !== projectId) {
      sdk = new Appwrite.Client();
      sdk.setEndpoint(endpoint).setProject(projectId);
      account = new Appwrite.Account(sdk);
      databases = new Appwrite.Databases(sdk);
      storage = new Appwrite.Storage(sdk);
    }
  }

  // --- Helpers ---

  function json(status, body) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  function errorResponse(err) {
    console.error("[Appwrite Adapter Error]", err);
    const status = err.code || 500;
    const msg = err.message || "Internal Appwrite adapter error";
    return json(status, { error: msg });
  }

  // --- Route Handlers ---

  async function handleRegister(req) {
    const { email, password } = await req.json();
    if (!email || !password) return json(400, { error: "email and password are required" });

    try {
      initAppwrite();
      // 1. Create the Appwrite user account
      const userId = 'usr_' + Math.random().toString(36).slice(2, 8); // match usr_xxx style or use unique ID
      const user = await account.create(userId, email, password);

      // 2. Log in temporarily to set profile metadata in Preferences
      await account.createEmailPasswordSession(email, password);
      
      const displayName = email.split("@")[0];
      const profile = {
        fullName: "",
        displayName: displayName,
        bio: "",
        createdAt: new Date().toISOString(),
        role: "user"
      };
      
      await account.updatePrefs(profile);

      // 3. Log out immediately to keep the user in the logged-out state
      await account.deleteSession('current');

      return json(201, { id: user.$id, email: user.email });
    } catch (err) {
      return errorResponse(err);
    }
  }

  async function handleLogin(req) {
    const { email, password } = await req.json();
    const GENERIC_ERROR = "Invalid email or password";

    if (!email || !password) return json(400, { error: "email and password are required" });

    try {
      initAppwrite();
      // Create session in Appwrite (natively sets HttpOnly/secure session cookies in the browser)
      const session = await account.createEmailPasswordSession(email, password);
      const user = await account.get();

      // Return a dummy session token so the index.html GUI displays it
      return json(200, {
        token: "appwrite-session-active." + session.$id,
        user: { id: user.$id, email: user.email }
      });
    } catch (err) {
      // Failed login attempts - enforce generic message
      console.warn("[Appwrite Login Failure]", err);
      // Appwrite returns standard error codes: 401 for unauthorized, 429 for rate limit
      if (err.code === 429) {
        return json(429, { error: "Too many failed attempts. Try again in a bit." });
      }
      return json(401, { error: GENERIC_ERROR });
    }
  }

  async function handleLogout() {
    try {
      initAppwrite();
      await account.deleteSession('current');
      return json(200, { message: "Logged out" });
    } catch (err) {
      return errorResponse(err);
    }
  }

  async function handleMe() {
    try {
      initAppwrite();
      const user = await account.get();
      const prefs = await account.getPrefs();
      return json(200, {
        id: user.$id,
        email: user.email,
        profile: {
          fullName: prefs.fullName || "",
          displayName: prefs.displayName || user.email.split("@")[0],
          bio: prefs.bio || "",
          createdAt: prefs.createdAt || user.$createdAt,
          role: prefs.role || "user"
        }
      });
    } catch (err) {
      return errorResponse(err);
    }
  }

  async function handleFiles() {
    try {
      initAppwrite();
      const dbId = document.getElementById('awDatabaseId').value.trim();
      const colId = document.getElementById('awFilesCollectionId').value.trim();
      const currentUser = await account.get();

      // Query database for metadata documents matching the current user's ownerId
      const response = await databases.listDocuments(dbId, colId, [
        Appwrite.Query.equal("ownerId", currentUser.$id)
      ]);

      const files = response.documents.map(doc => ({
        id: doc.$id,
        ownerId: doc.ownerId,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        uploadedAt: doc.uploadedAt
      }));

      return json(200, { files });
    } catch (err) {
      return errorResponse(err);
    }
  }

  async function handleFileById(fileId) {
    try {
      initAppwrite();
      const dbId = document.getElementById('awDatabaseId').value.trim();
      const colId = document.getElementById('awFilesCollectionId').value.trim();
      const currentUser = await account.get();

      let doc;
      try {
        doc = await databases.getDocument(dbId, colId, fileId);
      } catch (err) {
        if (err.code === 404) {
          return json(404, { error: "File not found" });
        }
        throw err;
      }

      // Check user data isolation ownership (403 vs 404)
      if (doc.ownerId !== currentUser.$id) {
        return json(403, { error: "You do not have access to this file" });
      }

      return json(200, {
        file: {
          id: doc.$id,
          ownerId: doc.ownerId,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          sizeBytes: doc.sizeBytes,
          uploadedAt: doc.uploadedAt
        }
      });
    } catch (err) {
      return errorResponse(err);
    }
  }

  async function handleFileDownload(fileId) {
    try {
      initAppwrite();
      const dbId = document.getElementById('awDatabaseId').value.trim();
      const colId = document.getElementById('awFilesCollectionId').value.trim();
      const bucketId = document.getElementById('awBucketId').value.trim();
      const currentUser = await account.get();

      let doc;
      try {
        doc = await databases.getDocument(dbId, colId, fileId);
      } catch (err) {
        if (err.code === 404) return new Response("File not found", { status: 404 });
        throw err;
      }

      // Enforce isolation
      if (doc.ownerId !== currentUser.$id) {
        return new Response("Forbidden", { status: 403 });
      }

      // Retrieve direct file download URL from Appwrite Storage
      const fileUrl = storage.getFileDownload(bucketId, fileId);

      // Fetch the binary file from Appwrite Storage and stream it back
      const res = await fetch(fileUrl);
      if (!res.ok) {
        throw new Error(`Failed to fetch file from Appwrite Storage: ${res.statusText}`);
      }
      
      const blob = await res.blob();
      return new Response(blob, {
        status: 200,
        headers: {
          "Content-Type": doc.mimeType,
          "Content-Length": doc.sizeBytes
        }
      });
    } catch (err) {
      console.error("[Appwrite Download Error]", err);
      const status = err.code || 500;
      return new Response(err.message || "Download error", { status });
    }
  }

  // --- Intercept Fetch Calls ---

  const realFetch = window.fetch.bind(window);

  window.fetch = async function (input, init) {
    const backendMode = document.querySelector('input[name="backendMode"]:checked');
    const isAppwrite = backendMode && backendMode.value === 'appwrite';

    // Fall back to actual fetch (or mock-api) if Appwrite mode is not selected
    if (!isAppwrite) return realFetch(input, init);

    const url = typeof input === "string" ? input : input.url;
    const { pathname } = new URL(url, window.location.href);
    const req = new Request(url, init);

    // Simulate minor network latency for realistic feel
    await new Promise((r) => setTimeout(r, 100));

    try {
      if (pathname === "/register" && req.method === "POST") return handleRegister(req);
      if (pathname === "/login" && req.method === "POST") return handleLogin(req);
      if (pathname === "/logout" && req.method === "POST") return handleLogout();
      if (pathname === "/me" && req.method === "GET") return handleMe();
      if (pathname === "/files" && req.method === "GET") return handleFiles();

      let m = pathname.match(/^\/files\/([^/]+)\/download$/);
      if (m && req.method === "GET") return handleFileDownload(m[1]);

      m = pathname.match(/^\/files\/([^/]+)$/);
      if (m && req.method === "GET") return handleFileById(m[1]);

      return json(404, { error: "Route not implemented in Appwrite adapter: " + req.method + " " + pathname });
    } catch (err) {
      console.error("[Appwrite Fetch Handler Error]", err);
      return json(500, { error: err.message || "Appwrite adapter handler crashed" });
    }
  };

  console.info("[appwrite-adapter] ready — check the 'Appwrite' backend mode in index.html to enable it");
})();
