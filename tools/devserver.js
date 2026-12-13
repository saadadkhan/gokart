// Local server: the game + the multiplayer signalling API (in-memory), like Vercel will serve it.
//   node tools/devserver.js [port]     -> http://localhost:8080  (other devices on your Wi-Fi: http://<this Mac's IP>:8080)
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), signal = require('../api/signal.js'), log = require('../api/log.js'), port = +process.argv[2] || 8080;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.css': 'text/css', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/signal' || u.pathname === '/api/log') {
    let body = ''; req.on('data', c => body += c);
    req.on('end', () => { req.query = Object.fromEntries(u.searchParams); req.body = body ? JSON.parse(body) : {}; (u.pathname === '/api/log' ? log : signal)(req, res); });
    return;
  }
  const f = path.join(root, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
  if (!f.startsWith(root + path.sep) || f.includes(`${path.sep}.`)) { res.statusCode = 403; return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(f)] ?? 'application/octet-stream'); res.end(data);
  });
}).listen(port, () => console.log(`kart sim: http://localhost:${port}`));
