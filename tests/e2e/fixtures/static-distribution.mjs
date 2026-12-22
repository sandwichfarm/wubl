import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative, sep } from 'node:path';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

// Each run mounts the build at exactly one prefix. A root-relative asset in the
// /app/ build must fail, even though a separate run also checks the site root.
function manifest(dir, base) {
  const files = new Map();
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const url = base + relative(dir, path).split(sep).join('/');
    const type = types[extname(path)] ?? 'application/octet-stream';
    const bytes = readFileSync(path);
    const module = type === 'application/wasm' ? new WebAssembly.Module(bytes) : null;
    if (module && entry.name.includes('_bg-') && process.env.WUBL_WASM_NAMES !== '1') {
      assert.equal(WebAssembly.Module.customSections(module, 'name').length, 0, url);
    }
    const symbols = module ? WebAssembly.Module.exports(module) : [];
    files.set(url, { type, bytes, symbols });
  }
  assert.ok(files.has(base + 'index.html'), 'Build the studio first');
  files.set(base, files.get(base + 'index.html'));
  return files;
}

export async function distribution(dir, base) {
  const files = manifest(dir, base);
  const denied = [];
  const served = new Set();
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    // A proxied GET uses absolute form. Accept only the exact loopback origin.
    const path = req.url.startsWith(origin + '/') ? req.url.slice(origin.length) : req.url;
    const file = files.get(path);
    if (req.method !== 'GET' || req.headers.host !== host || !file) {
      denied.push(req.method + ' ' + req.url);
      res.writeHead(404).end();
      return;
    }
    served.add(path);
    res.writeHead(200, { 'Content-Type': file.type, 'X-Content-Type-Options': 'nosniff' });
    res.end(file.bytes);
  });
  for (const event of ['connect', 'upgrade']) {
    server.on(event, (req, socket) => {
      denied.push(event + ' ' + req.url);
      socket.destroy();
    });
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;
  return {
    url: origin + base, denied, served,
    get requests() { return requests; },
    // Use this same rejecting listener as a dead end for other destinations,
    // including worker sockets that Playwright's page routes may not see.
    proxy: { server: origin },
    modules: [...files].filter(([, file]) => file.symbols.length).map(([url, file]) => ({
      url, exports: file.symbols.map(s => s.name),
    })),
    async fence(context) {
      await context.routeWebSocket(/.*/, ws => {
        denied.push('socket ' + ws.url());
        return ws.close();
      });
      await context.route(/.*/, route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
        if (request.method() === 'GET' && url.origin === origin && !url.search && files.has(url.pathname)) {
          return route.continue();
        }
        denied.push(request.method() + ' ' + url.href);
        return route.abort();
      });
      context.on('page', page => page.on('websocket', ws => denied.push('socket ' + ws.url())));
    },
    async verifyWasm() {
      const urls = [...served].filter(url => url.endsWith('.wasm'));
      for (const url of urls) {
        const response = await fetch(origin + url);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'application/wasm');
        const body = Buffer.from(await response.arrayBuffer());
        assert.ok(WebAssembly.validate(body) && body.equals(files.get(url).bytes), url);
      }
      return urls;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
