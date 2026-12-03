const http = require("http");
const fs = require("fs");
const path = require("path");
const { IncomingForm } = require("formidable");

const root = __dirname;
const localEnvPath = path.join(root, ".env.local");
if (fs.existsSync(localEnvPath)) {
  fs.readFileSync(localEnvPath, "utf8").split(/\r?\n/).forEach(line => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  });
}
const port = Number(process.env.PORT || 5500);
const contentPath = path.join(root, "content", "site.json");
const liveContentPath = path.join(root, "content", "site.local.json");
const uploadsPath = path.join(root, "uploads");

fs.mkdirSync(uploadsPath, { recursive: true });

function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 5 * 1024 * 1024) {
        reject(new Error("Request body is too large."));
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(new Error("Invalid JSON payload."));
      }
    });
  });
}

function parseCookies(req) {
  const cookies = {};
  String(req.headers.cookie || "").split(";").forEach(pair => {
    const index = pair.indexOf("=");
    if (index !== -1) cookies[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
  });
  return cookies;
}

function serveStatic(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch (error) {
    res.writeHead(400);
    res.end("Bad request");
    return;
  }

  if (pathname === "/") pathname = "/index.html";
  if (pathname.endsWith("/")) pathname += "index.html";

  const filePath = path.resolve(root, "." + pathname);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const types = {
      ".html": "text/html",
      ".css": "text/css",
      ".js": "text/javascript",
      ".json": "application/json",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".gif": "image/gif",
      ".svg": "image/svg+xml",
      ".mp4": "video/mp4",
      ".webm": "video/webm"
    };

    res.writeHead(200, {
      "Content-Type": types[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

async function handleApi(req, res, pathname) {
  if (pathname === "/api/login" && req.method === "POST") {
    const body = await readJsonBody(req);
    const username = String(body.username || "").trim();
    const password = String(body.password || "").trim();

    if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD) {
      return sendJson(res, 500, { ok: false, error: "Admin credentials are not configured. Add them to .env.local." });
    }

    if (username !== process.env.ADMIN_USERNAME || password !== process.env.ADMIN_PASSWORD) {
      return sendJson(res, 401, { ok: false, error: "Invalid username or password." });
    }

    res.setHeader("Set-Cookie", "admin_session=authenticated; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400");
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/logout" && req.method === "POST") {
    res.setHeader("Set-Cookie", "admin_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/content" && req.method === "GET") {
    const activePath = fs.existsSync(liveContentPath) ? liveContentPath : contentPath;
    try {
      return sendJson(res, 200, JSON.parse(fs.readFileSync(activePath, "utf8")));
    } catch (error) {
      return sendJson(res, 500, { ok: false, error: "Unable to read site content." });
    }
  }

  if (pathname === "/api/content" && (req.method === "PUT" || req.method === "POST")) {
    if (!parseCookies(req).admin_session) {
      return sendJson(res, 401, { ok: false, error: "Please log in again." });
    }

    try {
      const body = await readJsonBody(req);
      fs.writeFileSync(liveContentPath, JSON.stringify(body, null, 2));
      return sendJson(res, 200, { ok: true });
    } catch (error) {
      return sendJson(res, 400, { ok: false, error: error.message || "Unable to save content." });
    }
  }

  if (pathname === "/api/upload" && req.method === "POST") {
    if (!parseCookies(req).admin_session) {
      return sendJson(res, 401, { ok: false, error: "Please log in again." });
    }

    const form = new IncomingForm({
      uploadDir: uploadsPath,
      keepExtensions: true,
      multiples: false,
      maxFileSize: 25 * 1024 * 1024
    });

    form.parse(req, (error, fields, files) => {
      if (error) return sendJson(res, 400, { ok: false, error: error.message });
      const rawFile = files.file || files.image || files.video || Object.values(files)[0];
      const file = Array.isArray(rawFile) ? rawFile[0] : rawFile;
      if (!file) return sendJson(res, 400, { ok: false, error: "No file was uploaded." });

      const safeName = path.basename(file.originalFilename || file.name || "upload");
      const extension = path.extname(safeName);
      const finalName = Date.now() + "-" + Math.random().toString(36).slice(2, 8) + extension;
      const finalPath = path.join(uploadsPath, finalName);
      fs.renameSync(file.filepath || file.path, finalPath);
      return sendJson(res, 200, { ok: true, url: "/uploads/" + finalName });
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: "API route not found." });
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (pathname.startsWith("/api/")) {
    handleApi(req, res, pathname).catch(error => sendJson(res, 500, { ok: false, error: error.message }));
    return;
  }
  serveStatic(req, res);
});

server.listen(port, "127.0.0.1", () => {
  console.log("Volleyball site running at http://127.0.0.1:" + port);
});
