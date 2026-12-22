import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Store, type Secret, type Transport } from '../src/core/store.js';
import { serve } from '../src/server/http.js';
import { sha256, token } from '../src/core/crypto.js';

export const PW = 'correct horse battery';
export const tmp = () => mkdtempSync(join(tmpdir(), 'fg-test-'));
export async function until<T>(f: () => T | Promise<T>, ms = 12000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v as any; if (Date.now() > end) throw new Error(`timed out: ${f}`); await new Promise((r) => setTimeout(r, 25)); }
}
export async function gateway(o: { publicUrl?: string; trustProxy?: boolean; setup?: boolean } = {}) {
  const dir = tmp();
  const store = new Store(dir);
  const g = await serve({ store, host: '127.0.0.1', port: 0, setupCode: 'ABCD-EFGH', uiDir: join(dir, 'none'), publicUrl: o.publicUrl, trustProxy: o.trustProxy });
  const at = `http://127.0.0.1:${(g.http.address() as any).port}`;
  let cookie = '';
  const api = async (method: string, path: string, body?: any, headers: Record<string, string> = {}) => {
    const r = await fetch(`${at}/api/${path}`, { method, headers: { 'x-fruit-gateway': '1', cookie, ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const c = r.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    return { status: r.status, body: await r.json() as any, headers: r.headers };
  };
  const recovery = o.setup === false ? '' : (await api('POST', 'setup', { code: 'ABCD-EFGH', email: 'me@example.com', password: PW })).body.recovery as string;
  const add = async (label: string, transport: Transport, secret: Secret, provider = 'custom') => { const c = store.addConnection({ label, transport, secret, provider }); return c; };
  const ready = async (id: string) => { await g.hub.up(id).ensure(); return store.connection(id)!; };
  const agent = (profile = 'default') => { const k = `fgk_${token()}`; const a = store.addAgent({ name: 'tester', client: 'custom', profile, hash: sha256(k), prefix: k.slice(0, 9), kind: 'key' }); return { key: k, id: a.id }; };
  const connect = async (key: string, mode: 'auto' | 'legacy' = 'auto') => { const c = new Client({ name: 't', version: '1' }, { versionNegotiation: { mode } }); await c.connect(new StreamableHTTPClientTransport(new URL(`${at}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } })); return c; };
  return { ...g, opened: () => g.api.opened(), store, dir, at, api, recovery, add, ready, agent, connect, cookie: () => cookie, async end() { await g.close(); store.close(); rmSync(dir, { recursive: true, force: true }); } };
}
export const txt = (r: any) => r.content[0].text as string;
