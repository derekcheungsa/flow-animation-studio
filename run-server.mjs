import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeRequest, sendNodeResponse } from "srvx/node";
import server from "./dist/server/server.js";
import { renderVideoToBuffer } from "./dist/export-server.js";
import { renderImageVideoToBuffer } from "./dist/image-export-server.js";

const PORT = parseInt(process.env.PORT || "3000", 10);
const __dirname = fileURLToPath(new URL(".", import.meta.url));
const STATIC_DIR = resolve(__dirname, "dist", "client");

const MIME = {
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");

    // Server-side image diagram video export
    if (req.method === "POST" && url.pathname === "/api/export-image-video") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      try {
        const mp4 = await renderImageVideoToBuffer(body);
        res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": mp4.length });
        res.end(mp4);
      } catch (err) {
        console.error("image export error", err);
        res.writeHead(500);
        res.end("Export failed");
      }
      return;
    }

    // Server-side video export
    if (req.method === "POST" && url.pathname === "/api/export-video") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { chart, width, height } = JSON.parse(Buffer.concat(chunks).toString());
      try {
        const mp4 = await renderVideoToBuffer(chart, width, height);
        res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": mp4.length });
        res.end(mp4);
      } catch (err) {
        console.error("export error", err);
        res.writeHead(500);
        res.end("Export failed");
      }
      return;
    }

    const filePath = resolve(STATIC_DIR, "." + url.pathname);

    // Path-traversal guard
    if (filePath.startsWith(STATIC_DIR)) {
      try {
        const data = await readFile(filePath);
        const mime = MIME[extname(filePath)] ?? "application/octet-stream";
        res.writeHead(200, {
          "Content-Type": mime,
          "Cache-Control": "public, max-age=31536000, immutable",
        });
        res.end(data);
        return;
      } catch {
        // Not a static file — fall through to SSR
      }
    }

    const webReq = new NodeRequest({ req, res });
    const webRes = await server.fetch(webReq);
    await sendNodeResponse(res, webRes);
  } catch (err) {
    console.error(err);
    res.writeHead(500);
    res.end("Internal Server Error");
  }
}).listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on port ${PORT}`);
});
