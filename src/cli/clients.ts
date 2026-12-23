// Where each AI app keeps its MCP settings, and how to add, remove or import entries safely:
// a backup first, and files with comments are never rewritten. Adapted from Fruit Context.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { stripJsonc } from '../core/jsonc.js';
import { hasSecret, tidyUrl } from '../core/mask.js';
import { type Secret, type Transport } from '../core/store.js';

export const NAME = 'fruit-gateway';
type Format = 'cursor' | 'gemini' | 'serverUrl' | 'cline' | 'vscode' | 'opencode' | 'zed' | 'codex' | 'claude' | 'desktop';
export interface App { id: string; name: string; file: string; format: Format; detected: boolean; connected: boolean }

const home = () => process.env.FRUIT_GATEWAY_CLIENT_HOME || homedir(); // the override is for tests
export function apps(): App[] {
  const h = home();
  const own = h !== homedir();
  const p = platform();
  const xdg = (!own && process.env.XDG_CONFIG_HOME) || join(h, '.config');
  const cfg = p === 'darwin' ? join(h, 'Library', 'Application Support') : p === 'win32' ? (!own && process.env.APPDATA) || join(h, 'AppData', 'Roaming') : xdg;
  const codex = (!own && process.env.CODEX_HOME) || join(h, '.codex');
  const cline = join(cfg, 'Code', 'User', 'globalStorage', 'saoudrizwan.claude-dev');
  const oc = join(xdg, 'opencode');
  const list: [string, string, string, Format, string][] = [
    ['claude-code', 'Claude Code', join(h, '.claude.json'), 'claude', join(h, '.claude.json')],
    ['codex', 'Codex', join(codex, 'config.toml'), 'codex', codex],
    ['cursor', 'Cursor', join(h, '.cursor', 'mcp.json'), 'cursor', join(h, '.cursor')],
    ['claude-desktop', 'Claude Desktop', join(cfg, 'Claude', 'claude_desktop_config.json'), 'desktop', join(cfg, 'Claude')],
    ['vscode', 'VS Code', join(cfg, 'Code', 'User', 'mcp.json'), 'vscode', join(cfg, 'Code', 'User')],
    ['opencode', 'OpenCode', existsSync(join(oc, 'opencode.jsonc')) ? join(oc, 'opencode.jsonc') : join(oc, 'opencode.json'), 'opencode', oc],
    ['gemini', 'Gemini CLI', join(h, '.gemini', 'settings.json'), 'gemini', join(h, '.gemini')],
    ['windsurf', 'Windsurf', join(h, '.codeium', 'windsurf', 'mcp_config.json'), 'serverUrl', join(h, '.codeium', 'windsurf')],
    ['antigravity', 'Antigravity', join(h, '.gemini', 'antigravity', 'mcp_config.json'), 'serverUrl', join(h, '.gemini', 'antigravity')],
    ['cline', 'Cline', join(cline, 'settings', 'cline_mcp_settings.json'), 'cline', cline],
    ['zed', 'Zed', join(xdg, 'zed', 'settings.json'), 'zed', join(xdg, 'zed')],
    ['lmstudio', 'LM Studio', join(h, '.lmstudio', 'mcp.json'), 'cursor', join(h, '.lmstudio')],
  ];
  return list.map(([id, name, file, format, look]) => ({ id, name, file, format, detected: existsSync(look), connected: has(file, format) }));
}

const rootKey = (f: Format) => (f === 'vscode' ? 'servers' : f === 'opencode' ? 'mcp' : f === 'zed' ? 'context_servers' : 'mcpServers');
const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : '');
const hasComments = (s: string) => stripJsonc(s).replace(/\s/g, '') !== s.replace(/,(\s*[}\]])/g, '$1').replace(/\s/g, '');
const tomlTable = /^\[mcp_servers\.(?:"fruit-gateway"|fruit-gateway)(?:\.[^\]]+)?\][\s\S]*?(?=^\[|(?![\s\S]))/gm;
function has(file: string, f: Format): boolean {
  try {
    const s = read(file);
    return f === 'codex' ? s.search(tomlTable) >= 0 : !!JSON.parse(stripJsonc(s))?.[rootKey(f)]?.[NAME];
  } catch { return false; }
}

export function entry(f: Format, url: string, key: string): any {
  const headers = { Authorization: `Bearer ${key}` };
  if (f === 'claude' || f === 'vscode') return { type: 'http', url, headers };
  if (f === 'opencode') return { type: 'remote', url, headers, enabled: true };
  if (f === 'gemini') return { httpUrl: url, headers };
  if (f === 'serverUrl') return { serverUrl: url, headers };
  if (f === 'cline') return { type: 'streamableHttp', url, headers };
  if (f === 'desktop') {
    // Claude Desktop starts local programs only, so it uses the small bridge command.
    const args = ['-y', 'fruit-gateway', 'connect'];
    return { ...(platform() === 'win32' ? { command: 'cmd', args: ['/c', 'npx', ...args] } : { command: 'npx', args }), env: { FRUIT_GATEWAY_URL: url, FRUIT_GATEWAY_KEY: key } };
  }
  return { url, headers };
}
const toml = (url: string, key: string) => `[mcp_servers.${NAME}]\nurl = ${JSON.stringify(url)}\nhttp_headers = { Authorization = ${JSON.stringify(`Bearer ${key}`)} }\n`;
export const snippet = (f: Format, url: string, key: string) => (f === 'codex' ? toml(url, key) : JSON.stringify({ [rootKey(f)]: { [NAME]: entry(f, url, key) } }, null, 2));

function save(a: App, text: string) {
  if (existsSync(a.file)) {
    // Beside the original, not in our folder: these files can hold other apps' tokens in plain text.
    const to = `${a.file}.fruit-gateway-backup`;
    copyFileSync(a.file, to);
    if (platform() !== 'win32') chmodSync(to, 0o600);
  }
  mkdirSync(dirname(a.file), { recursive: true });
  // Write next to the file, then swap: a crash can never leave half a settings file.
  const tmp = `${a.file}.fruit-gateway.tmp`;
  const mode = existsSync(a.file) ? statSync(a.file).mode & 0o777 : 0o600;
  writeFileSync(tmp, text, { mode });
  renameSync(tmp, a.file);
}

/** Adds (or with key=null removes) the gateway. Returns a reason when it must be done by hand. */
export function connectApp(id: string, url: string, key: string | null): { ok: true } | { ok: false; why: string } {
  const a = apps().find((x) => x.id === id);
  if (!a) return { ok: false, why: 'Unknown app' };
  const raw = read(a.file);
  if (a.format === 'codex') {
    const rest = raw.replace(tomlTable, '').trimEnd();
    if (key === null && rest === raw.trimEnd()) return { ok: true };
    save(a, (rest ? rest + '\n' : '') + (key === null ? '' : `${rest ? '\n' : ''}${toml(url, key)}`));
    return { ok: true };
  }
  let j: any;
  try { j = raw.trim() ? JSON.parse(stripJsonc(raw)) : {}; } catch { return { ok: false, why: `${a.name}'s settings file is not valid JSON` }; }
  if (raw.trim() && hasComments(raw)) return { ok: false, why: `${a.name}'s settings file has comments, and rewriting it would delete them` };
  const k = rootKey(a.format);
  if (key === null) {
    if (!j[k]?.[NAME]) return { ok: true };
    delete j[k][NAME];
  } else {
    j[k] = { ...(j[k] ?? {}), [NAME]: entry(a.format, url, key) };
    if (a.format === 'opencode' && !raw.trim()) j.$schema = 'https://opencode.ai/config.json';
  }
  save(a, JSON.stringify(j, null, 2) + '\n');
  return { ok: true };
}

// ---------- import ----------
export interface Found { app: string; name: string; transport: Transport; secret: Secret }
const strs = (o: any): Record<string, string> => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k, v]) => [k, String(v)]));

function fromEntry(app: string, name: string, e: any): Found | undefined {
  if (!e || typeof e !== 'object' || name === NAME || /fruit-gateway/.test(JSON.stringify([e.command, e.args]))) return;
  const url = e.url ?? e.serverUrl ?? e.httpUrl;
  if (typeof url === 'string' && /^https?:/.test(url)) {
    const headers = strs(e.headers ?? e.http_headers);
    return { app, name, transport: e.type === 'sse' ? 'sse' : 'auto', secret: { url, headers, auth: Object.keys(headers).length || hasSecret(tidyUrl(url)) ? 'none' : 'oauth' } };
  }
  const cmd = Array.isArray(e.command) ? e.command : [e.command, ...(Array.isArray(e.args) ? e.args : [])];
  if (typeof cmd[0] === 'string') return { app, name, transport: 'stdio', secret: { command: cmd[0], args: cmd.slice(1).map(String), env: strs(e.env ?? e.environment), ...(typeof e.cwd === 'string' ? { cwd: e.cwd } : {}) } };
  return undefined;
}

/** Just enough TOML for Codex's [mcp_servers.*] tables. */
export function codexServers(s: string): Record<string, any> {
  const out: Record<string, any> = {};
  let cur: any;
  const value = (v: string): any => {
    v = v.trim();
    if (v.startsWith('{')) return Object.fromEntries([...v.matchAll(/(?:"([^"]+)"|([\w-]+))\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/g)].map((m) => [m[1] ?? m[2], value(m[3])]));
    if (v.startsWith('[')) return [...v.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'/g)].map((m) => value(m[0]));
    const q = /^("(?:[^"\\]|\\.)*"|'[^']*')/.exec(v)?.[0];
    if (!q) return undefined;
    if (q[0] === "'") return q.slice(1, -1);
    try { return JSON.parse(q); } catch { return q.slice(1, -1); }
  };
  const lines = s.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = /^\s*\[mcp_servers\.(?:"([^"]+)"|([\w-]+))(?:\.([\w-]+))?\]/.exec(lines[i]);
    if (t) { const o = (out[t[1] ?? t[2]] ??= {}); cur = t[3] ? (o[t[3]] ??= {}) : o; continue; }
    if (/^\s*\[/.test(lines[i])) { cur = undefined; continue; }
    const kv = cur && /^\s*(?:"([^"]+)"|([\w-]+))\s*=\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let v = kv[3];
    while (v.trim().startsWith('[') && !/\]\s*(#.*)?$/.test(v) && i + 1 < lines.length) v += ' ' + lines[++i];
    cur[kv[1] ?? kv[2]] = value(v);
  }
  return out;
}

export function importable(): Found[] {
  const out: Found[] = [];
  for (const a of apps()) {
    try {
      const s = read(a.file);
      if (!s) continue;
      const m = a.format === 'codex' ? codexServers(s) : JSON.parse(stripJsonc(s))?.[rootKey(a.format)];
      for (const [name, e] of Object.entries(m ?? {})) {
        const f = fromEntry(a.name, name, e);
        if (!f) continue;
        const same = out.find((o) => JSON.stringify([o.secret.url, o.secret.command, o.secret.args, o.secret.env, o.secret.headers]) === JSON.stringify([f.secret.url, f.secret.command, f.secret.args, f.secret.env, f.secret.headers]));
        if (same) { if (!same.app.includes(a.name)) same.app += `, ${a.name}`; } else out.push(f);
      }
    } catch { /* unreadable settings: nothing to import from this app */ }
  }
  return out;
}
/** A pasted {"mcpServers": {...}} block. */
export function parsePasted(s: string): Found[] {
  const j = JSON.parse(stripJsonc(s));
  const m = j.mcpServers ?? j.servers ?? j.mcp ?? j.context_servers ?? (j.command || j.url ? { mcp: j } : j);
  return Object.entries(m).map(([n, e]) => fromEntry('Pasted', n, e)).filter((x): x is Found => !!x);
}
