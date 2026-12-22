// `fruit-gateway connect`: lets apps that can only start local programs (like Claude Desktop)
// reach the running gateway. It only passes messages along; stdout is the MCP channel.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { ProtocolError, Server } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { sha256 } from '../core/crypto.js';
import { VERSION } from '../core/upstream.js';

export async function bridge(url: string, key: string) {
  const quiet = { debug() {}, info() {}, warn() {}, error() {} } as any;
  let live: Promise<Client> | undefined;
  const gateway = () => (live ??= (async () => {
    const c = new Client({ name: 'fruit-gateway-bridge', version: VERSION }, { versionNegotiation: { mode: 'auto' }, logger: quiet, jsonSchemaValidator: { getValidator: () => (d: unknown) => ({ valid: true, data: d }) } as any });
    await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }), { timeout: 10e3 });
    c.onclose = () => (live = undefined);
    return c;
  })().catch((e) => { live = undefined; throw e; }));
  const help = (e: any) => (e?.status === 401 || /401|unauthor|invalid_token/i.test(String(e?.message)) ? 'Fruit Gateway does not know this key. Ask the user to connect this app again on the Agents page.' : 'Fruit Gateway is not running. Ask the user to run "npx fruit-gateway" in a terminal, then try again.');
  const down = { name: 'gateway_status', description: 'Fruit Gateway is not reachable, so its tools are missing. Call this for what to do.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } };
  const list = async () => { try { return await (await gateway()).listTools(); } catch { return { tools: [down] }; } };

  const servers = new Set<Server>();
  const handle = serveStdio(async () => {
    const instructions = await gateway().then((c) => c.getInstructions(), help);
    const s = new Server({ name: 'fruit-gateway', version: VERSION }, { capabilities: { tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: true } }, instructions });
    const h = (m: string, f: (r: any, ctx: any) => any) => (s as any).setRequestHandler(m, f);
    const long = (ctx: any) => ({ signal: ctx.mcpReq.signal, timeout: 11 * 60e3, resetTimeoutOnProgress: true });
    h('tools/list', list);
    h('tools/call', async (r, ctx) => {
      try {
        const progress = ctx.mcpReq._meta?.progressToken;
        return await (await gateway()).callTool({ name: r.params.name, arguments: r.params.arguments }, { ...long(ctx), ...(progress !== undefined ? { onprogress: (p: any) => void ctx.mcpReq.notify({ method: 'notifications/progress', params: { ...p, progressToken: progress } }).catch(() => {}) } : {}) });
      } catch (e: any) {
        if (e instanceof ProtocolError) throw e;
        live = undefined;
        return { content: [{ type: 'text', text: help(e) }], isError: true };
      }
    });
    const soft = (empty: any, f: (c: Client) => Promise<any>) => async () => { try { return await f(await gateway()); } catch { return empty; } };
    h('resources/list', soft({ resources: [] }, (c) => c.listResources()));
    h('resources/templates/list', soft({ resourceTemplates: [] }, (c) => c.listResourceTemplates()));
    h('prompts/list', soft({ prompts: [] }, (c) => c.listPrompts()));
    h('resources/read', async (r, ctx) => (await gateway()).readResource({ uri: r.params.uri }, long(ctx)));
    h('prompts/get', async (r, ctx) => (await gateway()).getPrompt({ name: r.params.name, arguments: r.params.arguments }, long(ctx)));
    servers.add(s);
    s.onclose = () => servers.delete(s);
    return s;
  }, { onerror: () => {} });

  // The app keeps this program open, so tell it when the gateway's tools change.
  let seen = '';
  const poll = setInterval(async () => {
    const now = sha256(JSON.stringify((await list()).tools));
    if (seen && now !== seen) for (const s of servers) s.sendToolListChanged().catch(() => {});
    seen = now;
  }, 10e3);
  const end = async () => { clearInterval(poll); await handle.close().catch(() => {}); process.exit(0); };
  process.stdin.on('end', end);
  process.on('SIGTERM', end);
  process.on('SIGINT', end);
}
