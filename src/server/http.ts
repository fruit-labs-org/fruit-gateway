// The web server: UI, admin API, the /mcp endpoint for agents, and OAuth callbacks.
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Hub } from '../core/hub.js';
import { clientMetadata } from '../core/oauth.js';
import { Locked, type Agent, type Store } from '../core/store.js';
import { VERSION } from '../core/upstream.js';
import { AgentAuth, OAuthFail } from './agents-oauth.js';
import { Api, Fail } from './api.js';

export interface ServeOptions { store: Store; host: string; port: number; publicUrl?: string; trustProxy?: boolean; setupCode: string; uiDir: string }
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SAFE = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': CSP, 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin' };
export const isLoopback = (h: string) => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(h);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function read(req: IncomingMessage, max: number): Promise<string> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Fail(413, 'That is too large'); parts.push(c); }
  return Buffer.concat(parts).toString('utf8');
}

export async function serve(o: ServeOptions): Promise<{ http: HttpServer; hub: Hub; api: Api; url: string; close(): Promise<void> }> {
  const local = isLoopback(o.host) && !o.publicUrl;
  let port = o.port;
  const base = () => o.publicUrl ?? `http://127.0.0.1:${port}`;
  const hub = new Hub(o.store, base, o.publicUrl);
  const agentAuth = new AgentAuth(o.store, base);
  const api = new Api(o.store, hub, agentAuth, { local, base, setupCode: o.setupCode });

  const files = new Map<string, Buffer>();
  const walk = (d: string, pre: string) => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(join(d, f.name), `${pre}${f.name}/`) : files.set(pre + f.name, readFileSync(join(d, f.name))); };
  if (existsSync(o.uiDir)) walk(o.uiDir, '/');

  const touched = new Map<string, number>();
  const mcp = createMcpHandler((ctx) => hub.server(ctx.authInfo!.extra!.agent as Agent), { onerror: () => {}, logger: { debug() {}, info() {}, warn() {}, error() {} } as any, maxRequestBodySize: 16 * 1024 * 1024 });
  hub.onChange(() => { mcp.notify.toolsChanged(); mcp.notify.resourcesChanged(); mcp.notify.promptsChanged(); });

  const hosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, ...(o.publicUrl ? [new URL(o.publicUrl).host] : [])]);
  const origins = () => new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`, ...(o.publicUrl ? [new URL(o.publicUrl).origin] : [])]);
  const cookie = `fruit_gateway_${local ? 'local' : 'web'}`;

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Only our own addresses: stops other websites from reaching a local gateway through DNS tricks.
    if (!hosts().has(req.headers.host ?? '')) return send(res, 421, { error: 'Unknown host' });
    const origin = req.headers.origin;
    const url = new URL(req.url ?? '/', base());
    const path = url.pathname;
    const own = !origin || origins().has(origin);

    if (path === '/health') return send(res, 200, { app: 'fruit-gateway', version: VERSION, ready: o.store.ready, unlocked: o.store.unlocked });

    if (path === '/mcp' || path === '/mcp/') {
      if (!own) return send(res, 403, { error: 'Origin not allowed' });
      const agent = agentAuth.who(req.headers.authorization);
      if (!agent) return send(res, 401, { error: 'invalid_token', error_description: 'Unknown or missing agent key' }, { 'WWW-Authenticate': `Bearer ${req.headers.authorization ? 'error="invalid_token", ' : ''}resource_metadata="${base()}/.well-known/oauth-protected-resource/mcp", scope="mcp"` });
      if ((touched.get(agent.id) ?? 0) < Date.now() - 30e3) { touched.set(agent.id, Date.now()); o.store.touchAgent(agent.id); }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (k !== 'authorization' && k !== 'cookie' && v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const gone = new AbortController();
      res.on('close', () => gone.abort());
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req);
      const r = await mcp.fetch(new Request(url, { method: req.method, headers, body, duplex: 'half', signal: gone.signal } as any), { authInfo: { token: '', clientId: agent.id, scopes: [], extra: { agent } } });
      res.writeHead(r.status, { ...Object.fromEntries(r.headers), 'X-Accel-Buffering': 'no' });
      if (r.body) await pipeline(Readable.fromWeb(r.body as any), res).catch(() => {});
      else res.end();
      return;
    }

    if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') return send(res, 200, agentAuth.resourceMeta());
    if (path === '/.well-known/oauth-authorization-server') return send(res, 200, agentAuth.serverMeta());
    if (path === '/oauth/client.json' && o.publicUrl) return send(res, 200, { client_id: `${o.publicUrl}/oauth/client.json`, ...clientMetadata(hub.oauth.redirect) });
    if (path === '/oauth/register' || path === '/oauth/token') {
      if (req.method !== 'POST') return send(res, 405, { error: 'invalid_request' });
      if (path.endsWith('register') && (!own || !/^application\/json\b/i.test(req.headers['content-type'] ?? ''))) return send(res, own ? 415 : 403, { error: 'invalid_request' });
      const text = await read(req, 64 * 1024);
      return send(res, path.endsWith('register') ? 201 : 200, path.endsWith('register') ? agentAuth.register(JSON.parse(text || '{}')) : agentAuth.token(new URLSearchParams(text)));
    }
    if (path === '/oauth/authorize') {
      if (!o.store.ready) return page(res, 400, 'Not set up yet', 'Finish the first setup in Fruit Gateway, then try again.');
      try { res.writeHead(302, { ...SAFE, Location: agentAuth.authorize(url.searchParams), 'Cache-Control': 'no-store' }).end(); }
      catch (e) { if (!(e instanceof OAuthFail)) throw e; page(res, e.status, 'This sign-in cannot continue', e.message); }
      return;
    }
    if (path === '/oauth/callback') {
      try {
        const id = await hub.oauth.finish(url.searchParams);
        hub.up(id).restart().catch(() => {});
        return page(res, 200, `${o.store.connection(id)?.label ?? 'Your account'} is connected`, 'You can close this tab and go back to Fruit Gateway.');
      } catch (e) { return page(res, 400, 'Sign-in did not finish', e instanceof Locked ? 'Unlock Fruit Gateway first, then try again.' : hub.clean(String((e as Error).message)).slice(0, 300)); }
    }

    if (path.startsWith('/api/')) {
      const write = req.method !== 'GET';
      if (!own || (write && req.headers['x-fruit-gateway'] !== '1')) return send(res, 403, { error: 'Request not allowed' });
      const session = new RegExp(`(?:^|; )${cookie}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1];
      let body: any = {};
      if (write) { const t = await read(req, 30 * 1024 * 1024); try { body = t ? JSON.parse(t) : {}; } catch { throw new Fail(400, 'Bad request'); } if (!body || typeof body !== 'object') throw new Fail(400, 'Bad request'); }
      const extra: Record<string, string> = {};
      const out = await api.handle({
        method: req.method!, path: path.slice(5).split('/').filter(Boolean), query: url.searchParams, body, ip: visitor(req), session, signedIn: api.valid(session),
        setCookie: (id) => (extra['Set-Cookie'] = `${cookie}=${id ?? ''}; Path=/; HttpOnly; SameSite=Lax${o.publicUrl?.startsWith('https:') ? '; Secure' : ''}; Max-Age=${id ? 30 * 86400 : 0}`),
      });
      return send(res, 200, out ?? {}, extra);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Not allowed' });
    const f = files.has(path) ? path : '/index.html';
    const data = files.get(f);
    if (!data || (f === '/index.html' && path !== '/' && path !== '/index.html')) return page(res, 404, 'Page not found', 'Go back to the start page.');
    res.writeHead(200, { ...SAFE, 'Content-Type': TYPES[f.split('.').pop()!] ?? 'application/octet-stream', 'Cache-Control': f.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' }).end(req.method === 'HEAD' ? undefined : data);
  }

  // Only the last address is written by our own proxy; anything before it can be made up by the visitor.
  function visitor(req: IncomingMessage) {
    const x = o.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()!.trim() : '';
    return x || (req.socket.remoteAddress ?? '');
  }
  function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
    if (res.headersSent) return void res.end();
    res.writeHead(status, { ...SAFE, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }).end(JSON.stringify(body));
  }
  function page(res: ServerResponse, status: number, title: string, text: string) {
    res.writeHead(status, { ...SAFE, 'Content-Type': TYPES.html, 'Cache-Control': 'no-store' }).end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="icon" href="/favicon.svg"><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.55 "DM Sans",system-ui,sans-serif;background:light-dark(#F3F3F6,#0B0B0D);color:light-dark(#1C1C1F,#F5F5F7)}main{background:light-dark(#fff,#1C1C1F);border-radius:30px;padding:40px;max-width:380px;margin:20px;text-align:center}img{width:56px}h1{font-size:22px;line-height:1.2;margin:16px 0 8px}p{margin:0 0 20px;color:light-dark(#5E5E66,#AEAEB4)}a{color:light-dark(#0057E0,#7DB2FF)}</style><main><img src="/favicon.svg" alt=""><h1>${esc(title)}</h1><p>${esc(text)}</p><a href="/">Open Fruit Gateway</a></main></html>`);
  }

  const http = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (e instanceof Fail) return send(res, e.status, { error: e.message });
      if (e instanceof OAuthFail) return send(res, e.status, { error: e.code, error_description: e.message });
      if (e instanceof Locked) return send(res, 423, { error: 'The gateway is locked' });
      if (e instanceof SyntaxError) return send(res, 400, { error: 'invalid_request' });
      console.error('Unexpected error:', hub.clean(String(e?.stack ?? e)));
      send(res, 500, { error: 'Something went wrong. The terminal shows the details.' });
    });
  });
  http.requestTimeout = 0; // tool calls and event streams can be long
  http.headersTimeout = 20e3;
  await new Promise<void>((ok, bad) => { http.once('error', bad); http.listen(o.port, o.host, () => { http.off('error', bad); ok(); }); });
  port = (http.address() as any).port;
  return { http, hub, api, url: base(), async close() { await Promise.all([hub.stopAll(), mcp.close()]); http.closeAllConnections(); await new Promise((r) => http.close(r)); } };
}
