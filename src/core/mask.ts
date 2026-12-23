// Finds keys and passwords that people typed into a program's arguments or an address, shows them as
// dots, and puts the saved value back when the dots come back unchanged. The web page uses it too,
// so nothing here may depend on Node.

export const KEEP = '••••••••'; // stands for "a saved secret, unchanged"

/** One secret inside a text. The key says what it belongs to: a flag, a parameter, a server. */
interface Span { from: number; to: number; key: string }

// ---------- names ----------
const LAST = /^(tokens?|secrets?|passwords?|passwd|passphrase|passcode|pwd|pass|jwt|pat|bearer|auth|authorization|credentials?|creds?|cookies?|signature|sig|dsn)$|(token|secret|password|passwd|apikey|accesskey|secretkey|privatekey|authkey)$/;
const PLAIN_KEY = /^(public|publishable|primary|foreign|sort|partition|cache|group|hot|idempotency|host|object|registry|shortcut|row|column|json|i18n)$/;
const PLAIN_BEFORE_TOKENS = /^(max|min|num|total|count|limit|output|input|context|completion|prompt)$/;
export function secretName(name: string): boolean {
  const w = name.replace(/^-D(?=[a-z])/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  while (w.length > 1 && /^\d+$/.test(w.at(-1)!)) w.pop();
  const last = (w.at(-1) ?? '').replace(/\d+$/, ''), before = w.at(-2) ?? '';
  if (last === 'key') return !PLAIN_KEY.test(before);
  if (last === 'tokens') return !PLAIN_BEFORE_TOKENS.test(before);
  if (last === 'string' || last === 'str') return /^(connection|conn)$/.test(before);
  return LAST.test(last);
}
const PLAIN_HEADER = /^(accept(-.*)?|content-.*|user-agent|host|origin|referer|cache-control|connection|mcp-.*)$/i;

// ---------- values ----------
const ordinary = (v: string) => !v || /^(true|false|yes|no|on|off|none|null|undefined|basic|bearer|digest|oauth2?|token|api[-_]?key)$/i.test(v) || /^\$\{[^{}\s]+\}$/.test(v);
// Only names that often take a file: "--key ./tls.pem". A password may well start with a slash.
const file = (name: string, v: string) => /(key|credentials?|creds|cookies?)$/i.test(name) && (/^(\.{1,2}|~)[\\/]/.test(v) || /^[a-z]:\\/i.test(v) || /^\/.*\.\w{1,6}$/.test(v));
const random = (v: string) => v.length >= 24 && /[a-z]/.test(v) && /[A-Z]/.test(v) && (v.match(/\d/g)?.length ?? 0) >= 2;
const isSecret = (name: string, v: string) => secretName(name) && !ordinary(v) && !file(name, v);

/** Tokens that can be recognised without a name in front of them. */
const TOKEN = new RegExp('(?<![A-Za-z0-9_-])(?:' + [
  '(?:gh[pousr]|github_pat|glpat|glptt|dckr_pat|hvs|sbp|sb_secret|dop_v1|shp(?:at|ca|pa|ss)|figd|gsk|whsec|sntry[su]|lin_api|lin_oauth|ntn|napi|nvapi|lsv2_(?:pt|sk)|ph[xc]|r8|fgk|tvly|pplx|xai|PMAK|xapp|xox[a-z]|(?:sk|rk)_(?:live|test)|secret|ctx7sk)[-_.](?=[\\w.-]*\\d)[\\w.=-]{10,}',
  '(?:sk|fc|key|pypi|npm|hf|rnd)[-_](?:[\\w]+-)*(?=[A-Za-z]*\\d)[A-Za-z0-9]{12,}[\\w-]*', // short prefixes also start ordinary package names
  '(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])', 'AIza[\\w-]{30,}', 'ya29\\.[\\w-]{10,}', 'SG\\.[\\w-]{10,}\\.[\\w-]{10,}', 'ATATT[\\w=-]{20,}', 'pat[A-Za-z0-9]{14}\\.[a-z0-9]{20,}',
  'eyJ[\\w-]{15,}(?:\\.[\\w-]+)*=*', // a JWT, or settings packed as base64
].join('|') + ')|-----BEGIN [A-Z ]*PRIVATE KEY-----[^]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)|•{2,}', 'g');

// ---------- finding ----------
const URLS = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s"'<>`]+/gi;
const unescape = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
const escape = (s: string) => { try { return encodeURIComponent(s); } catch { return s; } };

function inUrl(at: number, url: string, scheme: string, out: Span[]) {
  // A password with an unescaped slash is not a correct address, but it is still a password.
  const login = /^[^/?#\\]*@/.exec(url.slice(scheme.length))?.[0] ?? /^[^/?#:@]+:(?!\d{1,5}[/?#])[^@]*@/.exec(url.slice(scheme.length))?.[0] ?? '';
  const start = scheme.length + login.length;
  const host = /^[^/?#\\]*/.exec(url.slice(start))![0];
  const server = `${scheme}${host}`.toLowerCase(); // a saved value never follows an address to another server
  const user = login.slice(0, -1);
  if (user && user !== ':' && (user.includes(':') || user.includes('•') || (/^https?:/i.test(scheme) && user !== 'git'))) out.push({ from: at + scheme.length, to: at + start - 1, key: `login ${server}` });
  for (const m of url.slice(start).matchAll(/[?&;#]([^=&;#?]{1,80})=([^&#]*)/g)) {
    const name = unescape(m[1]), from = at + start + m.index + m[0].length - m[2].length;
    if (isSecret(name, unescape(m[2]))) out.push({ from, to: from + m[2].length, key: `${name.toLowerCase()} ${server}` });
  }
  const path = /^[^?#]*/.exec(url.slice(start + host.length))![0];
  for (const m of path.matchAll(/[^/\\]+/g)) if (random(m[0]) && /^[\w=%+-]+$/.test(m[0])) { const from = at + start + host.length + m.index; out.push({ from, to: from + m[0].length, key: `token ${server}` }); }
  return { from: at, to: at + url.length, server };
}

/** Every secret in one text. `prev` is the argument before it; `whole` means the text is one argument. */
function find(s: string, whole: boolean, prev = ''): Span[] {
  const out: Span[] = [];
  const put = (from: number, v: string, name: string) => { if (v) out.push({ from, to: from + v.length, key: name.replace(/^-+/, '').toLowerCase() }); };
  const header = (from: number, name: string, v: string) => {
    const lead = /^\s*(?:(?:bearer|basic|token|digest)\s+)?/i.exec(v)![0].length;
    if (!ordinary(v.slice(lead))) put(from + lead, v.slice(lead), name);
  };
  if (whole) {
    const flag = /^-{1,2}([A-Za-z][\w.-]*)$/.exec(prev)?.[1] ?? '';
    const isFlag = /^(--[A-Za-z][\w.-]*|-[A-Za-z]+)(=|$)/.test(s) && !random(s);
    const head = /^(?:(--?(?:header|H)=))?([\w-]+)\s*:(?!\/\/)([^]+)$/.exec(s);
    if (flag && !isFlag && isSecret(flag, s)) {
      const pair = /^auth/i.test(flag) ? /^(?:bearer|basic|token)\s+/i.exec(s)?.[0].length ?? 0 : 0;
      put(pair, s.slice(pair), flag);
    } else if (/(^|[\s:])(bearer|basic)$/i.test(prev) && !isFlag) put(0, s, 'authorization');
    else if (/^(u|user|proxy-user|basic-auth)$/.test(flag) && /^[^:/]+:(?!\/\/)./.test(s) && !/^\d+:\d+$/.test(s)) put(0, s, flag);
    if (head && (head[1] || /^(H|headers?)$/.test(flag) ? !PLAIN_HEADER.test(head[2]) : secretName(head[2]))) header(s.length - head[3].length, head[2], head[3]);
    for (const re of [/^(-{0,2}[A-Za-z_][\w.-]*)=([^]+)$/, /^-{1,2}[\w.-]+=(-{0,2}[A-Za-z_][\w.-]*)=([^]+)$/]) {
      const m = re.exec(s);
      if (m && isSecret(m[1], m[2])) put(s.length - m[2].length, m[2], m[1]);
    }
  }
  const urls = [...s.matchAll(URLS)].map((m) => inUrl(m.index, m[0], m[1], out));
  const url = (i: number) => urls.find((u) => i >= u.from && i < u.to);
  // Inside longer text: sh -c "tool --api-key x", {"apiKey":"x"}, Server=a;Password=x
  for (const m of s.matchAll(/(?<![\w.%-])(-{0,2}[A-Za-z_][\w.-]{0,60})(=|(?<=(?<![\w-])--?[\w.-]+)[ \t]+)("(?:[^"\\\n]|\\.)*"|'[^'\n]*'|[^\s;&"',]+)/g)) {
    const quoted = /^["']/.test(m[3]) && m[3].length > 1 ? 1 : 0, v = m[3].slice(quoted, m[3].length - quoted);
    if (!url(m.index) && !(m[2] !== '=' && /^--?[A-Za-z]/.test(v)) && isSecret(m[1], v)) put(m.index + m[0].length - m[3].length + quoted, v, m[1]);
  }
  for (const m of s.matchAll(/(\\?["'])([\w.-]{1,60})\1\s*:\s*(\\?["'])((?:(?!\3)[^\n])+)\3/g)) if (isSecret(m[2], m[4])) put(m.index + m[0].length - m[3].length - m[4].length, m[4], m[2]);
  for (const m of s.matchAll(/(?<![\w-])((?:proxy-)?authorization|(?:set-)?cookie|x-[\w-]{1,40})\s*:([^\n"']+)/gi)) if (secretName(m[1])) header(m.index + m[0].length - m[2].length, m[1], m[2]);
  for (const m of s.matchAll(/(?<![\w-])bearer\s+(?=[^\s"']*\d)([\w.~+/=-]{8,})/gi)) put(m.index + m[0].length - m[1].length, m[1], 'authorization');
  for (const m of s.matchAll(TOKEN)) { const u = url(m.index); put(m.index, m[0], u ? `token ${u.server}` : 'token'); }

  // Spans that touch become one. The first one found has the most exact name.
  const done: Span[] = [];
  for (let x of out) {
    for (;;) { const i = done.findIndex((d) => x.from < d.to && d.from < x.to); if (i < 0) break; const [d] = done.splice(i, 1); x = { from: Math.min(x.from, d.from), to: Math.max(x.to, d.to), key: d.key }; }
    done.push(x);
  }
  return done.sort((a, b) => a.from - b.from);
}
const swap = (s: string, spans: Span[], f: (x: Span) => string) => { let r = '', at = 0; for (const x of spans) { r += s.slice(at, x.from) + f(x); at = x.to; } return r + s.slice(at); };

// ---------- showing ----------
export const maskArgs = (args: string[] = []): string[] => args.map((a, i) => swap(a, find(a, true, args[i - 1]), () => KEEP));
/** An address, a command, or a piece of program output. */
export const maskText = (s: string): string => swap(s, find(s, false), () => KEEP);
export const hasSecret = (s: string | string[]): boolean => (typeof s === 'string' ? maskText(s) !== s : maskArgs(s).some((a, i) => a !== s[i]));

// ---------- saving ----------
export class MaskError extends Error {}
const again = (name?: string) => new MaskError(`Enter the hidden value${name ? ` of "${name.slice(0, 80)}"` : ''} again. A saved value belongs to its old name and address.`);

function putBack(next: string[], old: string[], spansOf: (list: string[], i: number) => Span[], show: (list: string[]) => string[]): string[] {
  const seen = show(old), spans = next.map((_, i) => spansOf(next, i));
  const saved = new Map<string, string[]>(), kept = new Map<string, number>(), used = new Map<string, number>();
  old.forEach((o, i) => spansOf(old, i).forEach((x) => saved.set(x.key, [...(saved.get(x.key) ?? []), o.slice(x.from, x.to)])));
  next.forEach((n, i) => spans[i].forEach((x) => { if (n.slice(x.from, x.to) === KEEP) kept.set(x.key, (kept.get(x.key) ?? 0) + 1); }));
  // Nothing was changed at all.
  if (next.length === old.length && next.every((n, i) => n === seen[i])) return [...old];
  const out = next.map((n, i) => {
    if (!n.includes('•')) return n;
    const rest = swap(n, spans[i], () => '');
    // Dots someone really wrote, in a part that was never hidden, may stay.
    if (rest.includes('•') && !old.includes(n)) throw new MaskError('The dots stand for a hidden value. Replace all of them with the new value.');
    return swap(n, spans[i], (x) => {
      const v = n.slice(x.from, x.to);
      if (!v.includes('•')) return v;
      if (v !== KEEP) throw new MaskError(`Replace all the dots of "${x.key.slice(0, 80)}" with the new value.`);
      const all = saved.get(x.key) ?? [];
      if (new Set(all).size === 1) return all[0];
      // The same name twice, with different values: only certain while none was added or removed.
      if (!all.length || all.length !== kept.get(x.key)) throw again(x.key);
      const k = used.get(x.key) ?? 0;
      used.set(x.key, k + 1);
      return all[k];
    });
  });
  // A saved value put in a place where it would be readable is refused too.
  const check = show(out), want = show(next);
  next.forEach((n, i) => { if (n.includes(KEEP) && check[i] !== want[i] && !old.includes(n)) throw again(); });
  return out;
}
/** Takes what the page sent and returns the real arguments. Throws when a hidden value cannot be placed. */
export const restoreArgs = (next: string[], old: string[] = []) => putBack(next, old, (l, i) => find(l[i], true, l[i - 1]), maskArgs);
export const restoreText = (next: string, old?: string) => putBack([next], old === undefined ? [] : [old], (l, i) => find(l[i], false), (l) => l.map(maskText))[0];

/** Browsers accept odd spellings such as "https:/user:pass@host". Write those the usual way, so the login in them is found. */
export function tidyUrl(s: string): string {
  if (s.includes('•') || (/^https?:\/\/[^/\\]/i.test(s) && !/[\\\s]/.test(s))) return s;
  try { return new URL(s).href; } catch { return s; }
}

// ---------- cleaning messages ----------
interface Login { command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string>; token?: string }
/** The secret values of one connection, in every spelling a message could contain. */
export function secretValues(s: Login): string[] {
  const raw = new Set<string>();
  const from = (t: string, spans: Span[]) => spans.forEach((x) => {
    const v = t.slice(x.from, x.to);
    raw.add(v);
    if (!x.key.startsWith('login ') && !/^(u|user|proxy-user|basic-auth)$/.test(x.key)) return;
    const i = v.indexOf(':');
    if (i >= 0) raw.add(v.slice(i + 1));
    try { raw.add(btoa(unescape(v.replace(/\+/g, '%2B')))); } catch { /* not plain text */ }
  });
  s.args?.forEach((a, i) => from(a, find(a, true, s.args![i - 1])));
  for (const t of [s.command, s.url && tidyUrl(s.url)]) if (t) from(t, find(t, false));
  for (const [k, v] of Object.entries(s.env ?? {})) { if (isSecret(k, v)) raw.add(v); from(v, find(v, false)); }
  for (const [k, v] of Object.entries(s.headers ?? {})) if (!PLAIN_HEADER.test(k) && !ordinary(v)) { raw.add(v); raw.add(v.replace(/^(bearer|basic|token)\s+/i, '')); }
  if (s.token) raw.add(s.token);
  const all = new Set<string>();
  for (const v of raw) for (const x of [v, unescape(v), unescape(v.replace(/\+/g, '%2B')), escape(v), new URLSearchParams([['', v]]).toString().slice(1), JSON.stringify(v).slice(1, -1)]) if (x.length >= 4 && !x.includes('•')) all.add(x);
  return [...all].sort((a, b) => b.length - a.length);
}
/** Hides known values. Short ones only where they stand alone, so ordinary words survive. */
export function scrub(text: string, values: Iterable<string>): string {
  for (const v of values) if (text.includes(v)) text = v.length >= 8 ? text.replaceAll(v, KEEP) : text.replace(new RegExp(`(?<![A-Za-z0-9])${v.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')}(?![A-Za-z0-9])`, 'g'), KEEP);
  return text;
}
/** The same for every text inside an answer. */
export function scrubAll<T>(x: T, values: string[]): T {
  if (!values.length) return x;
  if (typeof x === 'string') return scrub(x, values) as T;
  if (Array.isArray(x)) return x.map((y) => scrubAll(y, values)) as T;
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, scrubAll(v, values)])) as T;
  return x;
}
