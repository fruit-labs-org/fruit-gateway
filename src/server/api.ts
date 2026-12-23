// The admin API behind the web UI. Every route needs a signed-in session except the ones marked open.
import { apps, connectApp, importable, parsePasted, snippet, type Found } from '../cli/clients.js';
import { sha256, token, unwrap, wrap, seal, open, newKey } from '../core/crypto.js';
import type { Hub } from '../core/hub.js';
import { KEEP, MaskError, maskArgs, maskText, restoreArgs, restoreText, scrubAll, tidyUrl } from '../core/mask.js';
import { keychainDelete, keychainName, keychainSet } from '../core/keychain.js';
import { PROVIDERS, providerFor } from '../core/providers.js';
import type { Connection, Secret, Settings, Store, Transport } from '../core/store.js';
import { VERSION } from '../core/upstream.js';
import type { AgentAuth } from './agents-oauth.js';

export class Fail extends Error { constructor(readonly status: number, msg: string) { super(msg); } }
export interface Ctx { method: string; path: string[]; query: URLSearchParams; body: any; ip: string; session?: string; signedIn: boolean; setCookie(id: string | null): void }
export interface Opts { local: boolean; base: () => string; setupCode: string }

const str = (v: unknown, name: string, max = 200): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Fail(400, `${name} is required`);
  if (v.length > max) throw new Fail(400, `${name} is too long`);
  return v.trim();
};
const password = (v: unknown): string => {
  if (typeof v !== 'string' || v.length < 10) throw new Fail(400, 'Use at least 10 characters for the password');
  if (v.length > 500) throw new Fail(400, 'That password is too long');
  return v;
};
const mask = (o: Record<string, string> = {}) => Object.fromEntries(Object.keys(o).map((k) => [k, KEEP]));
const merge = (next: any, old: Record<string, string> = {}) => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(next ?? {})) {
    if (!k.trim() || typeof v !== 'string') continue;
    if (v === KEEP && old[k] === undefined) throw new Fail(400, `Enter the value of "${k.trim().slice(0, 40)}" again. A saved value belongs to its old name.`);
    out[k.trim()] = v === KEEP ? old[k] : v;
  }
  return out;
};

/** Dots that stand for a saved value become that value again. Dots are never saved. */
const real = <T>(f: () => T): T => { try { return f(); } catch (e) { throw e instanceof MaskError ? new Fail(400, e.message) : e; } };
const program = (s: Secret) => [maskText(s.command ?? ''), ...maskArgs(s.args)].join(' ');

function readSecret(b: any, transport: Transport, old: Secret = {}): Secret {
  if (transport === 'stdio') {
    const args = b.args ?? old.args ?? [];
    if (!Array.isArray(args) || !args.every((a: unknown) => typeof a === 'string')) throw new Fail(400, 'Arguments must be a list of text');
    const command = b.command === undefined ? old.command : typeof b.command === 'string' ? real(() => restoreText(b.command, old.command)) : b.command;
    return { command: str(command, 'Command', 1000), args: b.args ? real(() => restoreArgs(args, old.args)) : args, env: merge(b.env ?? mask(old.env), old.env), cwd: typeof b.cwd === 'string' ? b.cwd.trim() || undefined : old.cwd };
  }
  const was = old.url && tidyUrl(old.url);
  const url = b.url === undefined ? str(old.url, 'Address', 4000) : real(() => restoreText(tidyUrl(str(b.url, 'Address', 4000)), was));
  let u: URL;
  try { u = new URL(url); } catch { throw new Fail(400, 'That address is not valid. It should start with https://'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Fail(400, 'The address must start with https:// or http://');
  // Saved credentials never follow a connection to a different server.
  const moved = !!old.url && new URL(old.url).origin !== u.origin;
  const headers = merge(b.headers ?? (moved ? {} : mask(old.headers)), old.headers);
  for (const [k, v] of Object.entries(headers)) if (!/^[\w!#$%&'*+.^`|~-]+$/.test(k) || /[\r\n\0]/.test(v)) throw new Fail(400, `The header "${k.slice(0, 40)}" is not valid`);
  const auth = ['none', 'token', 'oauth'].includes(b.auth) ? b.auth : (old.auth ?? 'none');
  const tok = b.token === KEEP || b.token === undefined ? (moved ? undefined : old.token) : String(b.token).trim();
  if (auth === 'token' && !tok) throw new Fail(400, 'Paste the access token');
  if (moved && Object.entries(b.headers ?? {}).some(([, v]) => v === KEEP)) throw new Fail(400, 'The address now points to another server. Enter the header values again.');
  return { url, headers, auth, token: auth === 'token' ? tok : undefined, oauthApp: (b.oauthApp ?? old.oauthApp) || undefined, scope: (b.scope ?? old.scope) || undefined };
}

export class Api {
  sessions = new Map<string, number>();
  private tries = new Map<string, { n: number; until: number; last: number }>();
  private found = new Map<string, Found>();
  constructor(private store: Store, private hub: Hub, private agentAuth: AgentAuth, private o: Opts) {}

  // ---------- sessions ----------
  valid(id?: string): boolean {
    const until = id ? this.sessions.get(sha256(id)) : undefined;
    if (!until || until < Date.now()) return false;
    this.sessions.set(sha256(id!), Date.now() + 12 * 3600e3);
    return true;
  }
  private signIn(c: Ctx) { const id = token(); this.sessions.set(sha256(id), Date.now() + 12 * 3600e3); c.setCookie(id); }
  private async guarded<T>(who: string, check: () => Promise<T | false>, wrong: string): Promise<T> {
    const now = Date.now();
    for (const [k, t] of this.tries) if (t.last < now - 3600e3) this.tries.delete(k);
    const t = this.tries.get(who) ?? { n: 0, until: 0, last: now };
    if (t.until > now) throw new Fail(429, `Too many tries. Wait ${Math.ceil((t.until - now) / 1000)} seconds.`);
    // Count the try before checking, so parallel guesses cannot slip through.
    t.n++;
    t.last = now;
    t.until = t.n >= 5 ? now + Math.min(30e3 * 2 ** (t.n - 5), 15 * 60e3) : 0;
    this.tries.set(who, t);
    const r = await check();
    if (r === false) throw new Fail(401, wrong);
    this.tries.delete(who);
    return r;
  }
  private confirm(c: Ctx) {
    // Someone who is signed in is counted by session, so strangers cannot lock them out.
    return this.guarded(`session:${sha256(c.session ?? '')}`, async () => (await this.store.unlock('password', String(c.body?.password ?? ''))) || false, 'That password is not right');
  }
  opened() { this.store.prune(); this.hub.startAll(); this.hub.changed(); }

  private view(c: Connection) {
    const u = this.hub.ups.get(c.id);
    const s = this.store.secret(c.id);
    return {
      id: c.id, slug: c.slug, label: c.label, provider: c.provider, color: PROVIDERS.find((q) => q.id === c.provider)?.color, transport: c.transport, enabled: c.enabled, status: c.enabled ? (u?.status ?? 'off') : 'off', error: c.enabled ? (u?.error ?? '') : '',
      tools: c.catalog.tools.length, resources: c.catalog.resources.length + c.catalog.templates.length, prompts: c.catalog.prompts.length, changed: c.changed.length,
      where: c.transport === 'stdio' ? program(s) : new URL(s.url!).host, auth: s.auth ?? 'none', signedIn: s.auth === 'oauth' && this.hub.oauth.signedIn(c.id), created: c.created,
    };
  }
  private conn(id: string): Connection { const c = this.store.connection(id); if (!c) throw new Fail(404, 'That connection no longer exists'); return c; }
  private start(id: string) { this.hub.up(id).ensure().catch(() => {}); }
  private endpoint() { return `${this.o.base()}/mcp`; }

  async handle(c: Ctx): Promise<unknown> {
    const { method: m, body: b } = c;
    const p = [c.path[0] ?? '', c.path[1] ?? '', c.path[2] ?? ''];
    const at = `${m} ${p[0]}`;
    const s = this.store;

    // ---------- open routes ----------
    if (at === 'GET state') {
      const { name, logo, accent, theme, density } = s.settings();
      return { ready: s.ready, unlocked: s.unlocked, signedIn: c.signedIn, version: VERSION, local: this.o.local, look: { name, logo, accent, theme, density } };
    }
    if (at === 'POST setup') {
      if (s.ready) throw new Fail(409, 'This gateway is already set up');
      const email = str(b.email, 'Email', 254);
      if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Fail(400, 'That email does not look right');
      const pw = password(b.password);
      const code = await this.guarded(c.ip, async () => (sha256(String(b.code ?? '').trim().toUpperCase()) === sha256(this.o.setupCode) ? s.setup(email, pw) : false), 'That setup code is not right. It is shown in the terminal.');
      this.signIn(c);
      this.opened();
      return { recovery: code };
    }
    if (at === 'POST login') {
      await this.guarded(c.ip, async () => {
        const ok = await s.unlock('password', String(b.password ?? ''));
        return ok && String(b.email ?? '').trim().toLowerCase() === s.meta('email')?.toLowerCase();
      }, 'The email or password is not right');
      this.signIn(c);
      this.opened();
      return {};
    }
    if (at === 'POST recover') {
      const pw = password(b.password);
      await this.guarded(`recover:${c.ip}`, async () => (await s.unlock('recovery', String(b.code ?? ''))) || false, 'That recovery code is not right');
      await s.setSecret('password', pw);
      const code = await s.newRecoveryCode();
      this.sessions.clear();
      this.signIn(c);
      this.opened();
      return { recovery: code, email: s.meta('email') };
    }
    if (!c.signedIn) throw new Fail(401, 'Sign in first');
    if (at === 'POST logout') { c.setCookie(null); this.sessions.delete(sha256(c.session!)); return {}; }
    if (!s.unlocked) throw new Fail(423, 'The gateway is locked');

    switch (at) {
      case 'POST lock': await this.hub.stopAll(); s.lock(); this.sessions.clear(); c.setCookie(null); this.hub.changed(); return {};
      case 'GET home': {
        const list = s.connections().map((x) => this.view(x));
        return { endpoint: this.endpoint(), connections: list, agents: s.agents().length, used: s.agents().some((a) => a.lastUsed), days: s.perDay(14), recent: scrubAll(s.calls({ limit: 6 }).map(({ detail, ...r }) => r), this.hub.known()), tools: this.hub.tools(s.profile('default')!).length };
      }
      case 'GET providers': return PROVIDERS;
      case 'GET connections': return s.connections().map((x) => this.view(x));
      case 'GET connection': {
        const x = this.conn(p[1]), sec = s.secret(x.id), u = this.hub.ups.get(x.id), known = this.hub.known(x.id);
        return { ...this.view(x), secret: { ...sec, ...(sec.command !== undefined ? { command: maskText(sec.command), args: maskArgs(sec.args) } : {}), ...(sec.url ? { url: maskText(tidyUrl(sec.url)) } : {}), env: mask(sec.env), headers: mask(sec.headers), token: sec.token ? KEEP : '' }, log: u?.log ?? '', server: scrubAll(u?.server, known), protocol: u?.protocol, offTools: x.offTools, changedTools: x.changed,
          toolList: x.catalog.tools.map((t: any) => ({ name: t.name, title: scrubAll(t.title ?? t.annotations?.title, known), description: scrubAll(t.description ?? '', known), schema: scrubAll(t.inputSchema, known), readOnly: !!t.annotations?.readOnlyHint, destructive: t.annotations?.destructiveHint === true })) };
      }
      case 'POST connections': {
        const transport: Transport = ['stdio', 'http', 'sse', 'auto'].includes(b.transport) ? b.transport : 'auto';
        const secret = readSecret(b, transport);
        const x = s.addConnection({ label: str(b.label, 'Name', 60), provider: PROVIDERS.some((q) => q.id === b.provider) ? b.provider : providerFor(secret.url, secret.args), transport, secret });
        this.start(x.id);
        this.hub.changed();
        return this.view(x);
      }
      case 'PATCH connection': {
        const x = this.conn(p[1]);
        const next: any = {};
        if (b.label !== undefined) next.label = str(b.label, 'Name', 60);
        if (b.slug !== undefined && b.slug !== x.slug) {
          const slug = str(b.slug, 'Tool prefix', 24);
          if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(slug)) throw new Fail(400, 'The tool prefix can use a-z, 0-9 and single underscores');
          if (s.freeSlug(slug, x.id) !== slug) throw new Fail(409, 'Another connection already uses that prefix');
          next.slug = slug;
        }
        if (Array.isArray(b.offTools)) next.offTools = b.offTools.filter((t: unknown) => typeof t === 'string');
        if (typeof b.enabled === 'boolean') next.enabled = b.enabled;
        const touch = ['transport', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'auth', 'token', 'oauthApp', 'scope'].some((k) => b[k] !== undefined);
        if (touch) {
          const transport: Transport = b.transport ?? x.transport;
          if (!['stdio', 'http', 'sse', 'auto'].includes(transport)) throw new Fail(400, 'Unknown connection type');
          const old = s.secret(x.id);
          const sec = readSecret(b, transport, old);
          if (sec.url !== old.url) s.setOauth(x.id, null);
          s.setConnSecret(x.id, sec);
          Object.assign(next, { transport, era: null });
        }
        s.updateConnection(x.id, next);
        if (next.enabled === false) await this.hub.up(x.id).stop();
        else if (touch) this.hub.up(x.id).restart().catch(() => {});
        else if (next.enabled) this.start(x.id);
        this.hub.changed();
        return this.view(this.conn(x.id));
      }
      case 'DELETE connection': this.conn(p[1]); await this.hub.remove(p[1]); return {};
      case 'POST connection': {
        const x = this.conn(p[1]);
        if (p[2] === 'restart') { this.hub.up(x.id).restart().catch(() => {}); return {}; }
        if (p[2] === 'accept') { this.hub.accept(x.id, b.tools); return {}; }
        if (p[2] === 'signout') { await this.hub.up(x.id).stop(); this.hub.oauth.signOut(x.id); this.start(x.id); return {}; }
        if (p[2] === 'signin') {
          const sec = s.secret(x.id);
          if (!sec.url) throw new Fail(400, 'Local MCPs do not use browser sign-in');
          if (sec.auth !== 'oauth') s.setConnSecret(x.id, { ...sec, auth: 'oauth' });
          try { return { url: await this.hub.oauth.begin(x.id, sec.url) }; }
          catch (e: any) {
            const none = /registration|register/i.test(String(e?.message));
            throw new Fail(502, none ? 'This provider does not let apps register themselves. Add your own OAuth app in Settings and choose it on this connection, or use an access token.' : `Sign-in could not start: ${this.hub.clean(String(e?.message ?? e)).slice(0, 300)}`);
          }
        }
        if (p[2] === 'try') {
          const t = x.catalog.tools.find((q) => q.name === b.tool);
          if (!t) throw new Fail(404, 'That tool is not on this connection');
          const t0 = performance.now();
          const r = await this.hub.callConn({ id: '', name: 'You (test)', client: '', profile: 'default', prefix: '', created: 0, lastUsed: null, kind: 'key' }, x, t.name, b.arguments ?? {});
          return { result: scrubAll(r, this.hub.known(x.id)), ms: Math.round(performance.now() - t0) };
        }
        break;
      }
      case 'GET import': {
        if (!this.o.local) return [];
        this.found.clear();
        return importable().map((f) => this.remember(f));
      }
      case 'POST parse': try { return parsePasted(str(b.text, 'The settings', 200000)).map((f) => this.remember(f)); } catch (e) { if (e instanceof Fail) throw e; throw new Fail(400, 'That is not valid JSON'); }
      case 'POST import': {
        const added = [];
        for (const id of b.ids ?? []) {
          const f = this.found.get(id);
          if (!f) continue;
          added.push(this.view(s.addConnection({ label: f.name.slice(0, 60), provider: providerFor(f.secret.url, f.secret.args), transport: f.transport, secret: f.secret })));
        }
        for (const x of added) this.start(x.id);
        this.hub.changed();
        return added;
      }

      case 'GET profiles': return s.profiles().map((q) => ({ ...q, tools: this.hub.tools(q).length, agents: s.agents().filter((a) => a.profile === q.id).length }));
      case 'PUT profile': {
        const rules = Object.fromEntries(Object.entries<any>(b.rules ?? {}).filter(([k]) => s.connection(k)).map(([k, r]) => [k, { on: !!r.on, off: Array.isArray(r.off) ? r.off.filter((t: unknown) => typeof t === 'string') : [] }]));
        if (p[1] !== 'new' && !s.profile(p[1])) throw new Fail(404, 'That profile no longer exists');
        const q = s.saveProfile({ id: p[1] === 'new' ? undefined : p[1], name: str(b.name, 'Name', 60), mode: b.mode === 'search' ? 'search' : 'all', includeNew: !!b.includeNew, rules });
        this.hub.changed();
        return q;
      }
      case 'DELETE profile': if (p[1] === 'default') throw new Fail(400, 'The first profile cannot be deleted'); s.deleteProfile(p[1]); this.hub.changed(); return {};

      case 'GET agents': return { endpoint: this.endpoint(), agents: s.agents(), apps: this.o.local ? apps().map(({ id, name, detected, connected, file }) => ({ id, name, detected, connected, file })) : [] };
      case 'POST agents': {
        const app = apps().find((a) => a.id === b.app);
        const key = `fgk_${token()}`;
        const profile = s.profile(String(b.profile)) ? String(b.profile) : 'default';
        let manual: string | undefined;
        if (app && b.write) {
          if (!this.o.local) throw new Fail(400, 'Apps can only be connected on the computer that runs the gateway');
          const r = connectApp(app.id, this.endpoint(), key);
          if (!r.ok) manual = r.why;
          else for (const a of s.agents()) if (a.client === app.id) s.deleteAgent(a.id); // its settings now hold the new key
        }
        const a = s.addAgent({ name: str(b.name ?? app?.name, 'Name', 60), client: app?.id ?? 'custom', profile, hash: sha256(key), prefix: key.slice(0, 9), kind: 'key' });
        const show = !b.write || manual;
        return { agent: a, manual, ...(show ? { key, snippet: app ? snippet(app.format, this.endpoint(), key) : JSON.stringify({ mcpServers: { 'fruit-gateway': { url: this.endpoint(), headers: { Authorization: `Bearer ${key}` } } } }, null, 2), file: app?.file } : {}) };
      }
      case 'PATCH agent': if (b.profile !== undefined && !s.profile(String(b.profile))) throw new Fail(400, 'Unknown profile'); s.updateAgent(p[1], { name: b.name === undefined ? undefined : str(b.name, 'Name', 60), profile: b.profile }); this.hub.changed(); return {};
      case 'DELETE agent': {
        const a = s.agent(p[1]);
        if (!a) return {};
        const last = s.agents().filter((x) => x.client === a.client).length === 1;
        const r = this.o.local && last && apps().find((x) => x.id === a.client)?.connected ? connectApp(a.client, '', null) : undefined;
        s.deleteAgent(a.id);
        return { note: r && !r.ok ? `${r.why}. Remove "fruit-gateway" from it by hand.` : undefined };
      }
      case 'GET authorize': { const v = this.agentAuth.view(p[1]); if (!v) throw new Fail(404, 'This request has expired. Start again from your agent.'); return v; }
      case 'POST authorize': return { url: this.agentAuth.decide(p[1] ?? '', !!b.allow, String(b.profile ?? 'default')) };

      case 'GET activity': return scrubAll(s.calls({ limit: Number(c.query.get('limit')) || 100, before: Number(c.query.get('before')) || undefined, conn: c.query.get('conn') || undefined, agent: c.query.get('agent') || undefined, failed: c.query.get('failed') === '1' }), this.hub.known());
      case 'DELETE activity': s.clearCalls(); return {};

      case 'GET settings': return { ...s.settings(), email: s.meta('email'), keychain: this.o.local ? keychainName() : undefined, autoUnlock: !!s.meta('wrap.device'), serverUnlock: !!s.meta('wrap.server'), apps: s.oauthApps(), redirect: this.hub.oauth.redirect, folder: s.dir };
      case 'PATCH settings': {
        const n: Partial<Settings> = {};
        if (b.name !== undefined) n.name = str(b.name, 'Name', 40);
        if (b.logo !== undefined) { if (b.logo !== '' && !(typeof b.logo === 'string' && b.logo.length < 400000 && /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(b.logo))) throw new Fail(400, 'Use a PNG, JPG, WebP or SVG image under 300 KB'); n.logo = b.logo; }
        if (b.accent !== undefined) { if (b.accent !== '' && !/^#[0-9a-f]{6}$/i.test(b.accent)) throw new Fail(400, 'That colour is not valid'); n.accent = b.accent; }
        if (['system', 'light', 'dark'].includes(b.theme)) n.theme = b.theme;
        if (['comfortable', 'compact'].includes(b.density)) n.density = b.density;
        for (const k of ['logDetails', 'holdChanged'] as const) if (typeof b[k] === 'boolean') n[k] = b[k];
        if (Number.isInteger(b.keepDays) && b.keepDays >= 1 && b.keepDays <= 365) n.keepDays = b.keepDays;
        const r = s.saveSettings(n);
        if (n.keepDays) s.prune();
        if (n.holdChanged !== undefined) this.hub.changed();
        return r;
      }
      case 'POST password': {
        const next = password(b.next);
        await this.confirm(c);
        await s.setSecret('password', next);
        this.sessions.clear();
        this.signIn(c);
        return {};
      }
      case 'POST email': await this.confirm(c); { const e = str(b.email, 'Email', 254); if (!/^[^\s@]+@[^\s@]+$/.test(e)) throw new Fail(400, 'That email does not look right'); s.setMeta('email', e); } return {};
      case 'POST recovery': await this.confirm(c); return { recovery: await s.newRecoveryCode() };
      case 'POST autounlock': {
        if (!this.o.local) throw new Fail(400, 'Only available on your own computer');
        await this.confirm(c);
        if (b.on) {
          const k = token();
          if (!keychainSet(s.dir, k)) throw new Fail(500, process.platform === 'linux' ? 'No desktop keychain found. On Linux this needs the secret-tool command (libsecret-tools) and a running keyring.' : 'The system keychain refused to store the key');
          await s.setSecret('device', k);
        } else { await s.setSecret('device', null); keychainDelete(s.dir); }
        return {};
      }
      case 'POST apps': {
        const label = str(b.label, 'Name', 60);
        s.saveOauthClient(`own:${token(9)}`, label, true, { client_id: str(b.clientId, 'Client ID', 500), ...(b.clientSecret ? { client_secret: String(b.clientSecret).trim() } : {}) });
        return s.oauthApps();
      }
      case 'DELETE apps': s.deleteOauthClient(decodeURIComponent(p[1])); return s.oauthApps();

      case 'POST backup': {
        await this.confirm(c);
        const pass = password(b.passphrase);
        const key = newKey();
        return { app: 'fruit-gateway', version: 1, created: new Date().toISOString(), key: await wrap(key, pass, 'backup'), data: seal(key, JSON.stringify(s.dump()), 'backup') };
      }
      case 'POST restore': {
        await this.confirm(c);
        const f = b.file;
        if (f?.app !== 'fruit-gateway' || f.version !== 1) throw new Fail(400, 'This is not a Fruit Gateway backup');
        const key = await unwrap(String(f.key), String(b.passphrase ?? ''), 'backup').catch(() => undefined);
        if (!key) throw new Fail(400, 'The backup passphrase is not right');
        const data = JSON.parse(open(key, f.data, 'backup'));
        await this.hub.stopAll();
        s.restore(data);
        this.opened();
        return {};
      }
    }
    throw new Fail(404, 'Not found');
  }

  private remember(f: Found) {
    const id = sha256(JSON.stringify(f)).slice(0, 16);
    this.found.set(id, f);
    const have = this.store.connections().some((c) => { const s = this.store.secret(c.id); return f.secret.url ? s.url === f.secret.url && c.label === f.name : s.command === f.secret.command && JSON.stringify(s.args) === JSON.stringify(f.secret.args); });
    return { id, app: f.app, name: f.name, kind: f.transport === 'stdio' ? 'local' : 'remote', where: f.secret.url ? new URL(f.secret.url).host : program(f.secret), secrets: Object.keys({ ...f.secret.env, ...f.secret.headers }), have };
  }
}
