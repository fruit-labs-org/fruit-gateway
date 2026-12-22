import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HELP = `Fruit Gateway: one local home for all your MCP servers.

  npx fruit-gateway                 start it and open the web page (Ctrl+C stops it)
  npx fruit-gateway connect         stdio bridge, for apps that only start local programs
  npx fruit-gateway status          is it running, and where
  npx fruit-gateway reset           delete everything it has stored on this computer

Options for start
  --port 4747            the port to use (remembered)
  --no-open              do not open the browser
  --data <folder>        where to keep its data (default ~/.fruit-gateway)
  --host 0.0.0.0         listen on the network; needs --public-url
  --public-url <https>   the address people use to reach it on your server

On a server you can also set FRUIT_GATEWAY_PUBLIC_URL, FRUIT_GATEWAY_UNLOCK_KEY
(a long random secret that unlocks the gateway after a restart) and
FRUIT_GATEWAY_TRUST_PROXY=1 (your proxy adds X-Forwarded-For, so wrong passwords
only slow down the visitor who typed them).`;

const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('-') ? args.shift()! : 'start';
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => { const i = args.findIndex((a) => a === `--${n}` || a.startsWith(`--${n}=`)); return i < 0 ? undefined : args[i].includes('=') ? args[i].slice(args[i].indexOf('=') + 1) : args[i + 1]; };
const die = (m: string): never => { console.error(m); process.exit(1); };

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) die(`Fruit Gateway needs Node.js 22.13 or newer. You have ${process.versions.node}. Get it from https://nodejs.org`);
// Node's built-in SQLite prints an "experimental" notice on some versions; it means nothing to users.
const warn = process.emitWarning;
process.emitWarning = ((w: any, ...r: any[]) => { if (!/SQLite/i.test(String(w?.message ?? w))) (warn as any).call(process, w, ...r); }) as any;

if (opt('data')) process.env.FRUIT_GATEWAY_HOME = resolve(opt('data')!);
const { homeDir, Store } = await import('../core/store.js');
const { VERSION } = await import('../core/upstream.js');
const runFile = join(homeDir(), 'run.json');

/** The gateway already running for this data folder, if any. */
async function running(): Promise<{ port: number; url: string } | undefined> {
  try {
    const r = JSON.parse(readFileSync(runFile, 'utf8'));
    const h: any = await (await fetch(`http://127.0.0.1:${r.port}/health`, { signal: AbortSignal.timeout(1500) })).json();
    return h.app === 'fruit-gateway' ? r : undefined;
  } catch { return undefined; }
}
function openBrowser(url: string) {
  const [c, a] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(c as string, a as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

if (flag('help') || flag('h') || args.includes('-h') || cmd === 'help') console.log(HELP);
else if (flag('version') || args.includes('-v')) console.log(VERSION);
else if (cmd === 'connect') {
  const key = process.env.FRUIT_GATEWAY_KEY || opt('key');
  if (!key) die('Set FRUIT_GATEWAY_KEY to an agent key from the Agents page.');
  const url = process.env.FRUIT_GATEWAY_URL || opt('url') || `http://127.0.0.1:${(await running())?.port ?? 4747}/mcp`;
  await (await import('./bridge.js')).bridge(url, key!);
} else if (cmd === 'status') {
  const r = await running();
  console.log(r ? `Fruit Gateway is running at ${r.url}` : 'Fruit Gateway is not running. Start it with: npx fruit-gateway');
  process.exitCode = r ? 0 : 1;
} else if (cmd === 'reset') {
  if (await running()) die('Stop Fruit Gateway first (Ctrl+C in its terminal).');
  if (!existsSync(join(homeDir(), 'gateway.db'))) die(`Nothing to delete in ${homeDir()}`);
  if (!flag('yes')) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const a = await rl.question(`This deletes every connection, login and key in ${homeDir()}. Type "delete" to go on: `);
    rl.close();
    if (a.trim() !== 'delete') die('Nothing was deleted.');
  }
  (await import('../core/keychain.js')).keychainDelete(homeDir());
  for (const f of ['gateway.db', 'gateway.db-wal', 'gateway.db-shm', 'device.key', 'run.json']) rmSync(join(homeDir(), f), { force: true });
  console.log('Deleted.');
} else if (cmd === 'start') await start();
else die(`Unknown command "${cmd}".\n\n${HELP}`);

async function start() {
  const { isLoopback, serve } = await import('../server/http.js');
  const { recoveryCode } = await import('../core/crypto.js');
  const { keychainGet } = await import('../core/keychain.js');
  const host = opt('host') ?? process.env.FRUIT_GATEWAY_HOST ?? '127.0.0.1';
  const publicUrl = (opt('public-url') ?? process.env.FRUIT_GATEWAY_PUBLIC_URL)?.replace(/\/+$/, '') || undefined;
  if (publicUrl) {
    let u: URL | undefined;
    try { u = new URL(publicUrl); } catch { /* reported below */ }
    if (!u || u.origin !== publicUrl || u.protocol !== 'https:') die('--public-url must be an https address without a path, like https://mcp.example.com');
  } else if (!isLoopback(host)) die('To listen on the network, also give the https address people will use:\n  npx fruit-gateway --host 0.0.0.0 --public-url https://mcp.example.com');

  const already = await running();
  if (already) {
    console.log(`Fruit Gateway is already running at ${already.url}`);
    if (!flag('no-open')) openBrowser(already.url);
    return;
  }
  const store = new Store();
  const port = Number(opt('port') ?? process.env.FRUIT_GATEWAY_PORT ?? store.meta('port') ?? 4747);
  if (!Number.isInteger(port) || port < 0 || port > 65535) die('That port is not valid.');

  const server = process.env.FRUIT_GATEWAY_UNLOCK_KEY;
  if (server && server.length < 20) die('FRUIT_GATEWAY_UNLOCK_KEY is too short. Use at least 20 random characters.');
  if (store.ready) {
    if (server && store.meta('wrap.server')) await store.unlock('server', server);
    if (!store.unlocked && store.meta('wrap.device')) { const k = keychainGet(store.dir); if (k) await store.unlock('device', k); }
  }

  const setupCode = recoveryCode(2);
  const uiDir = join(dirname(fileURLToPath(import.meta.url)), 'ui');
  const g = await serve({ store, host, port, publicUrl, trustProxy: !!publicUrl && process.env.FRUIT_GATEWAY_TRUST_PROXY === '1', setupCode, uiDir }).catch((e) => die(e?.code === 'EADDRINUSE' ? `Port ${port} is used by another program. Pick another one:\n  npx fruit-gateway --port ${port + 1}\nAgents you connected before will need to be connected again.` : `Could not start: ${e?.message ?? e}`));
  const real = (g.http.address() as any).port;
  if (!publicUrl) store.setMeta('port', String(real));
  writeFileSync(runFile, JSON.stringify({ pid: process.pid, port: real, url: g.url }));
  if (store.unlocked) g.api.opened();
  // Save the server secret's lock as soon as someone has unlocked the gateway once.
  if (server) { const t = setInterval(() => { if (store.unlocked) { clearInterval(t); if (!unlockedByServer) store.setSecret('server', server).catch(() => {}); } }, 1000); t.unref(); }
  const unlockedByServer = store.unlocked && !!server && !!store.meta('wrap.server');

  const link = store.ready ? g.url : `${g.url}/#/setup/${setupCode}`;
  console.log(`\n  Fruit Gateway ${VERSION}\n\n  Open     ${link}`);
  if (!store.ready) console.log(`  Code     ${setupCode}  (needed once, for the first setup)`);
  else if (!store.unlocked) console.log('  Locked   Enter your password on the page to unlock it.');
  console.log(`  Agents   ${g.url}/mcp\n  Data     ${store.dir}\n\n  Keep this window open. Press Ctrl+C to stop.\n`);
  if (!flag('no-open') && !publicUrl && process.stdout.isTTY) openBrowser(link);

  let stopping = false;
  const stop = async () => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log('\n  Stopping…');
    const late = setTimeout(() => process.exit(1), 8000);
    await g.close().catch(() => {});
    rmSync(runFile, { force: true });
    store.close();
    clearTimeout(late);
    console.log('  Fruit Gateway has stopped. Your settings are saved.');
    process.exit(0);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, stop);
}
