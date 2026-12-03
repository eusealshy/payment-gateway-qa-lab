import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const SRC_DIR = path.resolve(__dirname, 'src');
const PORT = Number(process.env.PORT || 4173);

function isInsideDir(targetPath, allowedDir) {
  const rel = path.relative(allowedDir, targetPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let allowedDir = PUBLIC_DIR;
  let candidatePath;

  if (urlPath === '/' || urlPath === '/index.html') {
    candidatePath = path.resolve(PUBLIC_DIR, 'index.html');
  } else if (urlPath.startsWith('/src/')) {
    allowedDir = SRC_DIR;
    candidatePath = path.resolve(SRC_DIR, urlPath.slice('/src/'.length));
  } else {
    candidatePath = path.resolve(PUBLIC_DIR, urlPath.slice(1));
  }

  if (!isInsideDir(candidatePath, allowedDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(candidatePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(candidatePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Payment Gateway QA Lab running at http://127.0.0.1:${PORT}`);
});
