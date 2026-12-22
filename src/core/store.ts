// The local database (~/.fruit-gateway/gateway.db). Names and switches are plain; everything that
// can hold a secret (URLs, commands, headers, tokens, call details) is encrypted.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { cleanCode, newKey, open, recoveryCode, seal, unwrap, wrap } from './crypto.js';

export const homeDir = () => process.env.FRUIT_GATEWAY_HOME || join(homedir(), '.fruit-gateway');

export type Transport = 'stdio' | 'http' | 'sse' | 'auto';
/** The encrypted half of a connection. */
export interface Secret {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  auth?: 'none' | 'token' | 'oauth';
  token?: string;
  oauthApp?: string;
  scope?: string;
}
export interface ToolInfo { name: string; [k: string]: unknown }
export interface Catalog { tools: ToolInfo[]; resources: any[]; templates: any[]; prompts: any[]; instructions?: string; listed?: boolean }
export interface Connection {
  id: string; slug: string; label: string; provider: string; transport: Transport; enabled: boolean;
  offTools: string[]; catalog: Catalog; prints: Record<string, string>; changed: string[]; era?: string; created: number;
}
export interface Profile {
  id: string; name: string; mode: 'all' | 'search'; includeNew: boolean;
  /** Per connection: on or off, plus the tools switched off for this profile. */
  rules: Record<string, { on: boolean; off: string[] }>;
}
export interface Agent { id: string; name: string; client: string; profile: string; prefix: string; created: number; lastUsed: number | null; kind: 'key' | 'oauth' }
export interface Settings {
  name: string; logo: string; accent: string; theme: 'system' | 'light' | 'dark'; density: 'comfortable' | 'compact';
  logDetails: boolean; holdChanged: boolean; keepDays: number;
}
const DEFAULTS: Settings = { name: 'Fruit Gateway', logo: '', accent: '', theme: 'system', density: 'comfortable', logDetails: false, holdChanged: false, keepDays: 30 };
const EMPTY: Catalog = { tools: [], resources: [], templates: [], prompts: [] };

export class Locked extends Error {
  constructor() { super('Fruit Gateway is locked'); }
}

export class Store {
  readonly db: DatabaseSync;
  private key?: Buffer;

  constructor(readonly dir = homeDir()) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, 'gateway.db');
    this.db = new DatabaseSync(file);
    if (process.platform !== 'win32') { chmodSync(dir, 0o700); chmodSync(file, 0o600); }
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS connections(id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, label TEXT NOT NULL, provider TEXT NOT NULL,
        transport TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, off_tools TEXT NOT NULL DEFAULT '[]', catalog TEXT, prints TEXT NOT NULL DEFAULT '{}',
        changed TEXT NOT NULL DEFAULT '[]', era TEXT, secret TEXT NOT NULL, oauth TEXT, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS oauth_clients(k TEXT PRIMARY KEY, label TEXT NOT NULL, own INTEGER NOT NULL, secret TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL, include_new INTEGER NOT NULL, rules TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, name TEXT NOT NULL, client TEXT NOT NULL, profile TEXT NOT NULL REFERENCES profiles(id),
        hash TEXT NOT NULL, prefix TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER);
      CREATE TABLE IF NOT EXISTS grants(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, agent TEXT, data TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS calls(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, agent TEXT NOT NULL, conn TEXT NOT NULL, tool TEXT NOT NULL,
        kind TEXT NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL, detail TEXT);
      CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts);`);
  }

  private get(sql: string, ...a: SQLInputValue[]) { return this.db.prepare(sql).get(...a) as any; }
  private all(sql: string, ...a: SQLInputValue[]) { return this.db.prepare(sql).all(...a) as any[]; }
  private run(sql: string, ...a: SQLInputValue[]) { return this.db.prepare(sql).run(...a); }
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  meta(k: string): string | undefined { return this.get('SELECT v FROM meta WHERE k=?', k)?.v; }
  setMeta(k: string, v: string | null) {
    if (v === null) this.run('DELETE FROM meta WHERE k=?', k);
    else this.run('INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v);
  }

  // ---------- lock ----------
  get ready() { return !!this.meta('wrap.password'); }
  get unlocked() { return !!this.key; }
  lock() { this.key?.fill(0); this.key = undefined; }
  private need(): Buffer { if (!this.key) throw new Locked(); return this.key; }
  private seal(v: unknown, ctx: string) { return seal(this.need(), JSON.stringify(v), ctx); }
  private open<T>(s: string, ctx: string): T { return JSON.parse(open(this.need(), s, ctx)); }

  /** First run. Returns the recovery code, shown once. */
  async setup(email: string, password: string): Promise<string> {
    if (this.ready) throw new Error('Already set up');
    const key = newKey();
    const code = recoveryCode();
    const [a, b] = [await wrap(key, password, 'wrap.password'), await wrap(key, code, 'wrap.recovery')];
    if (this.ready) throw new Error('Already set up');
    this.tx(() => {
      this.setMeta('email', email);
      this.setMeta('wrap.password', a);
      this.setMeta('wrap.recovery', b);
      this.run('INSERT INTO profiles VALUES(?,?,?,?,?)', 'default', 'Everything', 'all', 1, '{}');
    });
    this.key = key;
    return code;
  }
  /** Checks a secret, and unlocks when it is right. */
  async unlock(how: 'password' | 'recovery' | 'device' | 'server', secret: string): Promise<boolean> {
    const w = this.meta('wrap.' + how);
    if (!w) return false;
    const key = await unwrap(w, how === 'recovery' ? cleanCode(secret) : secret, 'wrap.' + how);
    if (!key) return false;
    this.key ??= key;
    return true;
  }
  async setSecret(how: 'password' | 'device' | 'server', secret: string | null) {
    this.setMeta('wrap.' + how, secret === null ? null : await wrap(this.need(), secret, 'wrap.' + how));
  }
  async newRecoveryCode(): Promise<string> {
    const code = recoveryCode();
    this.setMeta('wrap.recovery', await wrap(this.need(), code, 'wrap.recovery'));
    return code;
  }

  // ---------- settings ----------
  settings(): Settings { return { ...DEFAULTS, ...JSON.parse(this.meta('settings') ?? '{}') }; }
  saveSettings(p: Partial<Settings>): Settings {
    const s = { ...this.settings(), ...p };
    this.setMeta('settings', JSON.stringify(s));
    return s;
  }

  // ---------- connections ----------
  private conn(r: any): Connection {
    return { id: r.id, slug: r.slug, label: r.label, provider: r.provider, transport: r.transport, enabled: !!r.enabled, offTools: JSON.parse(r.off_tools),
      catalog: r.catalog ? JSON.parse(r.catalog) : EMPTY, prints: JSON.parse(r.prints), changed: JSON.parse(r.changed), era: r.era ?? undefined, created: r.created };
  }
  connections(): Connection[] { return this.all('SELECT * FROM connections ORDER BY created, rowid').map((r) => this.conn(r)); }
  connection(id: string): Connection | undefined { const r = this.get('SELECT * FROM connections WHERE id=?', id); return r && this.conn(r); }
  /** "GitHub work" -> github_work, made unique. */
  freeSlug(label: string, except = ''): string {
    const base = label.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24).replace(/_+$/, '') || 'mcp';
    for (let i = 1; ; i++) {
      const s = i === 1 ? base : `${base}_${i}`;
      const r = this.get('SELECT id FROM connections WHERE slug=?', s);
      if (!r || r.id === except) return s;
    }
  }
  addConnection(p: { label: string; provider: string; transport: Transport; secret: Secret }): Connection {
    const id = randomUUID();
    this.run('INSERT INTO connections(id,slug,label,provider,transport,secret,created) VALUES(?,?,?,?,?,?,?)', id, this.freeSlug(p.label), p.label, p.provider, p.transport, this.seal(p.secret, `conn:${id}`), Date.now());
    return this.connection(id)!;
  }
  updateConnection(id: string, p: Partial<Pick<Connection, 'label' | 'slug' | 'transport' | 'enabled' | 'offTools' | 'catalog' | 'prints' | 'changed' | 'era'>>) {
    const c = this.connection(id);
    if (!c) return;
    const n = { ...c, ...p };
    this.run('UPDATE connections SET label=?,slug=?,transport=?,enabled=?,off_tools=?,catalog=?,prints=?,changed=?,era=? WHERE id=?',
      n.label, n.slug, n.transport, n.enabled ? 1 : 0, JSON.stringify(n.offTools), JSON.stringify(n.catalog), JSON.stringify(n.prints), JSON.stringify(n.changed), n.era ?? null, id);
  }
  deleteConnection(id: string) {
    this.tx(() => {
      this.run('DELETE FROM connections WHERE id=?', id);
      for (const p of this.profiles()) if (p.rules[id]) { delete p.rules[id]; this.saveProfile(p); }
    });
  }
  secret(id: string): Secret { return this.open(this.get('SELECT secret FROM connections WHERE id=?', id).secret, `conn:${id}`); }
  setConnSecret(id: string, s: Secret) { this.run('UPDATE connections SET secret=? WHERE id=?', this.seal(s, `conn:${id}`), id); }
  oauth<T = any>(id: string): T | undefined { const r = this.get('SELECT oauth FROM connections WHERE id=?', id); return r?.oauth ? this.open(r.oauth, `oauth:${id}`) : undefined; }
  setOauth(id: string, v: unknown) { this.run('UPDATE connections SET oauth=? WHERE id=?', v ? this.seal(v, `oauth:${id}`) : null, id); }

  // ---------- OAuth apps, shared by every account of a provider ----------
  oauthClient(k: string): any { const r = this.get('SELECT secret FROM oauth_clients WHERE k=?', k); return r && this.open(r.secret, `client:${k}`); }
  saveOauthClient(k: string, label: string, own: boolean, v: unknown) {
    this.run('INSERT INTO oauth_clients VALUES(?,?,?,?) ON CONFLICT(k) DO UPDATE SET label=excluded.label, own=excluded.own, secret=excluded.secret', k, label, own ? 1 : 0, this.seal(v, `client:${k}`));
  }
  deleteOauthClient(k: string) { this.run('DELETE FROM oauth_clients WHERE k=?', k); }
  oauthApps(): { id: string; label: string; clientId: string }[] {
    return this.all('SELECT * FROM oauth_clients WHERE own=1 ORDER BY label').map((r) => ({ id: r.k, label: r.label, clientId: this.open<any>(r.secret, `client:${r.k}`).client_id }));
  }

  // ---------- profiles and agents ----------
  private prof(r: any): Profile { return { id: r.id, name: r.name, mode: r.mode, includeNew: !!r.include_new, rules: JSON.parse(r.rules) }; }
  profiles(): Profile[] { return this.all('SELECT * FROM profiles ORDER BY rowid').map((r) => this.prof(r)); }
  profile(id: string): Profile | undefined { const r = this.get('SELECT * FROM profiles WHERE id=?', id); return r && this.prof(r); }
  saveProfile(p: Omit<Profile, 'id'> & { id?: string }): Profile {
    const id = p.id ?? randomUUID();
    this.run('INSERT INTO profiles VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, mode=excluded.mode, include_new=excluded.include_new, rules=excluded.rules', id, p.name, p.mode, p.includeNew ? 1 : 0, JSON.stringify(p.rules));
    return this.profile(id)!;
  }
  deleteProfile(id: string) {
    this.tx(() => { this.run("UPDATE agents SET profile='default' WHERE profile=?", id); this.run('DELETE FROM profiles WHERE id=?', id); });
  }
  private agentRow(r: any): Agent { return { id: r.id, name: r.name, client: r.client, profile: r.profile, prefix: r.prefix, created: r.created, lastUsed: r.last_used, kind: r.kind }; }
  agents(): Agent[] { return this.all('SELECT * FROM agents ORDER BY created, rowid').map((r) => this.agentRow(r)); }
  agent(id: string): Agent | undefined { const r = this.get('SELECT * FROM agents WHERE id=?', id); return r && this.agentRow(r); }
  agentByHash(hash: string): Agent | undefined { const r = this.get("SELECT * FROM agents WHERE hash=? AND kind='key'", hash); return r && this.agentRow(r); }
  addAgent(p: { name: string; client: string; profile: string; hash: string; prefix: string; kind: 'key' | 'oauth' }): Agent {
    const id = randomUUID();
    this.run('INSERT INTO agents VALUES(?,?,?,?,?,?,?,?,NULL)', id, p.name, p.client, p.profile, p.hash, p.prefix, p.kind, Date.now());
    return this.agent(id)!;
  }
  updateAgent(id: string, p: { name?: string; profile?: string }) {
    const a = this.agent(id);
    if (a) this.run('UPDATE agents SET name=?, profile=? WHERE id=?', p.name ?? a.name, p.profile ?? a.profile, id);
  }
  touchAgent(id: string) { this.run('UPDATE agents SET last_used=? WHERE id=?', Date.now(), id); }
  deleteAgent(id: string) { this.tx(() => { this.run('DELETE FROM grants WHERE agent=?', id); this.run('DELETE FROM agents WHERE id=?', id); }); }

  // ---------- sign-in grants handed to remote agents (hashes only) ----------
  putGrant(hash: string, kind: string, agent: string | null, data: unknown, ttlMs: number) {
    this.run('DELETE FROM grants WHERE expires<?', Date.now());
    this.run('INSERT INTO grants VALUES(?,?,?,?,?)', hash, kind, agent, JSON.stringify(data), Date.now() + ttlMs);
  }
  grant(hash: string, kind: string): { agent: string | null; data: any } | undefined {
    const r = this.get('SELECT * FROM grants WHERE hash=? AND kind=? AND expires>?', hash, kind, Date.now());
    return r && { agent: r.agent, data: JSON.parse(r.data) };
  }
  /** Keeps at most `max` short-lived grants of a kind; ones approved for longer are left alone. */
  trimGrants(kind: string, max: number, ttlMs: number) {
    const soon = Date.now() + ttlMs;
    this.run('DELETE FROM grants WHERE kind=? AND expires<=? AND hash NOT IN (SELECT hash FROM grants WHERE kind=? AND expires<=? ORDER BY expires DESC, rowid DESC LIMIT ?)', kind, soon, kind, soon, max - 1);
  }
  takeGrant(hash: string, kind: string) {
    const g = this.grant(hash, kind);
    return g && this.run('DELETE FROM grants WHERE hash=? AND kind=?', hash, kind).changes ? g : undefined;
  }

  // ---------- activity ----------
  log(c: { agent: string; conn: string; tool: string; kind: string; ok: boolean; ms: number; detail?: unknown }) {
    this.run('INSERT INTO calls(ts,agent,conn,tool,kind,ok,ms,detail) VALUES(?,?,?,?,?,?,?,?)', Date.now(), c.agent, c.conn, c.tool, c.kind, c.ok ? 1 : 0, Math.round(c.ms),
      c.detail !== undefined && this.unlocked ? this.seal(c.detail, 'call') : null);
  }
  calls(o: { limit?: number; before?: number; conn?: string; agent?: string; failed?: boolean } = {}) {
    const w: string[] = [], a: SQLInputValue[] = [];
    if (o.before) { w.push('id<?'); a.push(o.before); }
    if (o.conn) { w.push('conn=?'); a.push(o.conn); }
    if (o.agent) { w.push('agent=?'); a.push(o.agent); }
    if (o.failed) w.push('ok=0');
    return this.all(`SELECT * FROM calls ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, ...a, Math.min(o.limit ?? 100, 500))
      .map((r) => ({ id: r.id, ts: r.ts, agent: r.agent, conn: r.conn, tool: r.tool, kind: r.kind, ok: !!r.ok, ms: r.ms, detail: r.detail ? this.open<any>(r.detail, 'call') : undefined }));
  }
  /** Calls per day for the last `days` days, oldest first, in local time. */
  perDay(days: number): { day: string; ok: number; failed: number }[] {
    const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - days + 1);
    const rows = this.all("SELECT date(ts/1000,'unixepoch','localtime') d, sum(ok) ok, count(*) n FROM calls WHERE ts>=? GROUP BY d", start.getTime());
    return Array.from({ length: days }, (_, i) => {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const r = rows.find((x) => x.d === day);
      return { day, ok: r?.ok ?? 0, failed: r ? r.n - r.ok : 0 };
    });
  }
  prune() { this.run('DELETE FROM calls WHERE ts<?', Date.now() - this.settings().keepDays * 864e5); }
  clearCalls() { this.run('DELETE FROM calls'); }

  // ---------- backup ----------
  dump() {
    return {
      settings: this.settings(),
      connections: this.connections().map((c) => ({ ...c, secret: this.secret(c.id), oauth: this.oauth(c.id) })),
      clients: this.all('SELECT * FROM oauth_clients').map((r) => ({ k: r.k, label: r.label, own: !!r.own, value: this.open(r.secret, `client:${r.k}`) })),
      profiles: this.profiles(),
      agents: this.all("SELECT * FROM agents WHERE kind='key'"),
    };
  }
  /** Replaces connections, profiles, agents and settings with the backup's. */
  restore(d: ReturnType<Store['dump']>) {
    this.need();
    this.tx(() => {
      this.db.exec('DELETE FROM grants; DELETE FROM agents; DELETE FROM profiles; DELETE FROM connections; DELETE FROM oauth_clients;');
      this.setMeta('settings', JSON.stringify({ ...DEFAULTS, ...d.settings }));
      for (const c of d.connections) {
        this.run('INSERT INTO connections(id,slug,label,provider,transport,secret,created) VALUES(?,?,?,?,?,?,?)', c.id, c.slug, c.label, c.provider, c.transport, this.seal(c.secret, `conn:${c.id}`), c.created);
        this.updateConnection(c.id, c);
        if (c.oauth) this.setOauth(c.id, c.oauth);
      }
      for (const c of d.clients) this.saveOauthClient(c.k, c.label, c.own, c.value);
      for (const p of d.profiles) this.saveProfile(p);
      if (!this.profile('default')) this.saveProfile({ id: 'default', name: 'Everything', mode: 'all', includeNew: true, rules: {} });
      for (const a of d.agents) this.run('INSERT INTO agents VALUES(?,?,?,?,?,?,?,?,?)', a.id, a.name, a.client, a.profile, a.hash, a.prefix, a.kind, a.created, a.last_used);
    });
  }
  close() { this.lock(); this.db.close(); }
}
