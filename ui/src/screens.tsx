import { Badge, BarChart, Button, Callout, Card, CodeBlock, ColorPicker, ConfirmDialog, CopyButton, EmptyState, Modal, PasswordField, SegmentedControl, Select, Spinner, StatTile, Switch, TextField } from '@fruit-labs/design';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Recovery } from './auth';
import { SignIn, StatusBadge } from './connections';
import { ago, api, del, go, Head, Mark, ok, oops, patch, plural, post, Tile, useBusy, useData, type Conn, type State } from './lib';

const Wait = () => <div className="wait"><Spinner /></div>;
const Calls = ({ rows, onOpen }: { rows: any[]; onOpen?: (r: any) => void }) => <div>{rows.map((r) => { const inner = <><span className={`dot ${r.ok ? 'good' : 'bad'}`} role="img" aria-label={r.ok ? 'Worked' : 'Failed'} /><span className="call-main"><b className="clip">{r.tool}</b><span className="muted clip">{r.conn} · {r.agent}</span></span><span className="muted num">{r.ms < 1000 ? `${r.ms} ms` : `${(r.ms / 1000).toFixed(1)} s`}</span><span className="muted num when">{ago(r.ts)}</span></>; return onOpen && r.detail ? <button type="button" className="call" key={r.id} onClick={() => onOpen(r)}>{inner}</button> : <div className="call" key={r.id}>{inner}</div>; })}</div>;

export function Home({ state }: { state: State }) {
  const { data: d } = useData<any>('home', 3000);
  if (!d) return <Wait />;
  const on = d.connections.filter((c: Conn) => c.enabled);
  const fix = on.filter((c: Conn) => c.status === 'signin' || c.status === 'error' || c.changed > 0);
  const calls = d.days.reduce((n: number, x: any) => n + x.ok + x.failed, 0);
  const steps = [
    { done: d.connections.length > 0, title: 'Connect an MCP', text: 'GitHub, Notion, a local program, anything that speaks MCP.', to: 'add', label: 'Add MCP' },
    { done: d.agents > 0, title: 'Connect an agent', text: 'Claude Code, Codex, Cursor and others. Once per agent.', to: 'agents', label: 'Connect agent' },
    { done: d.used, title: 'Ask your agent to use a tool', text: 'Its first call shows up here.', to: '', label: '' }];
  return (<>
    <Head title={state.look.name} text="Your agents connect here once and reach every account." ><Button icon="plus" onClick={() => go('add')}>Add MCP</Button></Head>
    {steps.some((s) => !s.done) && <Card title="Get started"><ol className="steps">{steps.map((s, i) => <li key={s.title} className={s.done ? 'done' : ''}><span className="step-n" aria-hidden="true">{s.done ? '✓' : i + 1}</span><span><b>{s.title}{s.done && <span className="sr-only"> (done)</span>}</b><span className="muted">{s.text}</span></span>{!s.done && s.label && <Button size="sm" variant={i === steps.findIndex((x) => !x.done) ? 'filled' : 'gray'} onClick={() => go(s.to)}>{s.label}</Button>}</li>)}</ol></Card>}
    <div className="stats"><StatTile label="Connected" value={`${on.filter((c: Conn) => c.status === 'ready').length} of ${on.length}`} /><StatTile label="Tools available" value={d.tools.toLocaleString()} /><StatTile label="Agents" value={d.agents} /><StatTile label="Calls in 14 days" value={calls.toLocaleString()} /></div>
    {fix.length > 0 && <Card title="Needs your attention">{fix.map((c: Conn) => <div className="conn" key={c.id}><Tile name={c.label} color={c.color} /><a className="conn-main" href={`#/connections/${c.id}`}><b>{c.label}</b><span className="muted clip">{c.status === 'error' ? c.error : c.status === 'signin' ? 'Sign in to use its tools' : `${plural(c.changed, 'tool')} changed`}</span></a><div className="conn-side">{c.status === 'signin' ? <SignIn c={c} /> : <><StatusBadge c={c} /><Button size="sm" variant="gray" onClick={() => go(`connections/${c.id}`)}>Look</Button></>}</div></div>)}</Card>}
    <div className="two">
      <Card title="Agent address" subtitle="One address for every agent"><div className="stack"><div className="address"><code>{d.endpoint}</code><CopyButton text={d.endpoint} label="Copy" variant="gray" /></div><Button variant="tinted" onClick={() => go('agents')}>Connect an agent</Button></div></Card>
      <Card title="Latest calls" actions={d.recent.length > 0 && <Button size="sm" variant="plain" onClick={() => go('activity')}>All</Button>}>{d.recent.length ? <Calls rows={d.recent} /> : <p className="muted">Nothing yet. Calls from your agents show up here.</p>}</Card>
    </div>
    {calls > 0 && <Card><BarChart title="Calls per day" subtitle="Last 14 days" stacked height={200} format={(n) => (Number.isInteger(n) ? n.toLocaleString() : '')} labels={d.days.map((x: any) => String(Number(x.day.slice(8))))} series={[{ name: 'Worked', data: d.days.map((x: any) => x.ok) }, { name: 'Failed', data: d.days.map((x: any) => x.failed), color: 'var(--fd-danger)' }]} /></Card>}
  </>);
}

// ---------- profiles ----------
export function Profiles({ id }: { id?: string }) {
  const { data, reload } = useData<any[]>('profiles');
  useEffect(() => { if (data) reload(); }, [id]); // it may have been made or changed in another tab
  if (!data) return <Wait />;
  if (id && id !== 'new' && !data.some((x) => x.id === id)) return <><Head title="Profiles" /><Card><EmptyState icon="person" title="This profile no longer exists" action={<Button onClick={() => go('profiles')}>All profiles</Button>} /></Card></>;
  if (id) return <ProfileEdit key={id} p={data.find((x) => x.id === id)} onSaved={reload} />;
  return (<>
    <Head title="Profiles" text="A profile decides which accounts and tools an agent can use."><Button icon="plus" onClick={() => go('profiles/new')}>New profile</Button></Head>
    <div className="cards">{data.map((p) => <a className="pick tall" key={p.id} href={`#/profiles/${p.id}`}><span><b>{p.name}</b><span className="muted">{plural(p.tools, 'tool')} · {plural(p.agents, 'agent')}</span></span><Badge tone={p.mode === 'search' ? 'accent' : 'neutral'}>{p.mode === 'search' ? 'Search mode' : 'All tools listed'}</Badge></a>)}</div>
  </>);
}
function ProfileEdit({ p, onSaved }: { p?: any; onSaved: () => void }) {
  const conns = useData<Conn[]>('connections').data;
  const [v, set] = useState(() => ({ name: p?.name ?? '', mode: p?.mode ?? 'all', includeNew: p?.includeNew ?? false, rules: (p?.rules ?? {}) as Record<string, { on: boolean; off: string[] }> }));
  const [open, setOpen] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, run] = useBusy();
  const detail = useData<any>(open ? `connection/${open}` : null).data;
  if (!conns) return <Wait />;
  const rule = (id: string) => v.rules[id] ?? { on: v.includeNew, off: [] };
  const put = (id: string, r: Partial<{ on: boolean; off: string[] }>) => set({ ...v, rules: { ...v.rules, [id]: { ...rule(id), ...r } } });
  const save = () => run(async () => { await api('PUT', `profile/${p?.id ?? 'new'}`, { ...v, rules: Object.fromEntries(conns.map((c) => [c.id, rule(c.id)])) }); ok('Saved'); onSaved(); go('profiles'); });
  return (<>
    <a className="back" href="#/profiles">← Profiles</a>
    <Head title={p ? p.name : 'New profile'} />
    <Card><form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <TextField label="Name" required maxLength={60} placeholder="Work only" value={v.name} onChange={(e: any) => set({ ...v, name: e.target.value })} />
      <div><p className="label">How agents see the tools</p><SegmentedControl label="How agents see the tools" value={v.mode} onChange={(mode) => set({ ...v, mode })} options={[{ value: 'all', label: 'List every tool' }, { value: 'search', label: 'Search mode' }]} />
        <p className="muted small">{v.mode === 'search' ? 'Agents get two tools, “find tool” and “call tool”. This saves a lot of context when you have many tools.' : 'Agents see each tool by name. Best for a small set of tools.'}</p></div>
      <div className="row between keep"><span><b>Include MCPs I add later</b><span className="muted block">New connections are allowed by themselves</span></span><Switch label="Include MCPs I add later" checked={v.includeNew} onChange={(includeNew) => set({ ...v, includeNew, rules: Object.fromEntries(conns.map((c) => [c.id, rule(c.id)])) })} /></div>
      <div><p className="label">Accounts</p>{conns.map((c) => { const r = rule(c.id); return <div key={c.id}><div className="conn"><Tile name={c.label} color={c.color} size={32} /><div className="conn-main"><b>{c.label}</b><span className="muted">{r.on ? plural(Math.max(0, c.tools - r.off.length), 'tool') : 'Not allowed'}</span></div><div className="conn-side">{r.on && c.tools > 0 && <Button size="sm" variant="plain" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Close' : 'Choose tools'}</Button>}<Switch label={`Allow ${c.label}`} checked={r.on} onChange={(on) => put(c.id, { on })} /></div></div>
        {open === c.id && r.on && (detail ? <div className="sub">{detail.toolList.map((t: any) => <div className="tool" key={t.name}><span className="tool-main"><b>{t.title || t.name}</b><span className="muted clip">{t.description}</span></span><Switch label={`Allow ${t.name}`} checked={!r.off.includes(t.name) && !detail.offTools.includes(t.name)} disabled={detail.offTools.includes(t.name)} onChange={(on) => put(c.id, { off: on ? r.off.filter((n) => n !== t.name) : [...r.off, t.name] })} /></div>)}</div> : <Wait />)}</div>; })}
        {!conns.length && <p className="muted">No connections yet.</p>}</div>
      <div className="row between">{p && p.id !== 'default' ? <Button variant="destructive" onClick={() => setGone(true)}>Delete profile</Button> : <span />}<Button type="submit" loading={busy}>Save</Button></div>
    </form></Card>
    <ConfirmDialog open={gone} tone="danger" title={`Delete ${p?.name}?`} description="Agents that use it switch to the first profile." confirmLabel="Delete" onCancel={() => setGone(false)} onConfirm={() => del(`profile/${p.id}`).then(() => { onSaved(); go('profiles'); }, oops)} />
  </>);
}

// ---------- agents ----------
export function Agents({ state }: { state: State }) {
  const { data, reload } = useData<any>('agents', 5000);
  const profiles = useData<any[]>('profiles').data ?? [];
  const [add, setAdd] = useState<any>(null);
  const [made, setMade] = useState<any>(null);
  const [gone, setGone] = useState<any>(null);
  const [busy, run] = useBusy();
  if (!data) return <Wait />;
  const opts = profiles.map((p) => ({ value: p.id, label: p.name }));
  const create = (write: boolean) => run(async () => { const r = await post('agents', { app: add.id, name: add.name, profile: add.profile, write }); setAdd(null); await reload(); if (r.key) setMade({ ...r, app: add }); else ok(`${add.name} is connected`, 'Restart it to see your tools.'); });
  return (<>
    <Head title="Agents" text="Each agent gets its own key, so you can limit or remove one without touching the others."><Button icon="plus" onClick={() => setAdd({ name: '', profile: 'default' })}>Other agent</Button></Head>
    {data.agents.length > 0 && <Card title="Connected">{data.agents.map((a: any) => <div className="conn" key={a.id}><Tile name={a.name} /><div className="conn-main"><b>{a.name}</b><span className="muted">{a.lastUsed ? `Last used ${ago(a.lastUsed).toLowerCase()}` : 'Not used yet'}{a.kind === 'oauth' ? ' · signed in with the browser' : ` · key ${a.prefix}…`}</span></div><div className="conn-side"><Select size="sm" aria-label={`Profile for ${a.name}`} value={a.profile} options={opts} onChange={(profile) => patch(`agent/${a.id}`, { profile }).then(reload, oops)} /><Button size="sm" variant="gray" onClick={() => setGone(a)}>Remove</Button></div></div>)}</Card>}
    {state.local && <Card title="On this computer" subtitle="One click adds Fruit Gateway to the app’s settings. A copy of the old settings is kept next to them."><div className="cards flush">{data.apps.filter((a: any) => a.detected).map((a: any) => <div className="pick still" key={a.id}><Tile name={a.name} /><span><b>{a.name}</b><span className="muted">{a.connected ? 'Connected' : 'Found on this computer'}</span></span><Button size="sm" variant={a.connected ? 'gray' : 'filled'} onClick={() => setAdd({ ...a, profile: 'default' })}>{a.connected ? 'Reconnect' : 'Connect'}</Button></div>)}</div>{!data.apps.some((a: any) => a.detected) && <p className="muted">No supported apps found. Use “Other agent”.</p>}</Card>}
    <Card title="By hand"><div className="stack"><p className="muted">Any agent that supports MCP over HTTP can use this address. Agents that support OAuth can sign in with the browser. Others need a key from “Other agent”.</p><div className="address"><code>{data.endpoint}</code><CopyButton text={data.endpoint} label="Copy" variant="gray" /></div></div></Card>
    <Modal open={!!add} onClose={() => setAdd(null)} title={add?.id ? `Connect ${add.name}` : 'Connect another agent'} description={add?.id ? `This changes ${add.file}. A backup is saved first.` : 'You get a key and a settings block to paste.'} footer={<><Button variant="gray" onClick={() => setAdd(null)}>Cancel</Button>{add?.id && <Button variant="gray" loading={busy} onClick={() => create(false)}>Show me the settings</Button>}<Button loading={busy} disabled={!add?.name} onClick={() => create(!!add?.id)}>{add?.id ? 'Connect' : 'Create key'}</Button></>}>
      <div className="stack">{!add?.id && <TextField label="Name" required maxLength={60} placeholder="My agent" value={add?.name ?? ''} onChange={(e: any) => setAdd({ ...add, name: e.target.value })} />}<Select label="What it can use" value={add?.profile} onChange={(profile) => setAdd({ ...add, profile })} options={profiles.map((p) => ({ value: p.id, label: p.name, description: plural(p.tools, 'tool') }))} /></div></Modal>
    <Modal open={!!made} onClose={() => setMade(null)} size="lg" title="Copy the settings now" description="The key is shown only this once." footer={<Button onClick={() => setMade(null)}>Done</Button>}>{made && <div className="stack">{made.manual && <Callout tone="warning">{made.manual}. Add this part by hand.</Callout>}<CodeBlock title={made.file ?? 'MCP settings'} code={made.snippet} /><div className="address"><code>{made.key}</code><CopyButton text={made.key} label="Copy key" variant="gray" /></div></div>}</Modal>
    <ConfirmDialog open={!!gone} tone="danger" title={`Remove ${gone?.name}?`} description="Its key stops working at once." confirmLabel="Remove" onCancel={() => setGone(null)} onConfirm={() => del(`agent/${gone.id}`).then((r) => { setGone(null); r.note ? oops(new Error(r.note)) : ok('Removed'); reload(); }, oops)} />
  </>);
}

// ---------- activity ----------
export function Activity() {
  const [f, setF] = useState('all');
  const [more, setMore] = useState<any[]>([]);
  const [end, setEnd] = useState(false); // the oldest call is on the page
  const [open, setOpen] = useState<any>(null);
  const [clear, setClear] = useState(false);
  const { data, reload } = useData<any[]>(`activity?limit=100${f === 'failed' ? '&failed=1' : ''}`, 3000);
  const rows = data && [...data, ...more.filter((m) => m.id < (data.at(-1)?.id ?? 0))];
  return (<>
    <Head title="Activity" text="Every call your agents made through the gateway. It stays on this machine."><SegmentedControl label="Filter" value={f} onChange={(x) => { setF(x); setMore([]); setEnd(false); }} options={[{ value: 'all', label: 'All' }, { value: 'failed', label: 'Failed' }]} />{!!rows?.length && <Button variant="gray" onClick={() => setClear(true)}>Clear</Button>}</Head>
    {!rows ? <Wait /> : <Card>{rows.length ? <><Calls rows={rows} onOpen={setOpen} />{rows.length >= 100 && !end && <div className="row center pad"><Button variant="gray" onClick={() => api<any[]>('GET', `activity?limit=100&before=${rows.at(-1).id}${f === 'failed' ? '&failed=1' : ''}`).then((n) => { setMore([...rows, ...n]); setEnd(n.length < 100); }, oops)}>Show older</Button></div>}</> : <EmptyState icon="chart" title={f === 'failed' ? 'No failed calls' : 'No calls yet'} description="Connect an agent and ask it to use one of your tools." />}</Card>}
    <Modal open={!!open} size="lg" onClose={() => setOpen(null)} title={open?.tool} description={open && `${open.conn} · ${open.agent} · ${new Date(open.ts).toLocaleString()}`}>{open && <div className="stack"><CodeBlock title="Input" code={open.detail.input || '{}'} /><CodeBlock title="Answer" code={open.detail.output || ''} /></div>}</Modal>
    <ConfirmDialog open={clear} tone="danger" title="Clear all activity?" description="This cannot be undone." confirmLabel="Clear" onCancel={() => setClear(false)} onConfirm={() => del('activity').then(() => { setClear(false); setMore([]); setEnd(false); reload(); }, oops)} />
  </>);
}

// ---------- settings ----------
const Row = ({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) => <div className="setting"><span><b>{title}</b>{text && <span className="muted">{text}</span>}</span>{children}</div>;
export function Settings({ onLook, state }: { onLook: () => void; state: State }) {
  const { data: s, reload } = useData<any>('settings');
  const [ask, setAsk] = useState<any>(null);
  const [recovery, setRecovery] = useState('');
  const [name, setName] = useState<string | null>(null);
  const logo = useRef<HTMLInputElement>(null), file = useRef<HTMLInputElement>(null);
  const [accent, setAccent] = useState<string | null>(null);
  const put = (b: any) => patch('settings', b).then(() => { reload(); onLook(); }, oops);
  useEffect(() => { if (accent === null) return; const t = setTimeout(() => put({ accent }), 350); return () => clearTimeout(t); }, [accent]);
  if (!s) return <Wait />;
  const pick = (f?: File) => { if (!f) return; const r = new FileReader(); r.onload = () => put({ logo: r.result }); r.readAsDataURL(f); };
  const backup = async (v: any) => { const b = await post('backup', { password: v.password, passphrase: v.next }); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(b)], { type: 'application/json' })); a.download = `fruit-gateway-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); ok('Backup saved', 'Keep its passphrase. The file cannot be opened without it.'); };
  const asks: Record<string, any> = {
    password: { title: 'Change password', text: 'Other browsers are signed out.', next: 'New password', strong: true, go: (v: any) => post('password', v).then(() => ok('Password changed')) },
    recovery: { title: 'New recovery code', text: 'The old code stops working.', go: async (v: any) => setRecovery((await post('recovery', v)).recovery) },
    auto: { title: s.autoUnlock ? 'Ask for the password again' : 'Unlock automatically', text: s.autoUnlock ? 'The gateway stays locked after a restart until you enter your password.' : `A key is stored in your ${s.keychain}. Anyone who can use your computer account can then start your MCPs without your password.`, go: (v: any) => post('autounlock', { ...v, on: !s.autoUnlock }).then(reload) },
    backup: { title: 'Save a backup', text: 'One encrypted file with your connections, logins, profiles and agents.', next: 'Passphrase for the file', strong: true, go: backup },
    restore: { title: 'Restore a backup', text: 'This replaces the connections, profiles, agents and look you have now.', next: 'Passphrase of the file', danger: true, go: async (v: any) => { await post('restore', { password: v.password, passphrase: v.next, file: ask.file }); ok('Backup restored'); reload(); onLook(); } },
    app: { title: 'Add an OAuth app', text: <>For providers that do not register apps by themselves. In the provider’s settings, use this return address: <code>{s.redirect}</code></>, app: true, go: (v: any) => post('apps', { label: v.label, clientId: v.clientId, clientSecret: v.clientSecret }).then(reload) },
    email: { title: 'Change email', email: true, go: (v: any) => post('email', v).then(reload) },
  };
  return (<>
    <Head title="Settings" />
    <Card title="Look">
      <Row title="Name"><form className="row tight" onSubmit={(e) => { e.preventDefault(); put({ name }).then(() => setName(null)); }}><TextField size="sm" aria-label="Name" maxLength={40} value={name ?? s.name} onChange={(e: any) => setName(e.target.value)} />{name !== null && name !== s.name && <Button size="sm" type="submit" disabled={!name.trim()}>Save</Button>}</form></Row>
      <Row title="Logo" text="PNG, JPG, WebP or SVG under 300 KB"><span className="row tight"><Mark size={36} src={s.logo} /><Button size="sm" variant="gray" onClick={() => logo.current?.click()}>Choose</Button>{s.logo && <Button size="sm" variant="plain" onClick={() => put({ logo: '' })}>Reset</Button>}<input ref={logo} hidden type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} /></span></Row>
      <Row title="Accent colour"><span className="row tight"><ColorPicker aria-label="Accent colour" value={(accent ?? s.accent) || '#0A66FF'} onChange={setAccent} />{(accent ?? s.accent) && <Button size="sm" variant="plain" onClick={() => setAccent('')}>Reset</Button>}</span></Row>
      <Row title="Theme"><SegmentedControl label="Theme" value={s.theme} onChange={(theme) => put({ theme })} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></Row>
      <Row title="Spacing"><SegmentedControl label="Spacing" value={s.density} onChange={(density) => put({ density })} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /></Row>
    </Card>
    <Card title="Account and security">
      <Row title="Email" text={s.email}><Button size="sm" variant="gray" onClick={() => setAsk({ k: 'email' })}>Change</Button></Row>
      <Row title="Password" text="Unlocks the gateway and encrypts your logins"><Button size="sm" variant="gray" onClick={() => setAsk({ k: 'password' })}>Change</Button></Row>
      <Row title="Recovery code" text="Sets a new password if you forget yours"><Button size="sm" variant="gray" onClick={() => setAsk({ k: 'recovery' })}>New code</Button></Row>
      {s.keychain && <Row title="Unlock automatically on this computer" text={s.autoUnlock ? `On. The key is in your ${s.keychain}.` : 'Off. You enter your password after each restart.'}><Switch label="Unlock automatically" checked={s.autoUnlock} onChange={() => setAsk({ k: 'auto' })} /></Row>}
      {!state.local && <Row title="Unlock with a server secret" text="Set FRUIT_GATEWAY_UNLOCK_KEY on the server"><Badge tone={s.serverUnlock ? 'success' : 'neutral'} dot>{s.serverUnlock ? 'On' : 'Off'}</Badge></Row>}
      <Row title="Hold changed tools" text="Hide new tools and changed descriptions from agents until you accept them"><Switch label="Hold changed tools" checked={s.holdChanged} onChange={(holdChanged) => put({ holdChanged })} /></Row>
      <Row title="Lock now" text="Stops every MCP until you enter your password"><Button size="sm" variant="gray" icon="lock" onClick={() => post('lock').then(() => window.dispatchEvent(new Event('fg-session')), oops)}>Lock</Button></Row>
    </Card>
    <Card title="Activity log">
      <Row title="Save inputs and answers" text="Off by default. When on, they are stored encrypted."><Switch label="Save inputs and answers" checked={s.logDetails} onChange={(logDetails) => put({ logDetails })} /></Row>
      <Row title="Keep activity for"><Select size="sm" aria-label="Keep activity for" value={String(s.keepDays)} onChange={(d) => put({ keepDays: Number(d) })} options={['7', '30', '90', '365'].map((d) => ({ value: d, label: `${d} days` }))} /></Row>
    </Card>
    <Card title="OAuth apps" subtitle="Only needed for providers that do not register apps by themselves. Every account of that provider can share one." actions={<Button size="sm" variant="gray" icon="plus" onClick={() => setAsk({ k: 'app' })}>Add</Button>}>{s.apps.length ? s.apps.map((a: any) => <Row key={a.id} title={a.label} text={a.clientId}><Button size="sm" variant="gray" onClick={() => del(`apps/${encodeURIComponent(a.id)}`).then(reload, oops)}>Remove</Button></Row>) : <p className="muted">None yet. Most providers do not need one.</p>}</Card>
    <Card title="Backup" subtitle={`Data folder: ${s.folder}`}><div className="row"><Button variant="gray" icon="download" onClick={() => setAsk({ k: 'backup' })}>Save a backup</Button><Button variant="gray" icon="upload" onClick={() => file.current?.click()}>Restore a backup</Button><input ref={file} hidden type="file" accept="application/json,.json" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { setAsk({ k: 'restore', file: JSON.parse(await f.text()) }); } catch { oops(new Error('That file is not a Fruit Gateway backup')); } }} /></div></Card>
    {ask && <Ask key={ask.k} {...asks[ask.k]} onClose={() => setAsk(null)} />}
    <Modal open={!!recovery} dismissible={false} title="Your new recovery code">{recovery && <div className="stack"><Recovery code={recovery} onDone={() => setRecovery('')} /></div>}</Modal>
  </>);
}
function Ask({ title, text, next, strong, danger, app, email, go: send, onClose }: any) {
  const [v, set] = useState<any>({ password: '', next: '', label: '', clientId: '', clientSecret: '', email: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const on = (k: string) => ({ value: v[k], onChange: (e: any) => set({ ...v, [k]: e.target.value }) });
  const submit = async () => { setBusy(true); setError(''); try { await send(v); onClose(); } catch (e) { setError((e as Error).message); setBusy(false); } };
  return <Modal open onClose={onClose} title={title} description={text} footer={<><Button variant="gray" onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'filled'} loading={busy} onClick={() => form.current?.requestSubmit()}>{app ? 'Add' : 'Continue'}</Button></>}>
    <form ref={form} className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {app ? <><TextField label="Name" required placeholder="GitHub app" {...on('label')} /><TextField label="Client ID" required autoComplete="off" {...on('clientId')} /><PasswordField label="Client secret" autoComplete="off" hint="Leave empty if the provider gave you none" {...on('clientSecret')} /></> : <>
        {email && <TextField label="New email" type="email" required {...on('email')} />}
        <PasswordField label="Your password" required autoComplete="current-password" {...on('password')} />
        {next && <PasswordField label={next} required autoComplete="new-password" hint={strong ? 'At least 10 characters' : undefined} {...on('next')} />}</>}
      {error && <Callout tone="danger">{error}</Callout>}<button type="submit" hidden />
    </form></Modal>;
}
