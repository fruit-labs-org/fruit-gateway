import { Badge, Button, Callout, Card, CodeBlock, ConfirmDialog, Drawer, EmptyState, IconButton, Menu, PasswordField, SearchField, SegmentedControl, Select, Spinner, Switch, Tabs, Textarea, TextField } from '@fruit-labs/design';
import { useMemo, useRef, useState } from 'react';
import { hasSecret, KEEP } from '../../src/core/mask';
import { del, get, go, Head, ok, oops, patch, plural, post, signIn, Tile, useBusy, useData, type Conn } from './lib';

const STATUS: Record<string, [string, any]> = { ready: ['Connected', 'success'], starting: ['Starting', 'neutral'], signin: ['Sign in needed', 'warning'], error: ['Problem', 'danger'], off: ['Off', 'neutral'] };
export const StatusBadge = ({ c }: { c: Conn }) => { const [t, tone] = STATUS[c.status] ?? STATUS.off; return <Badge tone={tone} dot>{t}</Badge>; };

export function SignIn({ c, size = 'sm', again }: { c: { id: string; label: string }; size?: 'sm' | 'md'; again?: boolean }) {
  const [busy, run] = useBusy();
  const copy = () => run(async () => { const { url } = await post(`connection/${c.id}/signin`); await navigator.clipboard.writeText(url); ok('Sign-in link copied', 'Open it in a private window to use a different account. It works for 10 minutes.'); });
  return <span className="row tight"><Button size={size} variant={again ? 'gray' : 'filled'} loading={busy} onClick={() => run(() => signIn(c.id))}>{again ? 'Sign in again' : 'Sign in'}</Button>
    <IconButton size={size} variant="gray" icon="copy" label="Copy the sign-in link for another browser window" onClick={copy} /></span>;
}

export function Connections() {
  const { data, reload } = useData<Conn[]>('connections', 2500);
  const ps = useData<any[]>('providers').data;
  if (!data) return <div className="wait"><Spinner /></div>;
  const groups = Object.entries(Object.groupBy(data, (c) => c.provider) as Record<string, Conn[]>);
  return (<>
    <Head title="Connections" text="Every account your agents can use."><Button variant="gray" icon="download" onClick={() => go('add/import')}>Import</Button><Button icon="plus" onClick={() => go('add')}>Add MCP</Button></Head>
    {!data.length ? <Card><EmptyState icon="link" title="Connect your first MCP" description="Pick a provider, paste an address, or import what your agents already use." action={<Button icon="plus" onClick={() => go('add')}>Add MCP</Button>} /></Card>
      : <div className="stack">{groups.map(([p, list]) => {
        const info = ps?.find((x) => x.id === p);
        return <Card key={p} className="conn-group">
          {list.map((c) => <div key={c.id} className={`conn ${c.enabled ? '' : 'is-off'}`}>
            <Tile name={info?.name ?? c.label} color={info?.color} />
            <a className="conn-main" href={`#/connections/${c.id}`}><b>{c.label}</b><span className="muted clip">{c.status === 'error' ? c.error : c.where}</span></a>
            <div className="conn-side">
              {c.changed > 0 && <Badge tone="warning">{plural(c.changed, 'changed tool')}</Badge>}
              <span className="muted count">{plural(c.tools, 'tool')}</span>
              {c.status === 'signin' ? <SignIn c={c} /> : c.status === 'error' ? <Button size="sm" variant="gray" onClick={() => post(`connection/${c.id}/restart`).then(reload, oops)}>Try again</Button> : <StatusBadge c={c} />}
              <Switch label={`Use ${c.label}`} checked={c.enabled} onChange={(enabled) => patch(`connection/${c.id}`, { enabled }).then(reload, oops)} />
            </div>
          </div>)}
          {info?.url && info.auth !== 'none' && <button type="button" className="add-more" onClick={() => go(`add/${p}`)}>+ Add another {info.name} account</button>}
        </Card>;
      })}</div>}
  </>);
}

// ---------- form shared by "add" and "edit" ----------
type Pair = [string, string];
export interface Form { label: string; provider: string; kind: 'remote' | 'local'; transport: string; url: string; auth: string; token: string; headers: Pair[]; command: string; args: string; env: Pair[]; cwd: string; oauthApp: string; scope: string }
const BLANK: Form = { label: '', provider: 'custom', kind: 'remote', transport: 'auto', url: '', auth: 'oauth', token: '', headers: [], command: '', args: '', env: [], cwd: '', oauthApp: '', scope: '' };
/** Splits a command line the way a shell does for plain words and quotes. */
const split = (s: string) => [...s.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map((m) => m[1]?.replace(/\\(["\\])/g, '$1') ?? m[2] ?? m[3]);
const join = (a: string[]) => a.map((x) => (/^[^\s"']+$/.test(x) ? x : `"${x.replace(/(["\\])/g, '\\$1')}"`)).join(' ');
const pack = (f: Form) => ({ label: f.label, provider: f.provider, ...(f.kind === 'local' ? { transport: 'stdio', command: f.command, args: split(f.args), env: Object.fromEntries(f.env), cwd: f.cwd }
  : { transport: f.transport, url: f.url, auth: f.auth, token: f.token, headers: Object.fromEntries(f.headers), oauthApp: f.oauthApp, scope: f.scope }) });

/** A saved secret shows as dots. The field looks empty while you are in it, but it keeps the saved value until you type a new one. */
function Secret({ value, onChange, required, ...rest }: { value: string; onChange: (v: string) => void; required?: boolean } & Record<string, any>) {
  const [inside, setInside] = useState(false);
  const saved = useRef(false);
  if (value === KEEP) saved.current = true;
  return <PasswordField autoComplete="off" {...rest} required={required && value !== KEEP} value={inside && value === KEEP ? '' : value} onFocus={() => setInside(true)} onBlur={() => setInside(false)} onChange={(e: any) => onChange(e.target.value || (saved.current ? KEEP : ''))} />;
}
function Pairs({ label, value, onChange, name }: { label: string; value: Pair[]; onChange: (v: Pair[]) => void; name: string }) {
  const put = (i: number, p: Pair) => onChange(value.map((x, j) => (j === i ? p : x)));
  const ids = useRef<number[]>([]), next = useRef(0); // a row keeps its own state when one above it is removed
  while (ids.current.length < value.length) ids.current.push(next.current++);
  return <fieldset className="pairs"><legend>{label}</legend>
    {value.map(([k, v], i) => <div className="pair" key={ids.current[i]}>
      <TextField aria-label={`${name} ${i + 1} name`} placeholder="Name" value={k} onChange={(e: any) => put(i, [e.target.value, v])} />
      <Secret label={null} aria-label={`${name} ${i + 1} value`} placeholder="Value" value={v} onChange={(x) => put(i, [k, x])} />
      <IconButton icon="xmark" variant="plain" label={`Remove ${name} ${i + 1}`} onClick={() => { ids.current.splice(i, 1); onChange(value.filter((_, j) => j !== i)); }} /></div>)}
    <Button variant="gray" size="sm" icon="plus" onClick={() => onChange([...value, ['', '']])}>Add {name}</Button></fieldset>;
}
const DOTS = 'The dots are a saved value. Leave them to keep it, or type a new value over all of them.';
function Fields({ f, set, hint, docs }: { f: Form; set: (f: Form) => void; hint?: string; docs?: string }) {
  const on = (k: keyof Form) => ({ value: f[k] as string, onChange: (e: any) => set({ ...f, [k]: e.target.value }) });
  const apps = useData<any>('settings').data?.apps as any[] | undefined;
  const inUrl = hasSecret(f.url), inArgs = hasSecret(split(f.args));
  const [more, setMore] = useState(f.headers.length > 0 || !!f.cwd || !!f.oauthApp || !!f.scope || f.transport === 'sse');
  return (<div className="stack">
    <TextField label="Name" required maxLength={60} placeholder="GitHub work" hint="Use a name that tells your accounts apart. Tool names start with it." {...on('label')} />
    {f.kind === 'remote' ? <>
      <TextField label="Address" required type="url" placeholder="https://example.com/mcp" hint={inUrl ? 'There is a key or password in this address. It is saved encrypted and shown as dots. If the provider allows it, use an access token or a header below instead.' : f.url.includes(KEEP) ? DOTS : undefined} {...on('url')} />
      <Select label="How to sign in" value={f.auth} onChange={(auth) => set({ ...f, auth })} options={[{ value: 'oauth', label: 'In the browser (OAuth)', description: 'You sign in on the provider’s own page' }, { value: 'token', label: 'With an access token or API key', description: 'Sent as a Bearer token' }, { value: 'none', label: 'No sign-in, or custom headers' }]} />
      {f.auth === 'token' && <Secret label="Access token" required hint={(hint || docs) && <span>{hint} {docs && <a href={docs} target="_blank" rel="noreferrer">Open the token page</a>}</span>} value={f.token} onChange={(token) => set({ ...f, token })} />}
      {more ? <>
        <Select label="Connection type" value={f.transport} onChange={(transport) => set({ ...f, transport })} options={[{ value: 'auto', label: 'Find out automatically' }, { value: 'http', label: 'Streamable HTTP' }, { value: 'sse', label: 'SSE (older servers)' }]} />
        {f.auth === 'oauth' && <><Select label="OAuth app" value={f.oauthApp} onChange={(oauthApp) => set({ ...f, oauthApp })} hint="Most providers register Fruit Gateway by themselves. Add your own app in Settings if one does not." options={[{ value: '', label: 'Register automatically' }, ...(apps ?? []).map((a) => ({ value: a.id, label: a.label }))]} />
          <TextField label="Scopes" optional hint="Leave empty to use what the provider suggests" {...on('scope')} /></>}
        <Pairs label="Headers" name="header" value={f.headers} onChange={(headers) => set({ ...f, headers })} />
      </> : <Button variant="plain" size="sm" onClick={() => setMore(true)}>More options</Button>}
    </> : <>
      <Callout tone="warning">This program runs on {location.hostname === '127.0.0.1' || location.hostname === 'localhost' ? 'your computer' : 'the server'} with your permissions. Only add ones you trust.</Callout>
      <TextField label="Command" required placeholder="npx" {...on('command')} />
      <TextField label="Arguments" placeholder="-y @playwright/mcp@latest" hint={inArgs ? 'There is a key or password in here. It is saved encrypted and shown as dots. If the program can read it from an environment variable, add it below instead.' : f.args.includes(KEEP) ? DOTS : 'Put quotes around parts that contain spaces'} {...on('args')} />
      <Pairs label="Environment variables" name="variable" value={f.env} onChange={(env) => set({ ...f, env })} />
      {more ? <TextField label="Working folder" optional {...on('cwd')} /> : <Button variant="plain" size="sm" onClick={() => setMore(true)}>More options</Button>}
    </>}
  </div>);
}

// ---------- add ----------
export function Add({ route }: { route?: string }) {
  const ps = useData<any[]>('providers').data;
  const mine = useData<Conn[]>('connections').data;
  const [q, setQ] = useState('');
  const [f, setF] = useState<Form | null>(null);
  const [asked, setAsked] = useState<Record<string, string>>({});
  const [busy, run] = useBusy();
  const picked = ps?.find((p) => p.id === route) ?? (route === 'custom' ? { id: 'custom', name: 'your MCP' } : undefined);
  const form = useMemo<Form | null>(() => {
    if (!picked || !mine) return null;
    if (picked.id === 'custom') return BLANK;
    const n = mine.filter((c) => c.provider === picked.id).length;
    return { ...BLANK, provider: picked.id, label: n ? `${picked.name} ${n + 1}` : picked.name, kind: picked.transport === 'stdio' ? 'local' : 'remote', url: picked.url ?? '', auth: picked.auth, command: picked.command ?? '', args: join(picked.args ?? []) };
  }, [picked?.id, mine]);
  if (!ps || !mine) return <div className="wait"><Spinner /></div>;
  if (route === 'import') return <Import />;
  const now = f && f.provider === picked?.id ? f : form;
  if (picked && now) {
    const missing = (picked.ask ?? []).some((a: any) => !asked[a.label]?.trim());
    const save = () => run(async () => {
      const body = pack(now) as any;
      for (const a of picked.ask ?? []) if (a.arg) body.args = [...body.args, asked[a.label].trim()];
      const c = await post<Conn>('connections', body);
      go(`connections/${c.id}`);
      if (now.kind === 'remote' && now.auth === 'oauth') await signIn(c.id);
    });
    return (<>
      <Head title={`Add ${picked.name}`} text={picked.hint && now.auth !== 'token' ? picked.hint : picked.about} />
      <Card className="narrow"><form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {picked.id === 'custom' && <SegmentedControl label="Kind" value={now.kind} onChange={(kind: any) => setF({ ...now, kind })} options={[{ value: 'remote', label: 'Web address' }, { value: 'local', label: 'Local program' }]} />}
        {(picked.ask ?? []).map((a: any) => <TextField key={a.label} label={a.label} hint={a.hint} required value={asked[a.label] ?? ''} onChange={(e: any) => setAsked({ ...asked, [a.label]: e.target.value })} />)}
        <Fields key={picked.id + now.kind} f={now} set={setF} hint={picked.hint} docs={picked.docs} />
        <div className="row end"><Button variant="gray" onClick={() => go('add')}>Back</Button><Button type="submit" loading={busy} disabled={missing}>{now.kind === 'remote' && now.auth === 'oauth' ? 'Add and sign in' : 'Add'}</Button></div>
      </form></Card>
    </>);
  }
  const hits = ps.filter((p) => `${p.name} ${p.about}`.toLowerCase().includes(q.toLowerCase()));
  return (<>
    <Head title="Add MCP" text="Pick a provider. You can add the same one as many times as you have accounts."><Button variant="gray" icon="download" onClick={() => go('add/import')}>Import</Button><Button variant="gray" icon="link" onClick={() => go('add/custom')}>Custom MCP</Button></Head>
    <SearchField placeholder="Search providers" aria-label="Search providers" value={q} onChange={(e: any) => setQ(e.target?.value ?? e)} onClear={() => setQ('')} />
    <div className="cards">{hits.map((p) => { const n = mine.filter((c) => c.provider === p.id).length; return (
      <button type="button" className="pick" key={p.id} onClick={() => go(`add/${p.id}`)}><Tile name={p.name} color={p.color} /><span><b>{p.name}</b><span className="muted">{p.about}</span></span>{n > 0 && <Badge tone="accent">{n} added</Badge>}</button>); })}
      <button type="button" className="pick dashed" onClick={() => go('add/custom')}><span className="tile plus" aria-hidden="true">+</span><span><b>Something else</b><span className="muted">Any MCP address or local program</span></span></button></div>
  </>);
}

function Import() {
  const { data } = useData<any[]>('import');
  const [pasted, setPasted] = useState<any[]>([]);
  const [text, setText] = useState('');
  const [no, setNo] = useState<Set<string>>(new Set());
  const [busy, run] = useBusy();
  if (!data) return <div className="wait"><Spinner /></div>;
  const all = [...pasted, ...data.filter((d) => !pasted.some((p) => p.id === d.id))];
  const on = all.filter((d) => (d.have ? no.has(`+${d.id}`) : !no.has(d.id)));
  const flip = (d: any) => { const k = d.have ? `+${d.id}` : d.id; const n = new Set(no); n.has(k) ? n.delete(k) : n.add(k); setNo(n); };
  return (<>
    <Head title="Import" text="MCPs your agents already use on this computer. Their own settings stay as they are." />
    <Card>{all.length ? all.map((d) => <div className="conn" key={d.id}><Tile name={d.name} /><div className="conn-main"><b>{d.name}</b><span className="muted clip">{d.where}</span><span className="muted">From {d.app}{d.secrets.length ? ` · copies ${d.secrets.join(', ')}` : ''}</span></div>
      <div className="conn-side">{d.have && <Badge>Already added</Badge>}<Switch label={`Import ${d.name}`} checked={on.includes(d)} onChange={() => flip(d)} /></div></div>)
      : <EmptyState icon="search" title="Nothing found" description="No MCPs in your agents’ settings. You can paste a settings block below." />}
      {all.length > 0 && <div className="row end pad"><Button loading={busy} disabled={!on.length} onClick={() => run(async () => { const r = await post<any[]>('import', { ids: on.map((d) => d.id) }); ok(`${plural(r.length, 'MCP')} added`); go('connections'); })}>Add {on.length}</Button></div>}</Card>
    <Card title="Paste a settings block" subtitle="The “mcpServers” JSON from any MCP’s instructions"><div className="stack">
      <Textarea aria-label="Settings block" rows={6} className="mono" value={text} onChange={(e: any) => setText(e.target.value)} placeholder={'{ "mcpServers": { "example": { "command": "npx", "args": ["-y", "example-mcp"] } } }'} />
      <div className="row end"><Button variant="gray" disabled={!text.trim()} onClick={() => run(async () => { setPasted(await post('parse', { text })); setText(''); })}>Read it</Button></div></div></Card>
  </>);
}

// ---------- tools ----------
export function ToolRow({ t, off, changed, onToggle, onOpen }: { t: any; off: boolean; changed: boolean; onToggle: (on: boolean) => void; onOpen: () => void }) {
  return <div className={`tool ${off ? 'is-off' : ''}`}><button type="button" className="tool-main" onClick={onOpen}><b>{t.title || t.name}</b><span className="muted clip">{t.description || 'No description'}</span></button>
    {changed && <Badge tone="warning">Changed</Badge>}{t.readOnly && <Badge>Read only</Badge>}{t.destructive && <Badge tone="danger">Can delete</Badge>}<Switch label={`Allow ${t.name}`} checked={!off} onChange={onToggle} /></div>;
}
function example(schema: any): any {
  const o: any = {};
  for (const k of schema?.required ?? []) { const p = schema.properties?.[k] ?? {}; o[k] = p.default ?? p.enum?.[0] ?? (p.type === 'number' || p.type === 'integer' ? 0 : p.type === 'boolean' ? false : p.type === 'array' ? [] : p.type === 'object' ? {} : ''); }
  return o;
}
export function ToolDrawer({ conn, tool, onClose }: { conn: { id: string; label: string; slug: string }; tool: any; onClose: () => void }) {
  const [args, setArgs] = useState(() => JSON.stringify(example(tool.schema), null, 2));
  const [out, setOut] = useState<any>(null);
  const [busy, run] = useBusy();
  const test = () => run(async () => { let a; try { a = JSON.parse(args || '{}'); } catch { throw new Error('The input is not valid JSON'); } setOut(null); setOut(await post(`connection/${conn.id}/try`, { tool: tool.name, arguments: a })); });
  const shown = out && (out.result.content ?? []).map((b: any) => (b.type === 'text' ? b.text : JSON.stringify({ ...b, data: b.data ? `(${b.data.length} characters)` : undefined }, null, 2))).join('\n');
  return <Drawer open onClose={onClose} title={tool.title || tool.name} width={560} footer={<Button loading={busy} onClick={test} icon="play">Run it</Button>}><div className="stack">
    <p className="tool-text">{tool.description || 'This tool has no description.'}</p>
    <p className="muted">Agents see it as <code>{conn.slug}__{tool.name}</code></p>
    {tool.destructive && <Callout tone="warning">This tool says it can delete or overwrite things. A test run is real.</Callout>}
    <Textarea label="Input" className="mono" rows={8} value={args} onChange={(e: any) => setArgs(e.target.value)} />
    {out && <div className="stack tight"><p className="row"><Badge tone={out.result.isError ? 'danger' : 'success'} dot>{out.result.isError ? 'Error' : 'Worked'}</Badge><span className="muted">{out.ms} ms</span></p><CodeBlock code={(shown || JSON.stringify(out.result, null, 2)).slice(0, 20000)} title="Answer" /></div>}
    <CodeBlock title="Input schema" language="json" code={JSON.stringify(tool.schema, null, 2)} />
  </div></Drawer>;
}

// ---------- one connection ----------
export function Connection({ id }: { id: string }) {
  const { data: c, error, reload } = useData<any>(`connection/${id}`, 2000);
  const [tab, setTab] = useState('tools');
  const [tool, setTool] = useState<any>(null);
  const [gone, setGone] = useState(false);
  const [q, setQ] = useState('');
  const [f, setF] = useState<Form | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [busy, run] = useBusy();
  if (error?.status === 404) return <><Head title="Connections" /><Card><EmptyState icon="link" title="This connection no longer exists" action={<Button onClick={() => go('connections')}>All connections</Button>} /></Card></>;
  if (!c) return <div className="wait"><Spinner /></div>;
  const s = c.secret;
  const form: Form = f ?? { ...BLANK, label: c.label, provider: c.provider, kind: c.transport === 'stdio' ? 'local' : 'remote', transport: c.transport, url: s.url ?? '', auth: s.auth ?? 'none', token: s.token ?? '', headers: Object.entries(s.headers ?? {}) as Pair[], command: s.command ?? '', args: join(s.args ?? []), env: Object.entries(s.env ?? {}) as Pair[], cwd: s.cwd ?? '', oauthApp: s.oauthApp ?? '', scope: s.scope ?? '' };
  const toggle = (names: string[], on: boolean) => patch(`connection/${id}`, { offTools: on ? c.offTools.filter((n: string) => !names.includes(n)) : [...new Set([...c.offTools, ...names])] }).then(reload, oops);
  const tools = c.toolList.filter((t: any) => `${t.name} ${t.title ?? ''} ${t.description}`.toLowerCase().includes(q.toLowerCase()));
  return (<>
    <a className="back" href="#/connections">← Connections</a>
    <Head title={<span className="row"><Tile name={c.label} color={c.color} />{c.label}</span>} text={c.where}>
      <StatusBadge c={c} />{c.auth === 'oauth' && c.status !== 'signin' && <SignIn c={c} size="md" again={c.signedIn} />}
      <Menu label="More" trigger={<IconButton icon="ellipsis" label="More actions" />} align="end" items={[
        { label: 'Restart', icon: 'play', onSelect: () => post(`connection/${id}/restart`).then(reload, oops) },
        { label: c.enabled ? 'Switch off' : 'Switch on', icon: 'lock', onSelect: () => patch(`connection/${id}`, { enabled: !c.enabled }).then(reload, oops) },
        ...(c.signedIn ? [{ label: 'Forget this sign-in', icon: 'logout', onSelect: () => post(`connection/${id}/signout`).then(reload, oops) }] : []), '-' as const,
        { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setGone(true) }]} />
    </Head>
    {c.status === 'signin' && <Callout tone="warning" title={`Sign in to ${c.label}`}><div className="stack tight"><span>You sign in on the provider’s own page. For a second account, copy the link and open it in a private window.</span><SignIn c={c} /></div></Callout>}
    {c.status === 'error' && <Callout tone="danger" title="This connection has a problem"><div className="stack tight"><span>{c.error}</span><span><Button size="sm" variant="gray" onClick={() => post(`connection/${id}/restart`).then(reload, oops)}>Try again</Button></span></div></Callout>}
    {c.changedTools.length > 0 && <Callout tone="warning" title={`${plural(c.changedTools.length, 'tool')} new or changed since you added this`}><div className="stack tight"><span>{c.changedTools.join(', ')}. A tool’s description steers what an agent does. Read it, then accept it.</span><span><Button size="sm" variant="gray" onClick={() => post(`connection/${id}/accept`, {}).then(() => { ok('Accepted'); reload(); }, oops)}>Accept the changes</Button></span></div></Callout>}
    <Tabs value={tab} onChange={setTab} tabs={[{ value: 'tools', label: 'Tools', count: c.toolList.length }, { value: 'edit', label: 'Settings' }, ...(c.transport === 'stdio' ? [{ value: 'log', label: 'Program output' }] : [])]} />
    {tab === 'tools' && <Card>{c.toolList.length ? <>
      <div className="row between pad"><SearchField size="sm" placeholder="Search tools" aria-label="Search tools" value={q} onChange={(e: any) => setQ(e.target?.value ?? e)} onClear={() => setQ('')} /><span className="row tight"><Button size="sm" variant="gray" onClick={() => toggle(tools.map((t: any) => t.name), true)}>Allow all</Button><Button size="sm" variant="gray" onClick={() => toggle(tools.map((t: any) => t.name), false)}>Block all</Button></span></div>
      {tools.map((t: any) => <ToolRow key={t.name} t={t} off={c.offTools.includes(t.name)} changed={c.changedTools.includes(t.name)} onToggle={(on) => toggle([t.name], on)} onOpen={() => setTool(t)} />)}
      {!tools.length && <p className="muted pad">No tool matches “{q}”.</p>}</>
      : <EmptyState icon="grid" title={c.status === 'starting' ? 'Starting…' : 'No tools yet'} description={c.status === 'ready' ? 'This MCP offers no tools.' : 'Tools appear here once it is connected.'} />}</Card>}
    {tab === 'edit' && <Card className="narrow"><form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { const { provider, ...b } = pack(form); await patch(`connection/${id}`, { ...(f ? b : { label: b.label }), ...(slug !== null ? { slug } : {}) }); setF(null); setSlug(null); ok('Saved'); await reload(); }); }}>
      <Fields key={id} f={form} set={setF} />
      <TextField label="Tool prefix" hint="Every tool name starts with this. Changing it renames the tools for your agents." value={slug ?? c.slug} onChange={(e: any) => setSlug(e.target.value)} />
      <div className="row end"><Button type="submit" loading={busy} disabled={!f && slug === null}>Save</Button></div></form></Card>}
    {tab === 'log' && <CodeBlock title="What the program printed" code={c.log || 'Nothing yet.'} />}
    {c.server && <p className="muted small">{c.server.name} {c.server.version} · MCP {c.protocol}{c.resources ? ` · ${plural(c.resources, 'resource')}` : ''}{c.prompts ? ` · ${plural(c.prompts, 'prompt')}` : ''}</p>}
    {tool && <ToolDrawer conn={c} tool={tool} onClose={() => setTool(null)} />}
    <ConfirmDialog open={gone} tone="danger" title={`Delete ${c.label}?`} description="Its saved login is deleted from this gateway and agents lose its tools. Your account at the provider is not touched." confirmLabel="Delete" onCancel={() => setGone(false)} onConfirm={() => del(`connection/${id}`).then(() => { ok('Deleted'); go('connections'); }, oops)} />
  </>);
}

export function Tools() {
  const { data, reload } = useData<Conn[]>('connections');
  const [all, setAll] = useState<Record<string, any>>({});
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<any>(null);
  useMemo(() => { data?.forEach((c) => get(`connection/${c.id}`).then((d) => setAll((a) => ({ ...a, [c.id]: d })), () => {})); }, [data]);
  if (!data) return <div className="wait"><Spinner /></div>;
  const flip = (c: any, name: string, on: boolean) => { const offTools = on ? c.offTools.filter((n: string) => n !== name) : [...c.offTools, name]; setAll({ ...all, [c.id]: { ...c, offTools } }); patch(`connection/${c.id}`, { offTools }).catch((e) => { oops(e); reload(); }); };
  const full = data.map((c) => all[c.id]).filter(Boolean);
  const hit = (t: any) => `${t.name} ${t.title ?? ''} ${t.description}`.toLowerCase().includes(q.toLowerCase());
  const total = full.reduce((n, c) => n + c.toolList.length - c.offTools.length, 0);
  return (<>
    <Head title="Tools" text={`${plural(Math.max(total, 0), 'tool')} allowed. A tool you switch off here is off for every agent.`} />
    <SearchField placeholder="Search every tool" aria-label="Search every tool" value={q} onChange={(e: any) => setQ(e.target?.value ?? e)} onClear={() => setQ('')} />
    <div className="stack">{full.map((c) => { const list = c.toolList.filter(hit); return list.length > 0 && (
      <Card key={c.id}><a className="tool-head" href={`#/connections/${c.id}`}><Tile name={c.label} size={28} color={c.color} /><b>{c.label}</b><span className="muted">{plural(list.length, 'tool')}</span></a>
        {list.map((t: any) => <ToolRow key={t.name} t={t} off={c.offTools.includes(t.name)} changed={c.changedTools.includes(t.name)} onToggle={(on) => flip(c, t.name, on)} onOpen={() => setOpen({ c, t })} />)}</Card>); })}
      {q && full.length > 0 && !full.some((c) => c.toolList.some((t: any) => hit(t))) && <p className="muted">No tool matches “{q}”.</p>}
      {!data.length && <Card><EmptyState icon="grid" title="No tools yet" description="Connect an MCP and its tools appear here." action={<Button onClick={() => go('add')}>Add MCP</Button>} /></Card>}</div>
    {open && <ToolDrawer conn={open.c} tool={open.t} onClose={() => setOpen(null)} />}
  </>);
}
