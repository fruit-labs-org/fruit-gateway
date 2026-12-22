import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { apps, codexServers, connectApp, importable } from '../src/cli/clients.js';
import { tmp } from './helpers.js';

const home = tmp();
beforeAll(() => { process.env.FRUIT_GATEWAY_CLIENT_HOME = home; process.env.FRUIT_GATEWAY_HOME = join(home, 'data'); });
afterAll(() => { delete process.env.FRUIT_GATEWAY_CLIENT_HOME; delete process.env.FRUIT_GATEWAY_HOME; });
const file = (id: string) => apps().find((a) => a.id === id)!.file;
const put = (id: string, s: string) => { mkdirSync(dirname(file(id)), { recursive: true }); writeFileSync(file(id), s); };

describe('app settings', () => {
  it('adds and removes itself everywhere without touching the rest', () => {
    for (const a of apps()) {
      if (a.format === 'codex') continue;
      const key = { vscode: 'servers', opencode: 'mcp', zed: 'context_servers' }[a.format as string] ?? 'mcpServers';
      const before = { theme: 'x', [key]: { other: { command: 'keep' } } };
      put(a.id, JSON.stringify(before));
      expect(connectApp(a.id, 'http://127.0.0.1:4747/mcp', 'fgk_1')).toEqual({ ok: true });
      const now = JSON.parse(readFileSync(a.file, 'utf8'));
      expect(now[key].other).toEqual({ command: 'keep' });
      expect(JSON.stringify(now[key]['fruit-gateway'])).toContain('fgk_1');
      expect(apps().find((x) => x.id === a.id)!.connected).toBe(true);
      connectApp(a.id, '', null);
      expect(JSON.parse(readFileSync(a.file, 'utf8'))).toEqual(before);
    }
    expect(existsSync(join(home, 'data'))).toBe(false); // nothing copied into our own folder
    for (const a of apps()) if (a.format !== 'codex') expect(existsSync(`${a.file}.fruit-gateway-backup`)).toBe(true);
  });
  it('edits Codex TOML in place', () => {
    const before = 'model = "x"\n\n[mcp_servers.other]\ncommand = "keep"\n\n[projects."/a"]\ntrust_level = "trusted"\n';
    put('codex', before);
    connectApp('codex', 'http://127.0.0.1:4747/mcp', 'fgk_1');
    connectApp('codex', 'http://127.0.0.1:4747/mcp', 'fgk_2');
    const s = readFileSync(file('codex'), 'utf8');
    expect(s.match(/\[mcp_servers\.fruit-gateway\]/g)!.length).toBe(1);
    expect(s).toContain('Bearer fgk_2');
    expect(s).not.toContain('fgk_1');
    connectApp('codex', '', null);
    expect(readFileSync(file('codex'), 'utf8').trim()).toBe(before.trim());
  });
  it('leaves files with comments or errors alone', () => {
    const s = '{\n  // my note\n  "mcp": {}\n}';
    put('opencode', s);
    expect(connectApp('opencode', 'u', 'k')).toMatchObject({ ok: false });
    expect(readFileSync(file('opencode'), 'utf8')).toBe(s);
    put('zed', '{ broken');
    expect(connectApp('zed', 'u', 'k')).toMatchObject({ ok: false });
  });
  it('finds MCPs to import, merges duplicates, skips itself', () => {
    for (const a of apps()) if (existsSync(a.file)) writeFileSync(a.file, '');
    put('cursor', JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['-y', 'files', '/a b'], env: { K: '1' } }, web: { url: 'https://w.example/mcp', headers: { A: 'b' } }, 'fruit-gateway': { url: 'http://127.0.0.1:4747/mcp' } } }));
    put('codex', '[mcp_servers.files]\ncommand = "npx"\nargs = [\n  "-y",\n  "files", "/a b",\n]\n[mcp_servers.files.env]\nK = "1"\n\n[mcp_servers."two words"]\nurl = "https://t.example"\nhttp_headers = { "X-A" = "1", B = \'2\' }\n[other]\nurl = "no"\n');
    const f = importable();
    expect(f.map((x) => [x.name, x.app])).toEqual([['files', 'Codex, Cursor'], ['two words', 'Codex'], ['web', 'Cursor']]);
    expect(f[0].secret).toEqual({ command: 'npx', args: ['-y', 'files', '/a b'], env: { K: '1' } });
    expect(f[1].secret.headers).toEqual({ 'X-A': '1', B: '2' });
    expect(codexServers('')).toEqual({});
  });
  it('creates a missing settings file', () => {
    expect(existsSync(file('lmstudio'))).toBe(true);
  });
});
