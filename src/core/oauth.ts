// One sign-in engine for every provider. App registrations are shared by all accounts of the same
// provider; tokens belong to one connection. Verifiers and states live in memory only.
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/client';
import { sha256, token } from './crypto.js';
import type { Store } from './store.js';

export class NeedsSignIn extends Error {
  constructor(msg = 'Sign in needed') { super(msg); }
}
interface Saved { tokens?: any; expiresAt?: number; discovery?: any }

class Provider implements OAuthClientProvider {
  url?: URL;
  readonly stateValue = token(24);
  private verifier = '';
  constructor(private store: Store, private conn: string, readonly redirectUrl: string, private publicUrl?: string) {}

  private get rec(): Saved { return this.store.oauth<Saved>(this.conn) ?? {}; }
  private save(p: Partial<Saved>) { this.store.setOauth(this.conn, { ...this.rec, ...p }); }
  private get own() { return this.store.secret(this.conn).oauthApp; }
  private shared(issuer?: string) { return `auto:${sha256(`${issuer ?? this.rec.discovery?.authorizationServerUrl ?? ''}|${this.redirectUrl}`).slice(0, 24)}`; }

  // Providers that accept client ID documents can read one from a gateway with a public address.
  get clientMetadataUrl() { return this.publicUrl?.startsWith('https://') ? `${this.publicUrl}/oauth/client.json` : undefined; }
  get clientMetadata(): any { return clientMetadata(this.redirectUrl, this.store.secret(this.conn).scope); }
  state() { return this.stateValue; }
  clientInformation(ctx?: { issuer: string }) { return this.store.oauthClient(this.own || this.shared(ctx?.issuer)); }
  saveClientInformation(info: any, ctx?: { issuer: string }) { if (!this.own) this.store.saveOauthClient(this.shared(ctx?.issuer), ctx?.issuer ?? '', false, info); }
  tokens() { return this.rec.tokens; }
  saveTokens(t: any) {
    // Some providers leave the refresh token out of refresh answers: keep the old one.
    const tokens = { ...t, refresh_token: t.refresh_token ?? this.rec.tokens?.refresh_token };
    this.save({ tokens, expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined });
  }
  redirectToAuthorization(u: URL) { this.url = u; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
  saveDiscoveryState(d: any) { this.save({ discovery: d }); }
  discoveryState() { return this.rec.discovery; }
  invalidateCredentials(what: string) {
    if ((what === 'all' || what === 'client') && !this.own) this.store.deleteOauthClient(this.shared());
    if (what === 'all' || what === 'tokens') this.save({ tokens: undefined, expiresAt: undefined });
    if (what === 'all' || what === 'discovery') this.save({ discovery: undefined });
  }
}

export const clientMetadata = (redirect: string, scope?: string) => ({
  client_name: 'Fruit Gateway', client_uri: 'https://gateway.fruitlabs.online', redirect_uris: [redirect],
  grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
  application_type: redirect.startsWith('https://') ? 'web' : 'native', ...(scope ? { scope } : {}),
});

export class OAuth {
  private flows = new Map<string, { provider: Provider; conn: string; url: string; expires: number }>();
  private refreshing = new Map<string, Promise<void>>();
  constructor(private store: Store, private base: () => string, private publicUrl?: string) {}
  get redirect() { return `${this.base()}/oauth/callback`; }
  private provider(conn: string) { return new Provider(this.store, conn, this.redirect, this.publicUrl); }

  /** Starts a sign-in and returns the provider's page to open. */
  async begin(conn: string, serverUrl: string): Promise<string> {
    for (const [k, f] of this.flows) if (f.expires < Date.now()) this.flows.delete(k);
    const p = this.provider(conn);
    p.invalidateCredentials('discovery');
    const start = () => auth(p, { serverUrl, scope: this.store.secret(conn).scope || undefined, forceReauthorization: true });
    try {
      await start();
    } catch (e) {
      // A shared registration the provider has since forgotten: register again, once.
      if (!/client/i.test(String((e as Error).message))) throw e;
      p.invalidateCredentials('client');
      await start();
    }
    if (!p.url) throw new Error('The provider did not return a sign-in page');
    if (!/^https?:$/.test(p.url.protocol)) throw new Error('The provider returned an unsafe sign-in address');
    this.flows.set(p.stateValue, { provider: p, conn, url: serverUrl, expires: Date.now() + 10 * 60e3 });
    return p.url.href;
  }

  /** The browser came back from the provider. Returns the connection that is now signed in. */
  async finish(q: URLSearchParams): Promise<string> {
    const f = this.flows.get(q.get('state') ?? '');
    if (!f || f.expires < Date.now()) throw new Error('This sign-in link has expired. Start again from Fruit Gateway.');
    this.flows.delete(q.get('state')!);
    if (q.get('error')) throw new Error(q.get('error') === 'access_denied' ? 'Access was not granted.' : `The provider said: ${(q.get('error_description') || q.get('error'))!.slice(0, 200)}`);
    const code = q.get('code');
    if (!code) throw new Error('The provider did not return a code.');
    const r = await auth(f.provider, { serverUrl: f.url, authorizationCode: code, iss: q.get('iss') ?? undefined });
    if (r !== 'AUTHORIZED') throw new Error('Sign-in did not finish.');
    return f.conn;
  }

  signedIn(conn: string) { return !!this.store.oauth<Saved>(conn)?.tokens; }
  signOut(conn: string) { this.store.setOauth(conn, null); }

  /** What the MCP transport asks before each request. Many requests share one refresh. */
  transportAuth(conn: string, serverUrl: string) {
    const current = () => this.store.oauth<Saved>(conn);
    const refresh = (used?: string) => {
      const now = current();
      if (used && now?.tokens?.access_token && now.tokens.access_token !== used) return Promise.resolve();
      let p = this.refreshing.get(conn);
      if (!p) {
        p = (async () => {
          if (!now?.tokens?.refresh_token) throw new NeedsSignIn();
          if ((await auth(this.provider(conn), { serverUrl })) !== 'AUTHORIZED') throw new NeedsSignIn();
        })().finally(() => this.refreshing.delete(conn));
        this.refreshing.set(conn, p);
      }
      return p;
    };
    // A slow request can be refused after another one already renewed the token. Remember which
    // token each answer belongs to, so a stale refusal never spends the new refresh token.
    const sent = new WeakMap<object, string>();
    return {
      fetch: async (u: any, init?: any) => {
        const r = await fetch(u, init);
        const h = new Headers(init?.headers).get('authorization');
        if (h) sent.set(r, h.replace(/^Bearer /i, ''));
        return r;
      },
      token: async () => {
        const c = current();
        if (!c?.tokens) throw new NeedsSignIn();
        if (c.expiresAt && c.expiresAt < Date.now() + 60e3 && c.tokens.refresh_token) await refresh();
        return current()?.tokens?.access_token as string | undefined;
      },
      onUnauthorized: (ctx?: { response?: object }) => refresh(ctx?.response && sent.get(ctx.response)),
    };
  }
}
