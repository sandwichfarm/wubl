const { createServer } = require('node:http');
const { readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join, extname, sep } = require('node:path');
const { once } = require('node:events');

const types = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css', '.woff':'font/woff', '.woff2':'font/woff2', '.wasm':'application/wasm',
  '.svg':'image/svg+xml', '.png':'image/png', '.json':'application/json',
};

// No path from a request is ever opened. Only files from the packaged Vite tree are served.
async function serve(root, profile) {
  const files = new Map();
  function collect(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes:true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) collect(file);
      if (entry.isFile() && types[extname(file)]) {
        files.set('/' + file.split(sep).join('/'), readFileSync(join(root, file)));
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
    res.end(req.method === 'HEAD' ? undefined : files.get(key));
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
