import { Banner, Button, IconButton, Sidebar, Spinner, ThemeProvider, Toaster } from '@fruit-labs/design';
import '@fruit-labs/design/tokens.css';
import '@fruit-labs/design/styles.css';
import './style.css';
import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Authorize, Login, SaveCode, Setup, type NewCode } from './auth';
import { Add, Connection, Connections, Tools } from './connections';
import { get, go, Mark, oops, paint, post, useRoute, type State } from './lib';
import { Activity, Agents, Home, Profiles, Settings } from './screens';

const NAV = [['', 'Home', 'home'], ['connections', 'Connections', 'link'], ['tools', 'Tools', 'grid'], ['profiles', 'Profiles', 'person'], ['agents', 'Agents', 'compass'], ['activity', 'Activity', 'chart'], ['settings', 'Settings', 'settings']] as const;

function App() {
  const [s, set] = useState<State>();
  const [down, setDown] = useState(false);
  const [menu, setMenu] = useState(false);
  // Kept here, not in the forms: the regular state check replaces those as soon as the gateway is open.
  const [code, setCode] = useState<NewCode>();
  const r = useRoute();
  const load = useCallback(() => get<State>('state').then((x) => { set(x); setDown(false); }, () => setDown(true)), []);
  useEffect(() => { load(); addEventListener('fg-session', load); const t = setInterval(() => { if (!document.hidden) load(); }, 10000); return () => { removeEventListener('fg-session', load); clearInterval(t); }; }, [load]);
  useEffect(() => { if (!s) return; paint(s.look.accent); document.title = s.look.name; document.documentElement.dataset.density = s.look.density; }, [s?.look.accent, s?.look.name, s?.look.density]);
  useEffect(() => setMenu(false), [r.join('/')]);
  useEffect(() => { if (!menu) return; const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); document.querySelector<HTMLElement>('.topbar button')?.focus(); } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, [menu]);
  const body = () => {
    if (!s) return down ? <main className="gate"><div className="gate-card"><Mark size={60} /><h1>Not running</h1><p className="muted">Start Fruit Gateway in a terminal with <code>npx fruit-gateway</code>.</p><Button block onClick={load}>Try again</Button></div></main> : <div className="wait full"><Spinner /></div>;
    if (code) return <SaveCode state={s} code={code} onDone={() => { if (r[0] === 'setup') go(''); load().then(() => setCode(undefined)); }} />;
    if (!s.ready) return <Setup state={s} code={r[0] === 'setup' ? r[1] : undefined} onCode={setCode} />;
    if (!s.signedIn || !s.unlocked) return <Login state={s} onDone={load} onCode={setCode} />;
    if (r[0] === 'authorize' && r[1]) return <Authorize state={s} id={r[1]} />;
    const at = r[0] === 'add' ? 'connections' : (r[0] ?? '');
    return (
      <div className="app">
        <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
        <header className="topbar"><IconButton icon={menu ? 'xmark' : 'menu'} variant="plain" label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} onClick={() => setMenu(!menu)} /><Mark size={26} src={s.look.logo} /><b className="clip">{s.look.name}</b></header>
        <aside className={menu ? 'open' : ''} onClick={(e) => { if ((e.target as Element).closest('a')) setMenu(false); }}><Sidebar label="Main" header={<span className="brand"><Mark size={30} src={s.look.logo} /><span className="clip">{s.look.name}</span></span>} items={NAV.map(([p, label, icon]) => ({ label, icon, href: `#/${p}`, active: at === p }))}>
          <span className="grow" /><Button variant="plain" size="sm" icon="logout" onClick={() => post('logout').then(() => { go(''); load(); }, oops)}>Sign out</Button><span className="muted version">Version {s.version}</span></Sidebar></aside>
        <main id="main" tabIndex={-1}>{down && <Banner tone="danger">Fruit Gateway has stopped. Start it again with npx fruit-gateway.</Banner>}
          {r[0] === undefined || r[0] === 'setup' ? <Home state={s} /> : r[0] === 'connections' ? (r[1] ? <Connection key={r[1]} id={r[1]} /> : <Connections />) : r[0] === 'add' ? <Add route={r[1]} /> : r[0] === 'tools' ? <Tools /> : r[0] === 'profiles' ? <Profiles id={r[1]} /> : r[0] === 'agents' ? <Agents state={s} /> : r[0] === 'activity' ? <Activity /> : r[0] === 'settings' ? <Settings state={s} onLook={load} /> : <Home state={s} />}
        </main>
      </div>);
  };
  return <ThemeProvider theme={s?.look.theme ?? 'system'}>{body()}<Toaster /></ThemeProvider>;
}
createRoot(document.getElementById('root')!).render(<App />);
