import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { oauth, type Running } from './fixtures/servers.js';
import { gateway, txt, until } from './helpers.js';

let g: Awaited<ReturnType<typeof gateway>>, p: Running;
beforeAll(async () => { [g, p] = await Promise.all([gateway(), oauth()]); });
afterAll(async () => { await g.end(); await p.close(); });
const signIn = async (id: string, user: string) => {
  p.state.user = user;
  const { body } = await g.api('POST', `connection/${id}/signin`);
  const r = await fetch(body.url); // follows the provider's redirect back to the gateway
  expect(r.status).toBe(200);
  await until(() => g.hub.up(id).status === 'ready');
};

describe('signing in to providers', () => {
  it('keeps two accounts of one provider apart, sharing one app registration', async () => {
    const mk = async (label: string) => (await g.api('POST', 'connections', { label, transport: 'auto', url: p.url, auth: 'oauth' })).body.id as string;
    const [a, b] = [await mk('Work'), await mk('Home')];
    await signIn(a, 'ada');
    await signIn(b, 'bob');
    expect(p.state.registrations).toBe(1);
    const c = await g.connect(g.agent().key);
    expect(txt(await c.callTool({ name: 'work__who_am_i' }))).toBe('user:ada');
    expect(txt(await c.callTool({ name: 'home__who_am_i' }))).toBe('user:bob');
    await c.close();
  });
  it('refreshes once when many calls find an expired token', async () => {
    p.state.access.clear();
    p.state.refreshes = 0;
    const c = await g.connect(g.agent().key);
    const r = await Promise.all(Array.from({ length: 8 }, () => c.callTool({ name: 'work__who_am_i' })));
    expect(r.map(txt)).toEqual(Array(8).fill('user:ada'));
    expect(p.state.refreshes).toBe(1);
    await c.close();
  });
  it('ignores a late refusal of the old token', async () => {
    p.state.access.clear();
    p.state.refreshes = 0;
    p.state.lag = 300; // every other refusal arrives long after the token was renewed
    const c = await g.connect(g.agent().key);
    const r = await Promise.all(Array.from({ length: 8 }, () => c.callTool({ name: 'work__who_am_i' })));
    p.state.lag = 0;
    expect(r.map(txt)).toEqual(Array(8).fill('user:ada'));
    expect(p.state.refreshes).toBe(1);
    await c.close();
  });
  it('asks to sign in again when access is withdrawn', async () => {
    p.state.access.clear(); p.state.refresh.clear();
    const id = g.store.connections().find((x) => x.label === 'Work')!.id;
    const c = await g.connect(g.agent().key);
    expect(txt(await c.callTool({ name: 'work__who_am_i' }))).toMatch(/sign in again/);
    expect(g.hub.up(id).status).toBe('signin');
    await signIn(id, 'ada');
    expect(txt(await c.callTool({ name: 'work__who_am_i' }))).toBe('user:ada');
    await c.close();
  });
  it('refuses made-up and reused callbacks', async () => {
    expect((await fetch(`${g.at}/oauth/callback?code=x&state=made-up`)).status).toBe(400);
    const id = g.store.connections()[0].id;
    const { body } = await g.api('POST', `connection/${id}/signin`);
    const back = (await fetch(body.url, { redirect: 'manual' })).headers.get('location')!;
    expect((await fetch(back)).status).toBe(200);
    expect((await fetch(back)).status).toBe(400);
  });
});

describe('agents signing in to the gateway', () => {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const redirect = 'http://127.0.0.1:5555/cb';
  const form = (o: Record<string, string>) => fetch(`${g.at}/oauth/token`, { method: 'POST', body: new URLSearchParams(o) });
  const register = async (uris = [redirect]) => (await fetch(`${g.at}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'My <b>agent</b>', redirect_uris: uris }) }));
  const ask = (id: string, extra: Record<string, string> = {}) => fetch(`${g.at}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirect, state: 's1', code_challenge: challenge, code_challenge_method: 'S256', resource: `${g.at}/mcp`, ...extra })}`, { redirect: 'manual' });

  it('advertises where to sign in', async () => {
    const r = await fetch(`${g.at}/mcp`, { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
    const meta = /resource_metadata="([^"]+)"/.exec(r.headers.get('www-authenticate')!)![1];
    expect((await (await fetch(meta)).json() as any).resource).toBe(`${g.at}/mcp`);
  });
  it('runs the whole flow, with single-use codes and refresh tokens', async () => {
    const { client_id } = await (await register()).json() as any;
    const go = (await ask(client_id)).headers.get('location')!;
    const req = go.split('/').pop()!;
    expect((await g.api('GET', `authorize/${req}`)).body).toEqual({ name: 'My bagentb', returnsTo: '127.0.0.1:5555' });
    const back = new URL((await g.api('POST', `authorize/${req}`, { allow: true, profile: 'default' })).body.url);
    expect([back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['s1', g.at]);
    const code = back.searchParams.get('code')!;
    const good = { grant_type: 'authorization_code', code, client_id, redirect_uri: redirect, code_verifier: verifier };
    const t = await (await form(good)).json() as any;
    expect((await form(good)).status).toBe(400);
    const c = await g.connect(t.access_token);
    expect((await c.listTools()).tools.length).toBeGreaterThan(0);
    await c.close();
    const r = { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id };
    expect((await form({ ...r, client_id: 'other' })).status).toBe(400);
    const t2 = await (await form(r)).json() as any;
    expect(t2.access_token).not.toBe(t.access_token);
    expect((await form(r)).status).toBe(400);
    const a = g.store.agents().find((x) => x.kind === 'oauth')!;
    await g.api('DELETE', `agent/${a.id}`);
    await expect(g.connect(t2.access_token)).rejects.toThrow();
  });
  it('cannot be filled up with stray registrations', async () => {
    const post = (h: Record<string, string>) => fetch(`${g.at}/oauth/register`, { method: 'POST', headers: h, body: JSON.stringify({ redirect_uris: [redirect] }) }).then((r) => r.status);
    expect(await post({ 'content-type': 'text/plain' })).toBe(415);
    expect(await post({ 'content-type': 'application/json', origin: 'https://evil.example' })).toBe(403);
    for (let i = 0; i < 310; i++) expect(await post({ 'content-type': 'application/json' })).toBe(201);
    const { client_id } = await (await register()).json() as any;
    expect((await ask(client_id)).headers.get('location')).toContain('/#/authorize/');
  });
  it('rejects a wrong verifier, unsafe addresses and other apps\' addresses', async () => {
    for (const u of ['javascript:alert(1)', 'http://evil.example/cb', 'https://x.example/#frag', 'data:text/html,x']) expect((await register([u])).status).toBe(400);
    expect((await register(['cursor://anysphere.cursor-mcp/oauth'])).status).toBe(201);
    const { client_id } = await (await register()).json() as any;
    expect((await ask(client_id, { redirect_uri: 'https://evil.example/cb' })).status).toBe(400);
    expect((await ask('nobody')).status).toBe(400);
    expect((await ask(client_id, { code_challenge_method: 'plain' })).headers.get('location')).toContain('error=invalid_request');
    expect((await ask(client_id, { resource: 'https://other.example/mcp' })).headers.get('location')).toContain('error=invalid_target');
    expect((await ask(client_id, { redirect_uri: 'http://127.0.0.1:6001/cb' })).headers.get('location')).toContain('/#/authorize/');
    const req = (await ask(client_id)).headers.get('location')!.split('/').pop()!;
    const code = new URL((await g.api('POST', `authorize/${req}`, { allow: true })).body.url).searchParams.get('code')!;
    expect((await form({ grant_type: 'authorization_code', code, client_id, redirect_uri: redirect, code_verifier: 'wrong' })).status).toBe(400);
    const no = (await ask(client_id)).headers.get('location')!.split('/').pop()!;
    expect((await g.api('POST', `authorize/${no}`, { allow: false })).body.url).toContain('error=access_denied');
  });
});
