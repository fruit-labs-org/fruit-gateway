// Every key and password here is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join, resolve } from 'node:path';
import { KEEP, hasSecret, maskArgs, maskText, restoreArgs, restoreText, scrub, secretName, secretValues, tidyUrl } from '../src/core/mask.js';
import { modern, type Running } from './fixtures/servers.js';
import { gateway, until } from './helpers.js';

const TOK = 'sk-FAKE0000example0000';
const shown = (...a: string[]) => maskArgs(a).join(' ');

describe('finding secrets', () => {
  it('hides values by flag, name, header and address', () => {
    const cases: [string[], string][] = [
      [['--api-key', 'abc'], `--api-key ${KEEP}`], [['--apiKey', 'abc'], `--apiKey ${KEEP}`], [['--token=a b=c'], `--token=${KEEP}`], [['-token', 'x1'], `-token ${KEEP}`],
      [['--exa-key', 'abc'], `--exa-key ${KEEP}`], [['--password', '/starts/with.slash'], `--password ${KEEP}`], [['--password', '-dash1'], `--password ${KEEP}`],
      [['API_KEY=abc'], `API_KEY=${KEEP}`], [['-e', 'GITHUB_TOKEN=abc'], `-e GITHUB_TOKEN=${KEEP}`], [['--env=MY_SECRET=a;b c'], `--env=MY_SECRET=${KEEP}`],
      [['--header', 'Authorization: Bearer abc'], `--header Authorization: Bearer ${KEEP}`], [['--header', 'X-Custom:abc'], `--header X-Custom:${KEEP}`], [['Authorization:', 'Bearer', 'abc'], `Authorization: Bearer ${KEEP}`],
      [['-u', 'ann:pw'], `-u ${KEEP}`], [['--auth', 'ann:pw'], `--auth ${KEEP}`],
      [['https://h.example/mcp?api_key=abc&read_only=true'], `https://h.example/mcp?api_key=${KEEP}&read_only=true`], [['--url=https://h.example/?a=1&access%5Ftoken=abc#x'], `--url=https://h.example/?a=1&access%5Ftoken=${KEEP}#x`],
      [['postgres://ann:p@ss@db.example/app'], `postgres://${KEEP}@db.example/app`], [['postgres://ann:p/ss@db.example/app'], `postgres://${KEEP}@db.example/app`],
      [[TOK], KEEP], [['ghp_FAKE0000example0000'], KEEP], [['https://h.example/xoxb-0000-fake-0000/mcp'], `https://h.example/${KEEP}/mcp`],
      [['sh', '-c', 'tool --api-key abc --port 80'], `sh -c tool --api-key ${KEEP} --port 80`], [['{"apiKey":"abc","port":80}'], `{"apiKey":"${KEEP}","port":80}`],
      [['Server=db;User Id=ann;Password=abc;'], `Server=db;User Id=ann;Password=${KEEP};`],
    ];
    for (const [a, want] of cases) expect(shown(...a), a.join(' ')).toBe(want);
  });
  it('leaves ordinary arguments alone', () => {
    for (const a of [
      ['-y', '@playwright/mcp@latest'], ['-y', '@modelcontextprotocol/server-filesystem', '/Users/ann/My Secret Files'], ['--port', '3000', '-p', '80:80'], ['--max-tokens', '4096'], ['--token-limit=5'],
      ['--key', './tls/key.pem', '--private-key', '/etc/ssl/me.key'], ['--token-file', '/run/secrets/token'], ['--token', '--verbose'], ['--auth', 'oauth'], ['--header', 'Authorization: Bearer ${TOKEN}'], ['--header', 'Accept: text/html'],
      ['--public-key', 'abc'], ['http://localhost:4873/@scope/pkg'], ['git+ssh://git@github.com/a/b.git'], ['https://h.example/mcp?project=abc&sort_key=name'], ['sk-tools-v2-server', 'key-value-store-mcp'],
      ['--user', '1000:1000'], ['--image', 'x@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'], ['--id', '123e4567-e89b-12d3-a456-426614174000'], ['C:\\Users\\ann\\tokens'], ['--keyboard', 'us'],
    ]) expect(maskArgs(a)).toEqual(a);
    expect(maskText('Token expired. Missing API key: set one. Listening on http://localhost:3000')).toBe('Token expired. Missing API key: set one. Listening on http://localhost:3000');
    expect(['monkey', 'tokenizer', 'author', 'passive', 'accessKeyId', 'keyfile'].filter(secretName)).toEqual([]);
    expect(hasSecret('https://h.example/mcp')).toBe(false);
  });
  it('stays quick on long text', () => {
    const t0 = performance.now();
    for (const c of ['a', '-', 'a=', '"', 'a:', 'a-', '--a ', 'eyJ', '://', 'sk-']) maskText(c.repeat(16000 / c.length));
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('putting saved values back', () => {
  const old = ['-y', 'pkg', '--api-key', 'one', '--header', 'X-A: two', 'https://u:p@h.example/a?token=three', TOK];
  it('gives back exactly what was saved', () => {
    expect(JSON.stringify(maskArgs(old))).not.toMatch(/one|two|three|FAKE|u:p/);
    expect(restoreArgs(maskArgs(old), old)).toEqual(old);
  });
  it('keeps the values while other parts change', () => {
    const m = maskArgs(old);
    expect(restoreArgs(['--new', ...m.slice(0, 6), m[6].replace('/a?', '/b?x=1&')], old)).toEqual(['--new', ...old.slice(0, 6), 'https://u:p@h.example/b?x=1&token=three']);
    expect(restoreArgs(m.map((x, i) => (i === 3 ? 'fresh' : x)), old)).toEqual(old.map((x, i) => (i === 3 ? 'fresh' : x)));
  });
  it('never guesses and never saves dots', () => {
    const m = maskArgs(old);
    const bad = (next: string[], was = old) => expect(() => restoreArgs(next, was), next.join(' ')).toThrow();
    bad(['--other-key', KEEP]);
    bad(['--api-key', `${KEEP}x`]);
    bad(['--api-key', '•••']);
    bad([m[6].replace('h.example', 'evil.example')]);
    bad(['--name', `a${KEEP}`]);
    expect(restoreArgs([m[6].replace(KEEP, 'new:pw')], old)).toEqual(['https://new:pw@h.example/a?token=three']);
    bad(['--api-key', KEEP], []);
    const twice = ['--token', 'a1', '--token', 'b2'];
    expect(restoreArgs(['-v', ...maskArgs(twice)], twice)).toEqual(['-v', ...twice]);
    bad(['--token', KEEP], twice);
    expect(() => restoreText(`https://h.example/?api_key=${KEEP}`, undefined)).toThrow();
  });
  it('allows dots people really use', () => { expect(restoreArgs(['--title', 'a • b', '-v'], ['--title', 'a • b'])).toEqual(['--title', 'a • b', '-v']); });
  it('reads odd spellings of an address', () => { expect(maskText(tidyUrl('https:/ann:pw@h.example/mcp'))).toBe(`https://${KEEP}@h.example/mcp`); });
  it('cleans every spelling out of messages', () => {
    const v = secretValues({ url: 'https://ann:p%40ss%21@h.example/?api_key=a%2Fb%2Bc', args: ['--password', 'cat"s1'] });
    expect(scrub('p@ss! p%40ss%21 a/b+c a%2Fb%2Bc {"x":"cat\\"s1"} category', v)).toBe(`${KEEP} ${KEEP} ${KEEP} ${KEEP} {"x":"${KEEP}"} category`);
  });
});

describe('the admin API', () => {
  let g: Awaited<ReturnType<typeof gateway>>, m: Running;
  const local = resolve(__dirname, 'fixtures/args.mjs');
  beforeAll(async () => { [g, m] = await Promise.all([gateway(), modern()]); });
  afterAll(async () => { await g.end(); await m.close(); });
  const everything = async (id: string) => JSON.stringify(await Promise.all(['connections', 'home', `connection/${id}`, 'activity'].map((p) => g.api('GET', p).then((r) => r.body))));
  const until_ = (id: string, s: string) => until(async () => (await g.api('GET', `connection/${id}`)).body.status === s);

  it('hides arguments everywhere, and the program still gets the real ones', async () => {
    await g.api('PATCH', 'settings', { logDetails: true });
    const args = [local, '--api-key', 'HIDDEN-one', '--token=HIDDEN-two', '--mode', 'fast'];
    const made = await g.api('POST', 'connections', { label: 'Args', transport: 'stdio', command: process.execPath, args });
    const id = made.body.id;
    expect(made.body.where).toContain(`--api-key ${KEEP} --token=${KEEP} --mode fast`);
    await until_(id, 'ready');
    const t = await g.api('POST', `connection/${id}/try`, { tool: 'args', arguments: { note: 'HIDDEN-one' } });
    expect(JSON.stringify(t.body)).toContain(KEEP);
    expect(JSON.stringify(t.body)).not.toContain('HIDDEN');
    const a = g.agent(), c = await g.connect(a.key);
    const r: any = await c.callTool({ name: 'args__args', arguments: {} }); // agents get answers untouched
    expect(JSON.parse(r.content[0].text)).toEqual(args.slice(1));
    await c.close();
    const d = (await g.api('GET', `connection/${id}`)).body;
    await until(async () => (await g.api('GET', `connection/${id}`)).body.log.includes('started with'));
    expect(await everything(id)).not.toContain('HIDDEN');
    expect(g.store.calls()[0].detail.output).not.toContain('HIDDEN');

    // save untouched, then change another part, then change the value
    const { secret } = d;
    expect((await g.api('PATCH', `connection/${id}`, { command: secret.command, args: secret.args, env: {} })).status).toBe(200);
    expect(g.store.secret(id).args).toEqual(args);
    await g.api('PATCH', `connection/${id}`, { args: [...secret.args.slice(0, -1), 'slow'] });
    expect(g.store.secret(id).args).toEqual([...args.slice(0, -1), 'slow']);
    await g.api('PATCH', `connection/${id}`, { args: secret.args.map((x: string) => (x === KEEP ? 'HIDDEN-new' : x)) });
    expect(g.store.secret(id).args).toEqual(args.map((x) => (x === 'HIDDEN-one' ? 'HIDDEN-new' : x)));
    const bad = await g.api('PATCH', `connection/${id}`, { args: [local, '--password', KEEP] });
    expect([bad.status, bad.body.error]).toEqual([400, expect.stringContaining('"password"')]);
    expect(JSON.stringify(g.store.secret(id))).not.toContain('•');
    await until_(id, 'ready');
    expect(await everything(id)).not.toContain('HIDDEN');
  });
  it('hides what a failing program prints', async () => {
    const { body: c } = await g.api('POST', 'connections', { label: 'Bad', transport: 'stdio', command: process.execPath, args: ['-e', 'console.error("cannot use " + process.argv.at(-1)); process.exit(1)', '--', '--password', 'HIDDEN pw'] });
    await until_(c.id, 'error');
    const all = await everything(c.id);
    expect(all).toContain(`cannot use ${KEEP}`);
    expect(all).not.toContain('HIDDEN');
    await g.api('DELETE', `connection/${c.id}`);
  });
  it('hides keys in an address, and still connects with them', async () => {
    const seen: any[] = [];
    const front = createServer((q, r) => {
      seen.push([q.url, q.headers.authorization]);
      const x = request(m.url, { method: q.method, headers: q.headers }, (y) => { r.writeHead(y.statusCode!, y.headers); y.pipe(r); });
      x.on('error', () => r.destroy());
      r.on('close', () => x.destroy());
      q.pipe(x);
    });
    await new Promise<void>((ok) => front.listen(0, '127.0.0.1', ok));
    const host = `127.0.0.1:${(front.address() as any).port}`, url = `http://ann:HIDDENpw@${host}/mcp?api_key=HIDDENkey&x=1`;
    const { body: c } = await g.api('POST', 'connections', { label: 'Url', transport: 'http', url, auth: 'none' });
    await until_(c.id, 'ready');
    expect(seen[0]).toEqual(['/mcp?api_key=HIDDENkey&x=1', `Basic ${btoa('ann:HIDDENpw')}`]);
    const s = (await g.api('GET', `connection/${c.id}`)).body.secret;
    expect(s.url).toBe(`http://${KEEP}@${host}/mcp?api_key=${KEEP}&x=1`);
    expect(await everything(c.id)).not.toContain('HIDDEN');
    await g.api('PATCH', `connection/${c.id}`, { url: s.url });
    expect(g.store.secret(c.id).url).toBe(url);
    await g.api('PATCH', `connection/${c.id}`, { url: s.url.replace('x=1', 'x=2') });
    expect(g.store.secret(c.id).url).toBe(url.replace('x=1', 'x=2'));
    expect((await g.api('PATCH', `connection/${c.id}`, { url: s.url.replace(host, 'evil.example') })).status).toBe(400);
    expect((await g.api('POST', 'connections', { label: 'Dots', transport: 'http', url: s.url })).status).toBe(400);
    await g.api('PATCH', `connection/${c.id}`, { url: s.url.replace(`api_key=${KEEP}`, 'api_key=HIDDENnew') });
    expect(g.store.secret(c.id).url).toBe(url.replace('HIDDENkey', 'HIDDENnew'));
    expect(await everything(c.id)).not.toContain('HIDDEN');
    await g.api('DELETE', `connection/${c.id}`);
    await new Promise((r) => { front.close(r); front.closeAllConnections(); });
  });
  it('hides secrets in the import list, and imports the real ones', async () => {
    const home = mkdtempSync(join(g.dir, 'home-')), before = process.env.FRUIT_GATEWAY_CLIENT_HOME;
    process.env.FRUIT_GATEWAY_CLIENT_HOME = home;
    try {
      const block = { mcpServers: { one: { command: 'no-such-program', args: ['--api-key', 'HIDDEN-imp'] }, two: { url: 'https://127.0.0.1:1/mcp?token=HIDDEN-imp' } } };
      writeFileSync(join(home, '.claude.json'), JSON.stringify(block));
      const found = await g.api('GET', 'import');
      const pasted = await g.api('POST', 'parse', { text: JSON.stringify(block) });
      expect([found.body.length, pasted.body.length]).toEqual([2, 2]);
      expect(JSON.stringify([found.body, pasted.body])).not.toContain('HIDDEN');
      const added = await g.api('POST', 'import', { ids: pasted.body.map((x: any) => x.id) });
      expect(JSON.stringify(added.body)).not.toContain('HIDDEN');
      expect(g.store.secret(added.body[0].id).args).toEqual(['--api-key', 'HIDDEN-imp']);
      expect(g.store.secret(added.body[1].id)).toMatchObject({ url: 'https://127.0.0.1:1/mcp?token=HIDDEN-imp', auth: 'none' });
    } finally { if (before === undefined) delete process.env.FRUIT_GATEWAY_CLIENT_HOME; else process.env.FRUIT_GATEWAY_CLIENT_HOME = before; }
  });
});
