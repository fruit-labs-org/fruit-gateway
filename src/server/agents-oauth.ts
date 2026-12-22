// Lets agents sign in to the gateway itself with OAuth (browser sign-in instead of a pasted key).
// Public clients with PKCE only. Only hashes of codes and tokens are stored.
import { createHash } from 'node:crypto';
import { sha256, token } from '../core/crypto.js';
import type { Agent, Store } from '../core/store.js';

const HOUR = 3600e3, DAY = 24 * HOUR;
export class OAuthFail extends Error { constructor(readonly code: string, msg: string, readonly status = 400) { super(msg); } }
interface Client { name: string; redirects: string[] }
interface Pending { client: string; name: string; redirect: string; state?: string; challenge: string; expires: number }

const loopback = (h: string) => h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
function okRedirect(u: string): boolean {
  try {
    const x = new URL(u);
    if (x.hash) return false;
    if (x.protocol === 'https:') return true;
    if (x.protocol === 'http:') return loopback(x.hostname);
    return /^[a-z][a-z0-9+.-]*:$/.test(x.protocol) && !/^(javascript|data|vbscript|file|blob|about|ftp|ws|wss|view-source):$/.test(x.protocol);
  } catch { return false; }
}
/** Exact match, except that local apps may use any port (RFC 8252). */
function sameRedirect(a: string, b: string): boolean {
  if (a === b) return true;
  const x = new URL(a), y = new URL(b);
  if (x.protocol !== 'http:' || !loopback(x.hostname) || x.hostname !== y.hostname) return false;
  x.port = y.port = '';
  return x.href === y.href;
}

export class AgentAuth {
  private pending = new Map<string, Pending>();
  constructor(private store: Store, private base: () => string) {}
  get resource() { return `${this.base()}/mcp`; }

  resourceMeta() { return { resource: this.resource, authorization_servers: [this.base()], bearer_methods_supported: ['header'], scopes_supported: ['mcp'], resource_name: 'Fruit Gateway' }; }
  serverMeta() {
    const b = this.base();
    return { issuer: b, authorization_endpoint: `${b}/oauth/authorize`, token_endpoint: `${b}/oauth/token`, registration_endpoint: `${b}/oauth/register`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['mcp'], authorization_response_iss_parameter_supported: true };
  }

  register(b: any) {
    const redirects = b?.redirect_uris;
    if (!Array.isArray(redirects) || !redirects.length || redirects.length > 10 || !redirects.every((r) => typeof r === 'string' && r.length < 2000 && okRedirect(r))) throw new OAuthFail('invalid_redirect_uri', 'redirect_uris must be https, a local address or an app link');
    this.store.trimGrants('client', 300, DAY); // the oldest unapproved ones make room
    const id = `fgc_${token(18)}`;
    const name = String(b.client_name ?? 'MCP client').replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 60) || 'MCP client';
    // Kept a day unless someone approves it, so stray registrations clean themselves up.
    this.store.putGrant(id, 'client', null, { name, redirects } satisfies Client, DAY);
    return { client_id: id, client_name: name, redirect_uris: redirects, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', client_id_issued_at: Math.floor(Date.now() / 1000) };
  }

  /** Returns where to send the browser: our consent screen. */
  authorize(q: URLSearchParams): string {
    const id = q.get('client_id') ?? '';
    const c = this.store.grant(id, 'client')?.data as Client | undefined;
    if (!c) throw new OAuthFail('invalid_client', 'This app is not registered here. Remove the connection in your agent and add it again.');
    const redirect = q.get('redirect_uri') ?? (c.redirects.length === 1 ? c.redirects[0] : '');
    if (!redirect || !okRedirect(redirect) || !c.redirects.some((r) => sameRedirect(r, redirect))) throw new OAuthFail('invalid_request', 'The return address does not match this app.');
    const state = q.get('state') ?? undefined;
    const challenge = q.get('code_challenge') ?? '';
    const bad = q.get('response_type') !== 'code' ? 'unsupported_response_type' : q.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge) ? 'invalid_request' : q.get('resource') && !this.isUs(q.get('resource')!) ? 'invalid_target' : '';
    if (bad) return this.back(redirect, { error: bad, state });
    for (const [k, p] of this.pending) if (p.expires < Date.now()) this.pending.delete(k);
    if (this.pending.size > 200) throw new OAuthFail('temporarily_unavailable', 'Too many sign-ins at once', 429);
    const req = token(18);
    this.pending.set(req, { client: id, name: c.name, redirect, state, challenge, expires: Date.now() + 10 * 60e3 });
    return `/#/authorize/${req}`;
  }
  private isUs(r: string) { return [this.base(), `${this.base()}/`, this.resource, `${this.resource}/`].includes(r); }
  private back(redirect: string, p: Record<string, string | undefined>) {
    const u = new URL(redirect);
    for (const [k, v] of Object.entries({ ...p, iss: this.base() })) if (v !== undefined) u.searchParams.set(k, v);
    return u.href;
  }
  view(req: string) {
    const p = this.pending.get(req);
    return p && p.expires > Date.now() ? { name: p.name, returnsTo: new URL(p.redirect).host || new URL(p.redirect).protocol } : undefined;
  }
  /** The signed-in admin decided. Returns the address to send the browser to. */
  decide(req: string, allow: boolean, profile: string): string {
    const p = this.pending.get(req);
    if (!p || p.expires < Date.now()) throw new OAuthFail('invalid_request', 'This request has expired. Start again from your agent.');
    this.pending.delete(req);
    if (!allow) return this.back(p.redirect, { error: 'access_denied', state: p.state });
    const c = this.store.takeGrant(p.client, 'client');
    if (c) this.store.putGrant(p.client, 'client', null, c.data, 3650 * DAY);
    const code = token();
    this.store.putGrant(sha256(code), 'code', null, { client: p.client, name: p.name, redirect: p.redirect, challenge: p.challenge, profile }, 60e3);
    return this.back(p.redirect, { code, state: p.state });
  }

  token(b: URLSearchParams) {
    const type = b.get('grant_type');
    if (b.get('resource') && !this.isUs(b.get('resource')!)) throw new OAuthFail('invalid_target', 'Unknown resource');
    if (type === 'authorization_code') {
      const g = this.store.takeGrant(sha256(b.get('code') ?? ''), 'code')?.data;
      const proof = createHash('sha256').update(b.get('code_verifier') ?? '').digest('base64url');
      if (!g || g.client !== b.get('client_id') || g.redirect !== (b.get('redirect_uri') ?? g.redirect) || proof !== g.challenge) throw new OAuthFail('invalid_grant', 'The code is wrong, used or expired');
      const a = this.store.addAgent({ name: g.name, client: 'oauth', profile: this.store.profile(g.profile) ? g.profile : 'default', hash: '', prefix: '', kind: 'oauth' });
      return this.issue(a.id, g.client);
    }
    if (type === 'refresh_token') {
      const h = sha256(b.get('refresh_token') ?? '');
      const g = this.store.grant(h, 'refresh');
      if (!g || g.data.client !== b.get('client_id') || !g.agent || !this.store.agent(g.agent)) throw new OAuthFail('invalid_grant', 'Sign in again');
      this.store.takeGrant(h, 'refresh');
      return this.issue(g.agent, g.data.client);
    }
    throw new OAuthFail('unsupported_grant_type', 'Unsupported grant type');
  }
  private issue(agent: string, client: string) {
    const access = `fga_${token()}`, refresh = `fgr_${token()}`;
    this.store.putGrant(sha256(access), 'access', agent, { client }, HOUR);
    this.store.putGrant(sha256(refresh), 'refresh', agent, { client }, 90 * DAY);
    return { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: refresh, scope: 'mcp' };
  }

  /** The agent behind an Authorization header. */
  who(header?: string): Agent | undefined {
    const t = /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1];
    if (!t) return;
    if (t.startsWith('fgk_')) return this.store.agentByHash(sha256(t));
    const g = t.startsWith('fga_') ? this.store.grant(sha256(t), 'access') : undefined;
    return g?.agent ? this.store.agent(g.agent) : undefined;
  }
}
