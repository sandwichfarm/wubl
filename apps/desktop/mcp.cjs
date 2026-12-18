// Connect an agent to the desktop studio: a local MCP endpoint (streamable HTTP, JSON responses only).
// Off until the user turns it on in the studio. It listens on 127.0.0.1 only, on a port kept in the profile so
// an agent's configuration stays valid, and every request needs the profile's bearer token. Requests that carry
// an Origin (a web page) or another Host are refused. Tool calls are relayed to the studio window, which runs
// them with the same tools as its own agent; this process never interprets them.
const { createServer } = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { once } = require('node:events');

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const MAX_BODY = 16 * 1024 * 1024;
const MAX_TOOLS = 128;
const name = /^[a-z_]{1,64}$/;

function readSecret(file, make) {
  try { const v = readFileSync(file, 'utf8').trim(); if (v) return v; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const v = make();
  writeFileSync(file, v, { mode: 0o600 });
  return v;
}

function sameToken(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Only what an MCP client needs from each tool definition, checked. */
function cleanTools(list) {
  if (!Array.isArray(list) || list.length > MAX_TOOLS) throw new Error('Invalid tool list');
  return list.map(t => {
    if (!t || !name.test(t.name) || typeof t.description !== 'string' || typeof t.inputSchema !== 'object' || !t.inputSchema) throw new Error('Invalid tool');
    return {
      name: t.name, description: t.description.slice(0, 20000), inputSchema: JSON.parse(JSON.stringify(t.inputSchema)),
      annotations: { readOnlyHint: t.readOnly === true, destructiveHint: false, openWorldHint: false },
    };
  });
}

/**
 * @param {{ profile: string, call: (name: string, input: object) => Promise<{ ok: boolean, result?: unknown, error?: string }> }} opts
 */
function mcpEndpoint({ profile, call }) {
  let server = null, port = 0, tools = [];
  const token = () => readSecret(join(profile, 'mcp-token'), () => randomBytes(32).toString('base64url'));

  async function handle(req, res, secret) {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(404);
    if (req.headers.origin !== undefined) return send(403, { error: 'Browser requests are not accepted' });
    if (req.url.split('?')[0] !== '/mcp') return send(404);
    const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!auth || !sameToken(auth[1], secret)) return send(401, { error: 'Missing or wrong token' }, { 'WWW-Authenticate': 'Bearer' });
    if (req.method !== 'POST') return send(405, undefined, { Allow: 'POST' });
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) return send(413); chunks.push(c); }
    let msg;
    try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      // Responses from the client (we never send requests to it) and anything malformed.
      return msg && msg.jsonrpc === '2.0' && msg.method === undefined ? send(202) : send(400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
    }
    if (msg.id === undefined) return send(202); // notifications
    const reply = (result) => send(200, { jsonrpc: '2.0', id: msg.id, result });
    const fail = (code, message) => send(200, { jsonrpc: '2.0', id: msg.id, error: { code, message } });
    const p = msg.params ?? {};
    switch (msg.method) {
      case 'initialize': {
        const v = VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0];
        return reply({
          protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'wubl', title: 'wubl studio', version: '0.1.0' },
          instructions: 'Tools that drive the open wubl studio: read the session, put modules on tracks, set parameters, write clips, run the transport, and write new modules (checked in quarantine before they play).',
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools });
      case 'tools/call': {
        if (typeof p.name !== 'string' || !tools.some(t => t.name === p.name)) return fail(-32602, `Unknown tool: ${p.name}`);
        const input = p.arguments ?? {};
        if (typeof input !== 'object' || Array.isArray(input)) return fail(-32602, 'arguments must be an object');
        let r;
        try { r = await call(p.name, input); } catch (e) { r = { ok: false, error: e.message || 'Studio did not answer' }; }
        // Media (a spectrogram, a render) goes as MCP image / audio content after the JSON.
        const media = r.ok && Array.isArray(r.media) ? r.media.filter((m) => m && (m.type === 'image' || m.type === 'audio') && typeof m.data === 'string').map((m) => ({ type: m.type, data: m.data, mimeType: m.mime })) : [];
        return reply({ content: [{ type: 'text', text: JSON.stringify(r.ok ? r.result : { error: r.error }) }, ...media], isError: !r.ok });
      }
      default: return fail(-32601, `Method not found: ${msg.method}`);
    }
  }

  return {
    get running() { return server !== null; },
    /** Start (or update the tools of) the endpoint. Returns where an agent connects. */
    async start(list) {
      tools = cleanTools(list);
      const secret = token();
      if (!server) {
        const portFile = join(profile, 'mcp-port');
        let want = 0;
        try { want = Number(readFileSync(portFile, 'utf8')); if (!Number.isInteger(want) || want < 1024 || want > 65535) want = 0; } catch { /* first run */ }
        const s = createServer((req, res) => { handle(req, res, secret).catch(() => { if (!res.headersSent) { res.writeHead(500); res.end(); } }); });
        s.listen(want, '127.0.0.1');
        try { await once(s, 'listening'); } catch (e) {
          if (e.code !== 'EADDRINUSE' || !want) throw e;
          s.listen(0, '127.0.0.1'); await once(s, 'listening');
        }
        port = s.address().port;
        writeFileSync(portFile, String(port), { mode: 0o600 });
        server = s;
      }
      return { url: `http://127.0.0.1:${port}/mcp`, token: secret };
    },
    stop() { server?.close(); server?.closeAllConnections(); server = null; },
  };
}

module.exports = { mcpEndpoint };
