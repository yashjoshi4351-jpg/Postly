import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const BACKEND_ORIGIN = (process.env.POSTLY_BACKEND || 'http://127.0.0.1:8000').replace(/\/+$/, '');

const PROXY_EXACT_OR_PREFIX = ['/api/', '/posts', '/token', '/me', '/media/', '/static/'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function shouldProxy(urlPath) {
  return PROXY_EXACT_OR_PREFIX.some((prefix) => {
    if (prefix.endsWith('/')) {
      return urlPath.startsWith(prefix);
    }
    return urlPath === prefix || urlPath.startsWith(`${prefix}/`);
  });
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function proxyRequest(req, res) {
  const targetUrl = `${BACKEND_ORIGIN}${req.url}`;
  const headers = {};
  for (const key of ['content-type', 'authorization', 'accept']) {
    if (req.headers[key]) {
      headers[key] = req.headers[key];
    }
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? await readRequestBody(req) : undefined;

  try {
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: hasBody && body.length > 0 ? body : undefined,
    });

    const outHeaders = {};
    const contentType = upstream.headers.get('content-type');
    if (contentType) {
      outHeaders['Content-Type'] = contentType;
    }

    if (upstream.status === 204) {
      res.writeHead(204, outHeaders);
      res.end();
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    outHeaders['Content-Length'] = String(buffer.length);
    res.writeHead(upstream.status, outHeaders);
    res.end(buffer);
  } catch {
    const payload = Buffer.from(
      JSON.stringify({ detail: 'Backend server is not reachable. Start FastAPI on port 8000.' }),
      'utf8'
    );
    res.writeHead(502, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(payload.length),
    });
    res.end(payload);
  }
}

async function serveStatic(req, res, urlPath) {
  let relPath = urlPath === '/' || urlPath === '/reset-password' ? '/index.html' : urlPath;
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const resolvedPath = path.resolve(__dirname, `.${relPath}`);
  if (!resolvedPath.startsWith(__dirname + path.sep) && resolvedPath !== path.join(__dirname, 'index.html')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = await fs.readFile(resolvedPath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(data.length),
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (shouldProxy(urlPath)) {
    await proxyRequest(req, res);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }
  await serveStatic(req, res, urlPath);
});

server.listen(PORT, HOST, () => {
  console.log(`Postly frontend dev server running at http://${HOST}:${PORT}`);
  console.log(`Proxying API requests to ${BACKEND_ORIGIN}`);
});
