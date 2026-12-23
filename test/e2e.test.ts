// The built command, run the way people run it. Needs `npm run build` first.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { Client as OldClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport as OldStdio } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PW, tmp, txt, until } from './helpers.js';

const CLI = resolve(__dirname, '../dist/cli.js');
const dir = tmp();
let p: ChildProcess, out = '', at = '', cookie = '', key = '';
const started: ChildProcess[] = [];
const start = (extra: string[] = [], env: Record<string, string> = {}, d = dir) => { out = ''; const c = spawn(process.execPath, [CLI, '--no-open', '--data', d, ...extra], { env: { ...process.env, ...env } }); c.stdout!.on('data', (x) => (out += x)); c.stderr!.on('data', (x) => (out += x)); started.push(c); return c; };
const stop = (c: ChildProcess) => new Promise<number | null>((r) => { if (c.exitCode !== null) return r(c.exitCode); c.on('exit', r); c.kill('SIGINT'); });
const api = async (method: string, path: string, body: any = {}) => { const r = await fetch(`${at}/api/${path}`, { method, headers: { 'x-fruit-gateway': '1', cookie }, body: method === 'GET' ? undefined : JSON.stringify(body) }); const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; return { status: r.status, body: await r.json() as any }; };
const once = (args: string[], env: Record<string, string> = {}) => new Promise<{ code: number | null; out: string }>((r) => { let o = ''; const c = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } }); c.stdout.on('data', (x) => (o += x)); c.stderr.on('data', (x) => (o += x)); c.on('exit', (code) => r({ code, out: o })); });

beforeAll(async () => {
  if (!existsSync(CLI)) throw new Error('run npm run build first');
  p = start(['--port', '0']);
  const code = await until(() => /Code\s+(\S+)/.exec(out)?.[1]);
  at = /(http:\/\/127\.0\.0\.1:\d+)\/mcp/.exec(out)![1];
  expect((await api('POST', 'setup', { code, email: 'me@example.com', password: PW })).status).toBe(200);
  await api('POST', 'connections', { label: 'Local', transport: 'stdio', command: process.execPath, args: [resolve(__dirname, 'fixtures/stdio.mjs')], env: { FIXTURE_NAME: 'e2e' } });
  await until(async () => (await api('GET', 'connections')).body[0].status === 'ready');
  key = (await api('POST', 'agents', { name: 'bridge' })).body.key;
});
afterAll(async () => {
  await stop(p);
  for (const c of started) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); // a failed test must not leave a gateway running
});

describe('the command', () => {
  it('serves the web page with its scripts', async () => {
    const html = await (await fetch(at)).text();
    const js = /src="(\/assets\/[^"]+\.js)"/.exec(html)![1];
    expect((await fetch(at + js)).headers.get('content-type')).toContain('javascript');
    expect((await fetch(`${at}/../../package.json`)).status).toBe(404);
  });
  it('bridges to apps that only start local programs, old and new', async () => {
    const env = { ...getDefaultEnvironment(), FRUIT_GATEWAY_KEY: key, FRUIT_GATEWAY_URL: `${at}/mcp` };
    const c = new Client({ name: 'n', version: '1' }, { versionNegotiation: { mode: 'auto' } });
    const o = new OldClient({ name: 'o', version: '1' });
    await Promise.all([c.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'connect'], env })), o.connect(new OldStdio({ command: process.execPath, args: [CLI, 'connect'], env }))]);
    expect((await c.listTools()).tools.map((t) => t.name)).toContain('local__env');
    expect(JSON.parse(txt(await c.callTool({ name: 'local__env' }))).name).toBe('e2e');
    expect(JSON.parse(txt(await o.callTool({ name: 'local__env' }))).name).toBe('e2e');
    await Promise.all([c.close(), o.close()]);
  });
  it('the bridge explains itself when the gateway is off or the key is wrong', async () => {
    const say = async (env: Record<string, string>) => { const c = new Client({ name: 'n', version: '1' }); await c.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'connect'], env: { ...getDefaultEnvironment(), ...env } })); const t = txt(await c.callTool({ name: 'gateway_status' })); await c.close(); return t; };
    const [off, wrong] = await Promise.all([say({ FRUIT_GATEWAY_KEY: 'fgk_x', FRUIT_GATEWAY_URL: 'http://127.0.0.1:9/mcp' }), say({ FRUIT_GATEWAY_KEY: 'fgk_wrong', FRUIT_GATEWAY_URL: `${at}/mcp` })]);
    expect(off).toMatch(/not running/);
    expect(wrong).toMatch(/does not know this key/);
  });
  it('knows when it is already running, and refuses unsafe options', async () => {
    const [again, status, net, http, help] = await Promise.all([once(['--no-open', '--data', dir]), once(['status', '--data', dir]), once(['--host', '0.0.0.0', '--data', tmp()]), once(['--public-url', 'http://x.example', '--data', tmp()]), once(['--help'])]);
    expect(again.out).toContain('already running');
    expect(status.out).toContain(at);
    expect([net.code, http.code]).toEqual([1, 1]);
    expect(net.out).toContain('--public-url');
    expect(help.out).toContain('npx fruit-gateway');
  });
  it('stops cleanly with Ctrl+C, takes its programs along, and comes back locked on the same port', async () => {
    const pid = JSON.parse((await api('POST', `connection/${(await api('GET', 'connections')).body[0].id}/try`, { tool: 'env' })).body.result.content[0].text).pid;
    const code = await stop(p);
    if (process.platform !== 'win32') expect(code).toBe(0);
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    expect((await once(['status', '--data', dir])).out).toContain('not running');
    p = start();
    await until(() => out.includes('Locked'));
    expect(out).toContain(`${at}/mcp`);
    cookie = '';
    expect((await api('POST', 'login', { email: 'me@example.com', password: PW })).status).toBe(200);
    await until(async () => (await api('GET', 'connections')).body[0].status === 'ready');
  });
  it('unlocks itself on a server with a secret', async () => {
    const d = tmp();
    const env = { FRUIT_GATEWAY_UNLOCK_KEY: 'a-long-random-server-secret-123' };
    let c = start(['--port', '0'], env, d);
    const code = await until(() => /Code\s+(\S+)/.exec(out)?.[1]);
    const u = /(http:\/\/127\.0\.0\.1:\d+)\/mcp/.exec(out)![1];
    await fetch(`${u}/api/setup`, { method: 'POST', headers: { 'x-fruit-gateway': '1' }, body: JSON.stringify({ code, email: 'a@b.c', password: PW }) });
    // Saved about a second after the first unlock; later on a busy machine, so wait for it instead of a fixed time.
    await until(() => ['gateway.db', 'gateway.db-wal'].some((f) => existsSync(join(d, f)) && readFileSync(join(d, f)).includes('wrap.server')));
    await stop(c);
    c = start([], env, d);
    await until(async () => (await fetch(`${u}/health`).then((r) => r.json() as any, () => null))?.unlocked === true);
    await stop(c);
    c = start([], {}, d);
    await until(() => out.includes('Locked'));
    await stop(c);
    expect(readFileSync(join(d, 'gateway.db')).includes('a-long-random-server-secret')).toBe(false);
  });
});
