// One connected MCP server (one account). Starts it, keeps it alive, and caches what it offers.
import { Client, SSEClientTransport, SdkHttpError, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';
import { sha256 } from './crypto.js';
import { maskText, scrub, secretValues } from './mask.js';
import { NeedsSignIn, type OAuth } from './oauth.js';
import type { Catalog, Connection, Store } from './store.js';

declare const __VERSION__: string;
export const VERSION = typeof __VERSION__ === 'string' ? __VERSION__ : '0.0.0';
export type Status = 'off' | 'starting' | 'ready' | 'signin' | 'error';
const CALL = { timeout: 10 * 60e3, resetTimeoutOnProgress: true };
const START = { timeout: 60e3 };
// A gateway passes answers through; the agent validates them.
const passThrough = { getValidator: () => (input: unknown) => ({ valid: true as const, data: input as any, errorMessage: undefined }) };
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

export const print = (t: any) => sha256(JSON.stringify([t.description ?? '', t.inputSchema ?? {}])).slice(0, 16);
const isSignIn = (e: any): boolean => e instanceof NeedsSignIn || e instanceof UnauthorizedError || (e instanceof SdkHttpError && e.status === 401) || (!!e?.cause && isSignIn(e.cause));
export const plain = (e: any): string => {
  const m = String(e?.message ?? e).replace(/\s+/g, ' ').trim();
  const code = e?.code ?? e?.cause?.code;
  if (code === 'ENOENT') return 'Command not found. Check that it is installed on this computer.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'Address not found. Check the URL and your internet connection.';
  if (code === 'ECONNREFUSED') return 'Nothing is running at that address.';
  return m.slice(0, 400) || 'Unknown error';
};

export class Upstream {
  status: Status = 'off';
  error = '';
  since = 0;
  stderr = '';
  protocol = '';
  server?: { name?: string; version?: string };
  /** Secret values this connection has used since the start, so old output stays clean after an edit. */
  readonly known = new Set<string>();
  private client?: Client;
  private starting?: Promise<Client>;
  private retry?: NodeJS.Timeout;
  private fails = 0;
  private stopped = false;
  private relist?: NodeJS.Timeout;

  constructor(readonly id: string, private store: Store, private oauth: OAuth, private changed: () => void) {}
  private get conn(): Connection { return this.store.connection(this.id)!; }
  private set(s: Status, error = '') { this.status = s; this.error = this.clean(error); this.since = Date.now(); this.changed(); }

  private clean(text: string): string {
    if (this.store.unlocked && this.store.connection(this.id)) for (const v of secretValues(this.store.secret(this.id))) this.known.add(v);
    return maskText(scrub(text, [...this.known].sort((a, b) => b.length - a.length)));
  }
  /** Agents, the log and the page all show this message. */
  private tidy(e: any) { try { if (typeof e?.message === 'string') e.message = this.clean(e.message); } catch { /* a fixed message */ } return e; }
  /** What the program printed. More is kept than shown, so a secret is never cut in half at the start. */
  get log(): string { return this.clean(this.stderr).slice(-8000); }

  /** A connected client, starting the server when needed. */
  ensure(): Promise<Client> {
    if (this.client && this.status === 'ready') return Promise.resolve(this.client);
    this.stopped = false;
    clearTimeout(this.retry);
    return (this.starting ??= this.start().finally(() => (this.starting = undefined)));
  }

  private async start(): Promise<Client> {
    this.set('starting');
    try {
      const c = await this.connect();
      if (this.stopped) { await c.close().catch(() => {}); throw new Error('Stopped'); }
      this.client = c;
      c.onclose = () => this.dropped(c);
      this.server = c.getServerVersion();
      this.protocol = c.getNegotiatedProtocolVersion() ?? '';
      await this.list(c);
      this.fails = 0;
      this.set('ready');
      return c;
    } catch (e) {
      this.tidy(e);
      const c = this.client;
      this.client = undefined;
      await c?.close().catch(() => {});
      if (!this.stopped) {
        if (isSignIn(e)) this.set('signin', 'Sign in needed');
        else { this.set('error', plain(e)); this.later(); }
      }
      throw e;
    }
  }

  private async connect(): Promise<Client> {
    const conn = this.conn;
    const s = this.store.secret(this.id);
    const make = () => new Client({ name: 'fruit-gateway', title: 'Fruit Gateway', version: VERSION } as any, {
      versionNegotiation: { mode: 'auto', probe: { timeoutMs: 20e3 } }, jsonSchemaValidator: passThrough as any, logger: quiet as any,
      listChanged: Object.fromEntries(['tools', 'prompts', 'resources'].map((k) => [k, { autoRefresh: false, onChanged: () => this.relistSoon() }])) as any,
    });
    const link = async (transport: () => any) => {
      // Remember which MCP generation the server speaks, so local servers are not started twice.
      const prior = conn.era === 'legacy' ? ({ kind: 'legacy' } as const) : undefined;
      let c = make();
      try {
        await c.connect(transport(), { ...START, prior });
      } catch (e) {
        await c.close().catch(() => {});
        if (!prior || isSignIn(e)) throw e;
        c = make();
        await c.connect(transport(), START);
      }
      const era = c.getProtocolEra();
      if (era !== conn.era) this.store.updateConnection(this.id, { era });
      return c;
    };

    this.stderr = '';
    if (conn.transport === 'stdio') {
      if (!s.command) throw new Error('No command set');
      return link(() => {
        const t = new StdioClientTransport({ command: s.command!, args: s.args ?? [], env: { ...getDefaultEnvironment(), ...(s.env ?? {}) }, cwd: s.cwd || undefined, stderr: 'pipe' });
        t.stderr?.on('data', (d: Buffer) => (this.stderr = (this.stderr + d).slice(-16000)));
        return t;
      }).catch((e) => {
        this.tidy(e);
        const tail = this.log.trim().split('\n').slice(-3).join(' ').slice(-300);
        throw tail && !e.code?.startsWith?.('ENOENT') ? new Error(`${plain(e)} Last output: ${tail}`) : e;
      });
    }

    const url = new URL(s.url!);
    const basic: Record<string, string> = {};
    if (url.username || url.password) {
      // fetch refuses addresses with a login in them, so it travels as the header it stands for.
      const plainText = (t: string) => { try { return decodeURIComponent(t); } catch { return t; } };
      if (s.auth !== 'oauth' && !Object.keys(s.headers ?? {}).some((k) => k.toLowerCase() === 'authorization')) basic.Authorization = `Basic ${Buffer.from(`${plainText(url.username)}:${plainText(url.password)}`).toString('base64')}`;
      url.username = url.password = '';
    }
    const headers = { ...basic, ...(s.headers ?? {}), ...(s.auth === 'token' && s.token ? { Authorization: `Bearer ${s.token}` } : {}) };
    const login = s.auth === 'oauth' ? this.oauth.transportAuth(this.id, url.href) : undefined;
    const opts: any = { requestInit: { headers }, ...(login ? { authProvider: { token: login.token, onUnauthorized: login.onUnauthorized }, fetch: login.fetch } : {}) };
    const http = () => new StreamableHTTPClientTransport(url, { ...opts, reconnectionOptions: { maxRetries: 5, initialReconnectionDelay: 1000, maxReconnectionDelay: 30000, reconnectionDelayGrowFactor: 1.5 } });
    const sse = () => new SSEClientTransport(url, opts);
    if (conn.transport === 'sse') return link(sse);
    if (conn.transport === 'http') return link(http);
    try {
      return await link(http);
    } catch (e) {
      if (isSignIn(e)) throw e;
      try {
        const c = await link(sse);
        this.store.updateConnection(this.id, { transport: 'sse' });
        return c;
      } catch (e2) {
        throw isSignIn(e2) ? e2 : e; // the first error describes the usual transport
      }
    }
  }

  private async list(c: Client) {
    const cap = c.getServerCapabilities() ?? {};
    // A server may advertise a list it does not implement: treat that as empty.
    const soft = async <T>(on: unknown, f: () => Promise<T>, none: T) => { if (!on) return none; try { return await f(); } catch (e: any) { if (e?.code === -32601) return none; throw e; } };
    const [tools, res, tpl, prompts] = await Promise.all([
      soft(cap.tools, async () => (await c.listTools(undefined, START)).tools as any[], []),
      soft(cap.resources, async () => (await c.listResources(undefined, START)).resources as any[], []),
      soft(cap.resources, async () => (await c.listResourceTemplates(undefined, START)).resourceTemplates as any[], []),
      soft(cap.prompts, async () => (await c.listPrompts(undefined, START)).prompts as any[], []),
    ]);
    const catalog: Catalog = { tools, resources: res, templates: tpl, prompts, instructions: c.getInstructions()?.slice(0, 1500), listed: true };
    const conn = this.conn;
    const prints = { ...conn.prints };
    const changed = new Set(conn.changed);
    const holdNew = !!conn.catalog.listed && this.store.settings().holdChanged;
    for (const t of tools) {
      const p = print(t);
      if (!prints[t.name] && holdNew) changed.add(t.name); // arrived later: wait until it is accepted
      else if (!prints[t.name]) { prints[t.name] = p; changed.delete(t.name); } // the version you accepted
      else if (prints[t.name] !== p) changed.add(t.name);
      else changed.delete(t.name);
    }
    this.store.updateConnection(this.id, { catalog, prints, changed: [...changed].filter((n) => tools.some((t) => t.name === n)) });
  }
  private relistSoon() {
    clearTimeout(this.relist);
    this.relist = setTimeout(() => { const c = this.client; if (c) this.list(c).then(this.changed, () => {}); }, 300);
  }

  private dropped(c: Client) {
    if (this.client !== c || this.stopped) return;
    this.client = undefined;
    const tail = this.log.trim().split('\n').pop()?.slice(0, 200);
    this.set('error', `The server stopped${tail ? `: ${tail}` : ''}`);
    this.later();
  }
  private later() {
    if (this.stopped || this.fails >= 6) return;
    const wait = Math.min(2000 * 3 ** this.fails++, 5 * 60e3);
    this.retry = setTimeout(() => this.ensure().catch(() => {}), wait);
    this.retry.unref();
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearTimeout(this.relist);
    this.fails = 0;
    const c = this.client;
    this.client = undefined;
    this.set('off');
    await Promise.all([c?.close().catch(() => {}), this.starting?.catch(() => {})]);
  }
  async restart() {
    await this.stop();
    return this.ensure();
  }

  /** Runs one request. Reconnects first if needed; repeats only when the server says it never saw the session. */
  async use<T>(fn: (c: Client, o: typeof CALL) => Promise<T>): Promise<T> {
    const c = await this.ensure();
    try {
      return await fn(c, CALL);
    } catch (e: any) {
      if (isSignIn(e)) { this.client = undefined; c.close().catch(() => {}); this.set('signin', 'Sign in needed'); throw new NeedsSignIn(); }
      if (e instanceof SdkHttpError && e.status === 404 && this.client === c) {
        this.client = undefined;
        this.status = 'off';
        c.close().catch(() => {});
        return fn(await this.ensure(), CALL).catch((e2) => { throw this.tidy(e2); });
      }
      throw this.tidy(e);
    }
  }
}
