import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { request } from 'node:http';
import { modern, type Running } from './fixtures/servers.js';
import { gateway, PW, until } from './helpers.js';

let g: Awaited<ReturnType<typeof gateway>>, m: Running;
beforeAll(async () => { [g, m] = await Promise.all([gateway(), modern()]); });
afterAll(async () => { await g.end(); await m.close(); });
const raw = (path: string, headers: Record<string, string>, method = 'GET') => new Promise<number>((ok, bad) => { const r = request(`${g.at}${path}`, { method, headers }, (x) => { x.resume(); ok(x.statusCode!); }); r.on('error', bad); r.end(); });

describe('web safety', () => {
  it('ignores other hosts and origins', async () => {
    expect(await raw('/api/state', { host: 'evil.example' })).toBe(421);
    expect(await raw('/mcp', { host: 'evil.example' }, 'POST')).toBe(421);
    expect(await raw('/api/state', { origin: 'https://evil.example' })).toBe(403);
    expect(await raw('/mcp', { origin: 'https://evil.example', authorization: `Bearer ${g.agent().key}` }, 'POST')).toBe(403);
    expect(await raw('/api/state', {})).toBe(200);
  });
  it('needs a session and our own header', async () => {
    expect((await g.api('GET', 'connections', undefined, { cookie: '' })).status).toBe(401);
    expect((await g.api('GET', 'connections', undefined, { cookie: 'fruit_gateway_local=guess' })).status).toBe(401);
    expect((await g.api('POST', 'lock', {}, { 'x-fruit-gateway': '' })).status).toBe(403);
    expect((await g.api('GET', 'connections')).status).toBe(200);
  });
  it('sends a strict cookie and headers', async () => {
    const r = await g.api('POST', 'login', { email: 'ME@example.com', password: PW });
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/);
    expect(r.headers.get('content-security-policy')).toContain("script-src 'self'");
  });
  it('can be set up only once', async () => {
    expect((await g.api('POST', 'setup', { code: 'ABCD-EFGH', email: 'x@y.z', password: 'some password' })).status).toBe(409);
  });
  it('turns away unknown and removed agent keys', async () => {
    await expect(g.connect('fgk_nope')).rejects.toThrow();
    const a = g.agent();
    await (await g.connect(a.key)).close();
    await g.api('DELETE', `agent/${a.id}`);
    await expect(g.connect(a.key)).rejects.toThrow();
  });
});

describe('secrets in the admin page', () => {
  it('never sends saved secrets back, and keeps them on edit', async () => {
    const { body: c } = await g.api('POST', 'connections', { label: 'Tok', transport: 'http', url: m.url, auth: 'token', token: 'tok_HIDDEN', headers: { 'X-One': 'hdr_HIDDEN' } });
    const d = await g.api('GET', `connection/${c.id}`);
    expect(JSON.stringify(d.body)).not.toContain('HIDDEN');
    const { headers, token, url } = d.body.secret;
    await g.api('PATCH', `connection/${c.id}`, { label: 'Tok 2', url, auth: 'token', token, headers: { ...headers, 'X-Two': 'new' } });
    expect(g.store.secret(c.id)).toMatchObject({ token: 'tok_HIDDEN', headers: { 'X-One': 'hdr_HIDDEN', 'X-Two': 'new' } });
    // pointing it somewhere else must not carry the saved credentials along
    expect((await g.api('PATCH', `connection/${c.id}`, { url: 'https://other.example/mcp', token, headers })).status).toBe(400);
    expect((await g.api('PATCH', `connection/${c.id}`, { url: 'https://other.example/mcp', token, headers: {} })).status).toBe(400);
    expect(g.store.secret(c.id).url).toBe(m.url);
    await g.api('PATCH', `connection/${c.id}`, { url: 'https://other.example/mcp', auth: 'none' });
    expect(JSON.stringify(g.store.secret(c.id))).not.toContain('HIDDEN');
  });
  it('asks again when a saved header or variable gets a new name, instead of dropping it', async () => {
    const dots = '••••••••';
    const { body: c } = await g.api('POST', 'connections', { label: 'Ren', transport: 'http', url: m.url, headers: { 'X-One': 'one' } });
    const r = await g.api('PATCH', `connection/${c.id}`, { headers: { 'X-New': dots } });
    expect([r.status, r.body.error]).toEqual([400, expect.stringContaining('"X-New"')]);
    expect(g.store.secret(c.id).headers).toEqual({ 'X-One': 'one' });
    expect((await g.api('PATCH', `connection/${c.id}`, { headers: { 'X-New': 'two' } })).status).toBe(200);
    expect(g.store.secret(c.id).headers).toEqual({ 'X-New': 'two' });
    const { body: l } = await g.api('POST', 'connections', { label: 'Var', transport: 'stdio', command: process.execPath, args: ['-e', '0'], env: { A: 'one' } });
    expect((await g.api('PATCH', `connection/${l.id}`, { env: { B: dots } })).status).toBe(400);
    expect(g.store.secret(l.id).env).toEqual({ A: 'one' });
    for (const x of [c, l]) await g.api('DELETE', `connection/${x.id}`);
  });
  it('checks what people type', async () => {
    const add = (b: any) => g.api('POST', 'connections', { label: 'X', transport: 'auto', ...b }).then((r) => r.status);
    expect(await add({ url: 'file:///etc/passwd' })).toBe(400);
    expect(await add({ url: 'nonsense' })).toBe(400);
    expect(await add({ url: 'https://x.example', headers: { 'Bad Header': 'x' } })).toBe(400);
    expect(await add({ label: '', url: 'https://x.example' })).toBe(400);
    expect((await g.api('PATCH', 'settings', { logo: 'data:text/html;base64,AAAA' })).status).toBe(400);
    expect((await g.api('PATCH', 'settings', { accent: 'red;}' })).status).toBe(400);
    expect((await g.api('PATCH', 'settings', { name: 'My tools', accent: '#0E9F8E' })).body.name).toBe('My tools');
    expect((await g.api('GET', 'state', undefined, { cookie: '' })).body.look.name).toBe('My tools');
  });
});

describe('connections through the admin page', () => {
  it('adds, tests, switches off and deletes', async () => {
    const { body: c } = await g.api('POST', 'connections', { label: 'Live', transport: 'auto', url: m.url, auth: 'none' });
    await until(async () => (await g.api('GET', `connection/${c.id}`)).body.status === 'ready');
    const t = await g.api('POST', `connection/${c.id}/try`, { tool: 'add', arguments: { a: 4, b: 5 } });
    expect(t.body.result.content[0].text).toBe('9');
    await g.api('PATCH', `connection/${c.id}`, { offTools: ['add'] });
    expect(g.hub.tools(g.store.profile('default')!).some((x) => x.name === 'live__add')).toBe(false);
    await g.api('PATCH', `connection/${c.id}`, { slug: 'renamed' });
    expect(g.hub.tools(g.store.profile('default')!).some((x) => x.name === 'renamed__link')).toBe(true);
    expect((await g.api('PATCH', `connection/${c.id}`, { enabled: false })).body.status).toBe('off');
    await g.api('DELETE', `connection/${c.id}`);
    expect((await g.api('GET', `connection/${c.id}`)).status).toBe(404);
  });
  it('reads a pasted settings block', async () => {
    const r = await g.api('POST', 'parse', { text: '{ "mcpServers": { "a": { "command": "npx", "args": ["-y", "x"], "env": { "KEY": "v" } }, "b": { "url": "https://b.example/mcp" }, }, // note\n}' });
    expect(r.body.map((x: any) => [x.name, x.kind, x.secrets])).toEqual([['a', 'local', ['KEY']], ['b', 'remote', []]]);
    expect((await g.api('POST', 'parse', { text: 'nope' })).status).toBe(400);
  });
  it('saves and restores a backup', async () => {
    const b = await g.api('POST', 'backup', { password: PW, passphrase: 'file passphrase' });
    expect(JSON.stringify(b.body)).not.toContain('HIDDEN');
    const before = g.store.connections().length;
    for (const c of g.store.connections()) await g.api('DELETE', `connection/${c.id}`);
    expect((await g.api('POST', 'restore', { password: PW, passphrase: 'wrong', file: b.body })).status).toBe(400);
    expect((await g.api('POST', 'restore', { password: PW, passphrase: 'file passphrase', file: b.body })).status).toBe(200);
    expect(g.store.connections().length).toBe(before);
  });
});

describe('password', () => {
  it('slows down guessing', async () => {
    const x = await gateway();
    const tries = await Promise.all(Array.from({ length: 8 }, () => x.api('POST', 'login', { email: 'me@example.com', password: 'guess guess' }, { cookie: '' })));
    expect(tries.filter((t) => t.status === 401).length).toBe(5);
    expect(tries.filter((t) => t.status === 429).length).toBe(3);
    expect((await x.api('POST', 'login', { email: 'me@example.com', password: PW }, { cookie: '' })).status).toBe(429);
    await x.end();
  });
  it('behind a proxy, a stranger cannot lock the admin out', async () => {
    const x = await gateway({ publicUrl: 'https://mcp.example.com', trustProxy: true });
    const from = (ip: string, password: string) => x.api('POST', 'login', { email: 'me@example.com', password }, { cookie: '', 'x-forwarded-for': ip }).then((r) => r.status);
    const mine = x.cookie();
    for (let i = 0; i < 5; i++) expect(await from(`10.0.0.${i}, 6.6.6.6`, 'guess guess')).toBe(401); // made-up first address
    expect(await from('9.9.9.9, 6.6.6.6', 'guess guess')).toBe(429);
    expect((await x.api('POST', 'recovery', { password: PW }, { cookie: mine, 'x-forwarded-for': '6.6.6.6' })).status).toBe(200);
    expect(await from('7.7.7.7', PW)).toBe(200);
    await x.end();
  });
  it('locks, and the recovery code sets a new password', async () => {
    const x = await gateway();
    await x.api('POST', 'lock');
    expect(x.store.unlocked).toBe(false);
    expect((await x.api('GET', 'connections')).status).toBe(401);
    const r = await x.api('POST', 'recover', { code: x.recovery, password: 'a brand new one' });
    expect(r.body.recovery).not.toBe(x.recovery);
    await x.api('POST', 'lock');
    expect((await x.api('POST', 'login', { email: 'me@example.com', password: PW })).status).toBe(401);
    expect((await x.api('POST', 'login', { email: 'me@example.com', password: 'a brand new one' })).status).toBe(200);
    await x.end();
  });
  it('on a server: secure cookie, public address, no local file access', async () => {
    const x = await gateway({ publicUrl: 'https://mcp.example.com' });
    expect((await x.api('POST', 'login', { email: 'me@example.com', password: PW })).headers.get('set-cookie')).toContain('Secure');
    expect((await x.api('GET', 'agents')).body).toMatchObject({ endpoint: 'https://mcp.example.com/mcp', apps: [] });
    expect((await x.api('GET', 'import')).body).toEqual([]);
    expect((await x.api('POST', 'agents', { app: 'cursor', name: 'c', write: true })).status).toBe(400);
    expect((await (await fetch(`${x.at}/oauth/client.json`)).json() as any).redirect_uris).toEqual(['https://mcp.example.com/oauth/callback']);
    await x.end();
  });
});
