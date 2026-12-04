import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const rootDir = path.resolve(process.cwd(), "app");
const integrationsDir = path.join(rootDir, "src", "integrations");
const port = Number(process.env.PORT || 4173);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function resolveAdapterPath(filename) {
  if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..")) {
    return null;
  }
  const cockpitHome = (process.env.COCKPIT_HOME || "").trim() || path.join(os.homedir(), ".pm-cockpit");
  const externalPath = path.join(cockpitHome, "adapters", filename);
  if (fs.existsSync(externalPath) && fs.statSync(externalPath).isFile()) {
    return externalPath;
  }
  const stem = filename.endsWith(".js") ? filename.slice(0, -3) : filename;
  const defaultPath = path.join(integrationsDir, `${stem}.default.js`);
  if (fs.existsSync(defaultPath) && fs.statSync(defaultPath).isFile()) {
    return defaultPath;
  }
  return null;
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  let relPath = decodeURIComponent(urlPath);
  if (relPath === "/favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (relPath.startsWith("/adapters/")) {
    const adapterFile = relPath.slice("/adapters/".length);
    const resolved = resolveAdapterPath(adapterFile);
    if (!resolved) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    fs.readFile(resolved, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(data);
    });
    return;
  }

  if (relPath === "/") relPath = "/index.html";
  if (relPath.endsWith("/")) relPath += "index.html";

  const filePath = path.normalize(path.join(rootDir, relPath));
  if (!filePath.startsWith(rootDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Static server listening on http://127.0.0.1:${port} (root: ${rootDir})`);
});
