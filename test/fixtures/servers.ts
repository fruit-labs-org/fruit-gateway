// Small MCP servers used by the tests: old and new protocol generations, SSE, and one with OAuth.
import { createServer, type Server as Http } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export interface Running { url: string; http: Http; close(): Promise<void>; state: any }
const listen = (h: Http, state: any, path = '/mcp') => new Promise<Running>((ok) => h.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(h.address() as any).port}${path}`, http: h, state, close: () => { h.closeAllConnections(); return new Promise((r) => h.close(() => r())); } })));
async function bodyOf(req: any) { let s = ''; for await (const c of req) s += c; return s; }

function modernServer(state: any) {
  const s = new McpServer({ name: 'modern', version: '1' }, { instructions: 'Modern test server.' });
  s.registerTool('who_am_i', { description: state.description ?? 'Says who you are', inputSchema: z.object({}) }, async (_a: any, ctx: any) => ({ content: [{ type: 'text', text: `user:${ctx.http?.authInfo?.extra?.user ?? 'anonymous'}` }] }));
  s.registerTool('add', { description: 'Add two numbers', inputSchema: z.object({ a: z.number(), b: z.number() }) }, async ({ a, b }: any) => ({ content: [{ type: 'text', text: String(a + b) }] }));
  s.registerTool('slow', { description: 'Reports progress', inputSchema: z.object({}) }, async (_a: any, ctx: any) => {
    const t = ctx.mcpReq._meta?.progressToken;
    for (let i = 1; i <= 3; i++) if (t !== undefined) await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: t, progress: i, total: 3 } });
    return { content: [{ type: 'text', text: 'done' }] };
  });
  s.registerTool('fail', { description: 'Always fails', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: 'nope' }], isError: true }));
  s.registerTool('link', { description: 'Returns a link', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'resource_link', uri: 'note://one', name: 'One' }] }));
  s.registerResource('one', 'note://one', { description: 'A note' }, async (u: URL) => ({ contents: [{ uri: u.href, text: 'hello note' }] }));
  s.registerPrompt('greet', { description: 'Greets', argsSchema: z.object({ name: z.string() }) }, ({ name }: any) => ({ messages: [{ role: 'user', content: { type: 'text', text: `Hi ${name}` } }] }));
  return s;
}
const toWeb = (req: any, base: string, body?: string) => new Request(new URL(req.url, base), { method: req.method, headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string') as any, body: body || undefined });
async function reply(res: any, r: Response) { res.writeHead(r.status, Object.fromEntries(r.headers)); if (r.body) Readable.fromWeb(r.body as any).pipe(res); else res.end(); }

/** Speaks 2026-07-28 only. */
export function modern(state: any = {}) {
  const h = createMcpHandler(() => modernServer(state), { legacy: 'reject', onerror() {} });
  return listen(createServer(async (req, res) => reply(res, await h.fetch(toWeb(req, 'http://x', await bodyOf(req))))), state);
}
function legacyServer(state: any) {
  const s = new V1Server({ name: 'legacy', version: '1' }, { capabilities: { tools: {} } });
  s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'echo', description: 'Echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }));
  s.setRequestHandler(CallToolRequestSchema, async (r) => ({ content: [{ type: 'text', text: `${state.prefix ?? ''}${(r.params.arguments as any)?.text}` }] }));
  return s;
}
/** Sessions, as 2025-era servers use them. `state.forget()` drops them all, like a server restart. */
export function legacySession(state: any = {}) {
  const live = new Map<string, StreamableHTTPServerTransport>();
  state.forget = () => live.clear();
  return listen(createServer(async (req, res) => {
    const id = req.headers['mcp-session-id'] as string | undefined;
    const b = req.method === 'POST' ? JSON.parse(await bodyOf(req)) : undefined;
    let t = id ? live.get(id) : undefined;
    if (!t) {
      if (id) return void res.writeHead(404).end();
      if (b?.method !== 'initialize') return void res.writeHead(400).end();
      t = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomBytes(8).toString('hex'), onsessioninitialized: (s) => void live.set(s, t!) });
      await legacyServer(state).connect(t as any);
    }
    await t.handleRequest(req, res, b);
  }), state);
}
/** The old two-endpoint SSE transport. */
export function sse(state: any = {}) {
  const live = new Map<string, SSEServerTransport>();
  return listen(createServer(async (req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (req.method === 'GET' && u.pathname === '/mcp') { const t = new SSEServerTransport('/messages', res); live.set(t.sessionId, t); await legacyServer(state).connect(t as any); return; }
    const t = live.get(u.searchParams.get('sessionId') ?? '');
    if (req.method === 'POST' && u.pathname === '/messages' && t) return t.handlePostMessage(req, res);
    res.writeHead(req.method === 'POST' ? 405 : 404).end();
  }), state);
}
/** OAuth with registration, PKCE, one-hour tokens and single-use refresh tokens. `state.user` decides who signs in next. */
export function oauth(state: any = {}) {
  Object.assign(state, { user: 'ada', registrations: 0, refreshes: 0, access: new Map<string, string>(), refresh: new Map<string, string>(), codes: new Map<string, any>(), ttl: state.ttl ?? 3600 });
  const h = createMcpHandler(() => modernServer(state), { onerror() {} });
  let base = '';
  const issue = (user: string) => { const a = randomBytes(8).toString('hex'), r = randomBytes(8).toString('hex'); state.access.set(a, user); state.refresh.set(r, user); return { access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: state.ttl }; };
  const http = createServer(async (req, res) => {
    const u = new URL(req.url!, base);
    const json = (c: number, o: any) => res.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (u.pathname === '/.well-known/oauth-authorization-server') return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], grant_types_supported: ['authorization_code', 'refresh_token'] });
    if (u.pathname === '/register') { const b = JSON.parse(await bodyOf(req)); return json(201, { ...b, client_id: `c${++state.registrations}` }); }
    if (u.pathname === '/authorize') { const c = randomBytes(8).toString('hex'); state.codes.set(c, { ch: u.searchParams.get('code_challenge'), user: state.user }); const back = new URL(u.searchParams.get('redirect_uri')!); back.searchParams.set('code', c); back.searchParams.set('state', u.searchParams.get('state')!); return void res.writeHead(302, { location: back.href }).end(); }
    if (u.pathname === '/token') {
      const b = new URLSearchParams(await bodyOf(req));
      if (b.get('grant_type') === 'refresh_token') { const r = b.get('refresh_token')!; const user = state.refresh.get(r); state.refresh.delete(r); if (!user) return json(400, { error: 'invalid_grant' }); state.refreshes++; await new Promise((x) => setTimeout(x, 60)); return json(200, issue(user)); }
      const c = state.codes.get(b.get('code')!); state.codes.delete(b.get('code')!);
      if (!c || createHash('sha256').update(b.get('code_verifier')!).digest('base64url') !== c.ch) return json(400, { error: 'invalid_grant' });
      return json(200, issue(c.user));
    }
    const user = state.access.get((req.headers.authorization ?? '').replace('Bearer ', ''));
    if (!user && state.lag) await new Promise((x) => setTimeout(x, (state.lagged = (state.lagged ?? 0) + 1) % 2 ? 0 : state.lag));
    if (!user) return void res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }).end();
    return reply(res, await h.fetch(toWeb(req, base, await bodyOf(req)), { authInfo: { token: 't', clientId: 'c', scopes: [], extra: { user } } }));
  });
  return listen(http, state).then((r) => { base = new URL(r.url).origin; return r; });
}
