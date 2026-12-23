// Everything the agents see: the tools, resources and prompts of all connections, named so that
// two accounts of the same provider never collide, and filtered by the agent's profile.
import { ProtocolError, Server } from '@modelcontextprotocol/server';
import { sha256 } from './crypto.js';
import { maskText, scrub, scrubAll, secretValues } from './mask.js';
import { NeedsSignIn, OAuth } from './oauth.js';
import { search } from './search.js';
import type { Agent, Connection, Profile, Store } from './store.js';
import { Upstream, VERSION, plain, print } from './upstream.js';

const MAX = 64; // longest tool name most clients accept
const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError } : {}) });

export function toolName(slug: string, name: string): string {
  const full = `${slug}__${name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  return full.length <= MAX ? full : `${full.slice(0, MAX - 7)}_${sha256(name).slice(0, 6)}`;
}
/** Agent-facing names for one connection's list. Names that would turn out the same all get a hash. */
export function names(slug: string, items: { name: string }[]): Map<string, string> {
  const seen = new Map<string, number>();
  for (const i of items) { const n = toolName(slug, i.name); seen.set(n, (seen.get(n) ?? 0) + 1); }
  return new Map(items.map((i) => { const n = toolName(slug, i.name); return [i.name, seen.get(n)! > 1 ? `${n.slice(0, MAX - 7)}_${sha256(i.name).slice(0, 6)}` : n]; }));
}
const dash = (slug: string) => slug.replace(/_/g, '-');
/** Addresses carry their account too, so one MCP can never answer for another. Apps need ui:// kept in front. */
const addr = (slug: string, uri: string) => (uri.startsWith('ui://') ? `ui://fg.${dash(slug)}/${uri.slice(5)}` : `fg.${dash(slug)}+${uri}`);
function unaddr(slug: string, uri: string): string | undefined {
  const a = `fg.${dash(slug)}+`, b = `ui://fg.${dash(slug)}/`;
  return uri.startsWith(a) ? uri.slice(a.length) : uri.startsWith(b) ? `ui://${uri.slice(b.length)}` : undefined;
}
function uiMeta(slug: string, t: any) {
  const m = t._meta;
  if (!m) return t;
  const fix = (u: unknown) => (typeof u === 'string' ? addr(slug, u) : u);
  return { ...t, _meta: { ...m, ...(m.ui?.resourceUri ? { ui: { ...m.ui, resourceUri: fix(m.ui.resourceUri) } } : {}), ...(m['ui/resourceUri'] ? { 'ui/resourceUri': fix(m['ui/resourceUri']) } : {}) } };
}

export interface Seen { name: string; real: string; conn: Connection; tool: any }

export class Hub {
  readonly ups = new Map<string, Upstream>();
  readonly oauth: OAuth;
  private listeners = new Set<() => void>();
  private timer?: NodeJS.Timeout;
  constructor(readonly store: Store, private base: () => string, publicUrl?: string) { this.oauth = new OAuth(store, base, publicUrl); }

  onChange(f: () => void) { this.listeners.add(f); }
  readonly changed = () => { clearTimeout(this.timer); this.timer = setTimeout(() => this.listeners.forEach((f) => f()), 150); };

  up(id: string): Upstream {
    let u = this.ups.get(id);
    if (!u) this.ups.set(id, (u = new Upstream(id, this.store, this.oauth, this.changed)));
    return u;
  }
  /** After unlocking: start every enabled connection. */
  startAll() { for (const c of this.store.connections()) if (c.enabled) this.up(c.id).ensure().catch(() => {}); }
  async stopAll() { await Promise.all([...this.ups.values()].map((u) => u.stop())); this.ups.clear(); }
  async remove(id: string) { await this.ups.get(id)?.stop(); this.ups.delete(id); this.store.deleteConnection(id); this.changed(); }

  /** Secret values of one connection, or of all. They are taken out of everything people can read. */
  known(id?: string): string[] {
    if (!this.store.unlocked) return [];
    const ids = id ? [id] : this.store.connections().map((c) => c.id);
    return [...new Set(ids.flatMap((i) => [...secretValues(this.store.secret(i)), ...(this.ups.get(i)?.known ?? [])]))].sort((a, b) => b.length - a.length);
  }
  clean(text: string): string { return maskText(scrub(text, this.known())); }

  // ---------- what a profile can see ----------
  conns(p: Profile): Connection[] { return this.store.connections().filter((c) => c.enabled && (p.rules[c.id]?.on ?? p.includeNew)); }
  tools(p: Profile): Seen[] {
    const hold = this.store.settings().holdChanged;
    const cs = this.conns(p);
    return cs.flatMap((conn) => {
      const twins = cs.filter((c) => c.provider === conn.provider).length > 1;
      const off = new Set([...conn.offTools, ...(p.rules[conn.id]?.off ?? []), ...(hold ? conn.changed : [])]);
      const named = names(conn.slug, conn.catalog.tools);
      return conn.catalog.tools.filter((t) => !off.has(t.name)).map((tool) => {
        const name = named.get(tool.name)!;
        return { name, real: tool.name, conn, tool: { ...uiMeta(conn.slug, tool), name, ...(twins ? { description: `[${conn.label}] ${tool.description ?? ''}`.trim() } : {}) } };
      });
    });
  }

  private profileOf(a: Agent): Profile { return this.store.profile(a.profile) ?? this.store.profile('default')!; }

  private async logged<T>(a: Agent, conn: Connection, kind: string, name: string, input: unknown, run: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    const details = this.store.settings().logDetails;
    const known = details ? this.known(conn.id) : [];
    const cut = (v: unknown) => { const s = JSON.stringify(scrubAll(v, known)) ?? ''; return s.length > 20000 ? `${s.slice(0, 20000)}… (cut)` : s; };
    const done = (ok: boolean, output: unknown) => {
      try { this.store.log({ agent: a.name, conn: conn.label, tool: kind === 'resource' ? maskText(name) : name, kind, ok, ms: performance.now() - t0, detail: details ? { input: cut(input), output: cut(output) } : undefined }); } catch { /* never fail a call over its log line */ }
    };
    try {
      const r = await run();
      done(!(r as any)?.isError, r);
      return r;
    } catch (e) {
      done(false, { error: plain(e) });
      throw e;
    }
  }

  async call(a: Agent, name: string, args: any, ctx?: any): Promise<any> {
    const hit = this.tools(this.profileOf(a)).find((t) => t.name === name);
    if (!hit) return text(`There is no tool "${name}" here. It may be switched off in Fruit Gateway, or its name changed. List the tools again.`, true);
    return this.callConn(a, hit.conn, hit.real, args, ctx);
  }

  async callConn(a: Agent, conn: Connection, tool: string, args: any, ctx?: any): Promise<any> {
    const progress = ctx?.mcpReq?._meta?.progressToken;
    try {
      return await this.logged(a, conn, 'tool', tool, args, () =>
        this.up(conn.id).use(async (c, o) => {
          const r: any = await c.callTool({ name: tool, arguments: args ?? {} }, {
            ...o, signal: ctx?.mcpReq?.signal,
            ...(progress !== undefined ? { onprogress: (p: any) => void ctx.mcpReq.notify({ method: 'notifications/progress', params: { ...p, progressToken: progress } }).catch(() => {}) } : {}),
          });
          for (const b of r.content ?? []) if (b.type === 'resource_link') b.uri = addr(conn.slug, b.uri);
          return r;
        }));
    } catch (e) {
      if (e instanceof NeedsSignIn || this.up(conn.id).status === 'signin') return text(`"${conn.label}" needs you to sign in again. Ask the user to open ${this.base()} and choose Sign in on that connection.`, true);
      if (e instanceof ProtocolError) return text(`${conn.label}: ${plain(e)}`, true);
      return text(`${conn.label} did not answer: ${plain(e)}`, true);
    }
  }

  private byUri(p: Profile, uri: string): { conn: Connection; uri: string } {
    const cs = this.conns(p);
    for (const conn of cs) { const own = unaddr(conn.slug, uri); if (own !== undefined) return { conn, uri: own }; }
    // Links inside a tool's own text keep the original address. Only follow one that has a single owner.
    const owners = cs.filter((c) => c.catalog.resources.some((r) => r.uri === uri));
    if (owners.length > 1) throw new ProtocolError(-32602, `More than one account has ${uri}. Use the address from the resource list.`);
    if (!owners.length) throw new ProtocolError(-32602, `Resource not found: ${uri}`);
    return { conn: owners[0], uri };
  }

  // ---------- the MCP server each agent talks to ----------
  server(a: Agent): Server {
    const locked = !this.store.unlocked;
    const p = this.profileOf(a);
    const cs = locked ? [] : this.conns(p);
    const search_ = p.mode === 'search';
    const accounts = cs.map((c) => `- ${c.slug}: ${c.label}`).join('\n');
    const instructions = locked
      ? `Fruit Gateway is locked. Ask the user to open ${this.base()} and enter their password.`
      : [`Fruit Gateway connects these accounts. Each tool name starts with its account.\n${accounts || '(none yet)'}`,
          search_ ? 'Use find_tools to look for a tool, then call_tool to run it.' : '',
          ...cs.filter((c) => c.catalog.instructions).map((c) => `## ${c.slug}\n${c.catalog.instructions}`)].filter(Boolean).join('\n\n');
    const s = new Server({ name: 'fruit-gateway', title: this.store.settings().name, version: VERSION } as any, { capabilities: { tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: true } }, instructions });
    const h = (m: string, f: (r: any, ctx: any) => any) => (s as any).setRequestHandler(m, f);
    const status = { name: 'gateway_status', description: 'Fruit Gateway is locked, so its tools are not available yet. Call this for what to do.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } };
    const SEARCH = [
      { name: 'find_tools', description: `Search the tools of every connected account. Returns names, descriptions and input schemas. Accounts:\n${accounts || '(none yet)'}`, annotations: { readOnlyHint: true, title: 'Find tools' },
        inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'What you want to do, in a few words, e.g. "create issue"' }, account: { type: 'string', description: 'Only this account, e.g. ' + (cs[0]?.slug ?? 'github_work') }, limit: { type: 'integer', minimum: 1, maximum: 30, default: 8 } }, required: ['query'] } },
      { name: 'call_tool', description: 'Run a tool found with find_tools.', annotations: { title: 'Call a tool', openWorldHint: true },
        inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'The exact name from find_tools' }, arguments: { type: 'object', description: "Arguments that fit the tool's input schema", additionalProperties: true } }, required: ['name'] } },
    ];

    h('tools/list', () => ({ tools: locked ? [status] : search_ ? SEARCH : this.tools(p).map((t) => t.tool) }));
    h('tools/call', async (r, ctx) => {
      const { name, arguments: args } = r.params;
      if (!this.store.unlocked) return text(`Fruit Gateway is locked. Ask the user to open ${this.base()} and enter their password. Then list the tools again.`, name !== 'gateway_status');
      if (name === 'gateway_status') return text('Fruit Gateway is unlocked. List the tools again to see them.');
      if (search_ && name === 'find_tools') {
        const all = this.tools(p).filter((t) => !args?.account || t.conn.slug === args.account);
        const found = search(all, String(args?.query ?? ''), Math.min(Math.max(Number(args?.limit) || 8, 1), 30));
        return text(found.length ? JSON.stringify(found.map((t) => ({ name: t.name, account: t.conn.label, description: t.tool.description, inputSchema: t.tool.inputSchema }))) : `Nothing matched among ${all.length} tools. Try other words.`);
      }
      if (search_ && name === 'call_tool') return this.call(a, String(args?.name ?? ''), args?.arguments, ctx);
      return this.call(a, name, args, ctx);
    });
    h('resources/list', () => ({ resources: cs.flatMap((c) => c.catalog.resources.map((r) => ({ ...r, uri: addr(c.slug, r.uri), name: `${c.label}: ${r.name}` }))) }));
    h('resources/templates/list', () => ({ resourceTemplates: cs.flatMap((c) => c.catalog.templates.map((r) => ({ ...r, uriTemplate: addr(c.slug, r.uriTemplate), name: `${c.label}: ${r.name}` }))) }));
    h('resources/read', async (r, ctx) => {
      const t = this.byUri(p, r.params.uri);
      const res: any = await this.logged(a, t.conn, 'resource', t.uri, undefined, () => this.up(t.conn.id).use((c, o) => c.readResource({ uri: t.uri }, { ...o, signal: ctx.mcpReq.signal })));
      return { ...res, contents: res.contents.map((x: any) => ({ ...x, uri: t.uri === r.params.uri ? x.uri : addr(t.conn.slug, x.uri) })) };
    });
    h('prompts/list', () => ({ prompts: cs.flatMap((c) => { const n = names(c.slug, c.catalog.prompts); return c.catalog.prompts.map((x) => ({ ...x, name: n.get(x.name)! })); }) }));
    h('prompts/get', async (r, ctx) => {
      for (const c of cs) {
        const n = names(c.slug, c.catalog.prompts);
        const hit = c.catalog.prompts.find((x) => n.get(x.name) === r.params.name);
        if (hit) return this.logged(a, c, 'prompt', hit.name, r.params.arguments, () => this.up(c.id).use((u, o) => u.getPrompt({ name: hit.name, arguments: r.params.arguments }, { ...o, signal: ctx.mcpReq.signal })));
      }
      throw new ProtocolError(-32602, `Prompt not found: ${r.params.name}`);
    });
    return s;
  }

  accept(id: string, tools?: string[]) {
    const c = this.store.connection(id);
    if (!c) return;
    const prints = { ...c.prints };
    for (const t of c.catalog.tools) if (!tools || tools.includes(t.name)) prints[t.name] = print(t);
    this.store.updateConnection(id, { prints, changed: tools ? c.changed.filter((n) => !tools.includes(n)) : [] });
    this.changed();
  }
}
