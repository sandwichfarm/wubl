const { createServer } = require('node:http');
const { constants, lstatSync, promises, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join, dirname, extname, sep } = require('node:path');
const { once } = require('node:events');

const types = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css', '.woff':'font/woff', '.woff2':'font/woff2', '.wasm':'application/wasm',
  '.svg':'image/svg+xml', '.png':'image/png', '.json':'application/json',
};

// Archived modules can be several MB. Index their identity with the build,
// then read only the requested chunks without retaining a second asset cache.
const exactTime = { bigint:true };
function unchanged(indexed, current) {
  return current.isFile() && indexed.dev === current.dev && indexed.ino === current.ino
    && indexed.size === current.size && indexed.mtimeNs === current.mtimeNs && indexed.ctimeNs === current.ctimeNs;
}

async function archive({ path, indexed }, head) {
  if (!(await promises.lstat(dirname(path))).isDirectory() ||
      !unchanged(indexed, await promises.lstat(path, exactTime))) return;
  if (head) return true;
  const file = await promises.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!unchanged(indexed, await file.stat(exactTime))) return;
    const bytes = await file.readFile();
    if (BigInt(bytes.length) === indexed.size && unchanged(indexed, await file.stat(exactTime))) return bytes;
  } finally { await file.close(); }
}

async function sendArchive(asset, req, res) {
  try {
    const head = req.method === 'HEAD';
    const bytes = await archive(asset, head);
    if (bytes) return res.end(head ? undefined : bytes);
  } catch {
    // Missing, replaced and unreadable packaged assets are all unavailable.
  }
  res.writeHead(404).end();
}

// No path from a request is ever opened. Only files from the packaged Vite tree are served.
async function serve(root, profile) {
  const files = new Map();
  function collect(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes:true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) collect(file);
      if (entry.isFile() && types[extname(file)]) {
        const key = '/' + file.split(sep).join('/');
        const path = join(root, file);
        const lazy = /^\/assets\/history-[^/]+\.js$/.test(key);
        files.set(key, lazy ? { path, indexed:lstatSync(path, exactTime) } : readFileSync(path));
      }
    }
  }
  collect('');
  if (!files.has('/index.html')) throw new Error('Missing wubl studio build');
  const portFile = join(profile, 'studio-port');
  let port = 0;
  try {
    port = Number(readFileSync(portFile, 'utf8'));
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid saved studio port');
  } catch (e) { if (e.code !== 'ENOENT') throw e; }

  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    const key = path === '/' ? '/index.html' : path;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.host !== '127.0.0.1:' + port || !['GET','HEAD'].includes(req.method) || !files.has(key)) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Content-Type', types[extname(key)]);
    const asset = files.get(key);
    if (Buffer.isBuffer(asset)) res.end(req.method === 'HEAD' ? undefined : asset);
    else void sendArchive(asset, req, res);
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  if (!port) {
    port = server.address().port;
    try { writeFileSync(portFile, String(port), { flag:'wx', mode:0o600 }); }
    catch (e) { server.close(); throw e; }
  }
  return { origin:'http://127.0.0.1:' + port, close() { server.close(); server.closeAllConnections(); } };
}

module.exports = { serve };
