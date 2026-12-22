import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { newKey, open, recoveryCode, seal, unwrap, wrap } from '../src/core/crypto.js';
import { Locked, Store } from '../src/core/store.js';
import { search } from '../src/core/search.js';
import { toolName } from '../src/core/hub.js';
import { PW, tmp } from './helpers.js';

describe('encryption', () => {
  it('opens only with the same key and place, and notices tampering', () => {
    const k = newKey();
    const s = seal(k, 'secret', 'a');
    expect(open(k, s, 'a')).toBe('secret');
    expect(() => open(k, s, 'b')).toThrow();
    expect(() => open(newKey(), s, 'a')).toThrow();
    const b = Buffer.from(s.slice(3), 'base64'); b[b.length - 1] ^= 1;
    expect(() => open(k, 'v1.' + b.toString('base64'), 'a')).toThrow();
    expect(seal(k, 'secret', 'a')).not.toBe(s);
  });
  it('wraps the key with a password', async () => {
    const k = newKey();
    const w = await wrap(k, 'pässword', 'x');
    expect((await unwrap(w, 'pässword', 'x'))?.equals(k)).toBe(true);
    expect(await unwrap(w, 'password', 'x')).toBeUndefined();
    expect(recoveryCode()).toMatch(/^([A-HJKMNP-Z2-9]{4}-){5}[A-HJKMNP-Z2-9]{4}$/);
  });
});

describe('store', () => {
  it('keeps every secret out of the files on disk, and locks', async () => {
    const dir = tmp();
    const s = new Store(dir);
    const code = await s.setup('a@b.c', PW);
    const c = s.addConnection({ label: 'GitHub work', provider: 'github', transport: 'http', secret: { url: 'https://private-host.example/mcp', token: 'tok_SUPERSECRET', auth: 'token', headers: { 'X-Key': 'hdr_SUPERSECRET' } } });
    s.setOauth(c.id, { tokens: { access_token: 'oauth_SUPERSECRET' } });
    s.saveOauthClient('own:1', 'App', true, { client_id: 'cid', client_secret: 'app_SUPERSECRET' });
    s.saveSettings({ logDetails: true });
    s.log({ agent: 'a', conn: 'c', tool: 't', kind: 'tool', ok: true, ms: 1, detail: { input: 'log_SUPERSECRET' } });
    const disk = Buffer.concat(readdirSync(dir).map((f) => readFileSync(join(dir, f)))).toString('latin1');
    for (const x of ['SUPERSECRET', 'private-host', PW, code]) expect(disk).not.toContain(x);
    if (process.platform !== 'win32') expect(statSync(join(dir, 'gateway.db')).mode & 0o077).toBe(0);
    s.lock();
    expect(() => s.secret(c.id)).toThrow(Locked);
    expect(await s.unlock('password', 'wrong')).toBe(false);
    expect(s.unlocked).toBe(false);
    expect(await s.unlock('recovery', code.toLowerCase().replaceAll('-', ' '))).toBe(true);
    expect(s.secret(c.id).token).toBe('tok_SUPERSECRET');
    s.close();
    const again = new Store(dir);
    expect(await again.unlock('password', PW)).toBe(true);
    expect(again.secret(c.id).headers).toEqual({ 'X-Key': 'hdr_SUPERSECRET' });
    again.close();
  });
  it('gives accounts of one provider different prefixes', async () => {
    const s = new Store(tmp());
    await s.setup('a@b.c', PW);
    const mk = (label: string) => s.addConnection({ label, provider: 'x', transport: 'http', secret: {} }).slug;
    expect([mk('GitHub work'), mk('GitHub Work!'), mk('Café ☕'), mk('☕')]).toEqual(['github_work', 'github_work_2', 'cafe', 'mcp']);
    s.close();
  });
  it('round-trips a backup into another gateway', async () => {
    const a = new Store(tmp()), b = new Store(tmp());
    await a.setup('a@b.c', PW); await b.setup('c@d.e', 'another password');
    const c = a.addConnection({ label: 'One', provider: 'x', transport: 'http', secret: { url: 'https://x.y', token: 'T' } });
    a.setOauth(c.id, { tokens: 1 });
    const p = a.saveProfile({ name: 'P', mode: 'search', includeNew: false, rules: { [c.id]: { on: true, off: ['z'] } } });
    a.addAgent({ name: 'A', client: 'custom', profile: p.id, hash: 'h', prefix: 'p', kind: 'key' });
    a.saveSettings({ name: 'Mine' });
    b.addConnection({ label: 'Old', provider: 'x', transport: 'http', secret: {} });
    b.restore(JSON.parse(JSON.stringify(a.dump())));
    expect(b.connections().map((x) => x.label)).toEqual(['One']);
    expect(b.secret(c.id).token).toBe('T');
    expect(b.oauth(c.id)).toEqual({ tokens: 1 });
    expect(b.profile(p.id)?.rules[c.id].off).toEqual(['z']);
    expect(b.agentByHash('h')?.profile).toBe(p.id);
    expect(b.settings().name).toBe('Mine');
    a.close(); b.close();
  });
});

describe('names and search', () => {
  it('keeps tool names valid and unique', () => {
    expect(toolName('gh', 'issues.create/new')).toBe('gh__issues_create_new');
    const long = [toolName('account', 'x'.repeat(80) + 'a'), toolName('account', 'x'.repeat(80) + 'b')];
    expect(long[0]).not.toBe(long[1]);
    for (const l of long) expect(l).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });
  it('ranks the right tool first', () => {
    const t = (name: string, description: string) => ({ name, tool: { description } });
    const all = [t('gh__list_issues', 'List issues in a repo'), t('gh__createIssue', 'Open a new issue'), t('cal__create_event', 'Create an event'), t('gh__delete_repo', 'Delete')];
    expect(search(all, 'create an issue', 2)[0].name).toBe('gh__createIssue');
    expect(search(all, 'zebra', 5)).toEqual([]);
  });
});
