import { Button, Callout, CopyButton, PasswordField, Select, TextField } from '@fruit-labs/design';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, get, go, Mark, post, useBusy, useData, type State } from './lib';

function Gate({ state, title, text, children }: { state: State; title: string; text?: ReactNode; children: ReactNode }) {
  return (
    <main className="gate"><div className="gate-card"><Mark size={60} src={state.look.logo} /><h1>{title}</h1>{text && <p className="muted">{text}</p>}{children}</div>
      <p className="gate-foot">{state.look.name !== 'Fruit Gateway' && 'Fruit Gateway · '}{state.local ? 'Runs on this computer' : location.host} · v{state.version}</p></main>
  );
}
function useForm(send: () => Promise<void>) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return { error, busy, submit: async (e: FormEvent) => { e.preventDefault(); setBusy(true); setError(''); try { await send(); } catch (x) { setError((x as ApiError).message); } setBusy(false); } };
}
export function Recovery({ code, onDone }: { code: string; onDone: () => void }) {
  const save = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`Fruit Gateway recovery code\n\n${code}\n\nIt sets a new password if you forget yours. Keep it somewhere safe.\n`], { type: 'text/plain' }));
    a.download = 'fruit-gateway-recovery-code.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (<>
    <code className="recovery">{code}</code>
    <div className="row center"><CopyButton text={code} variant="gray" label="Copy" /><Button variant="gray" icon="download" onClick={save}>Save as file</Button></div>
    <Callout tone="warning" title="Shown only once">Without your password or this code, nobody can open your logins again, including us.</Callout>
    <Button size="lg" block onClick={onDone}>I have saved it</Button>
  </>);
}

export function Setup({ state, code: given, onDone }: { state: State; code?: string; onDone: () => void }) {
  const [v, set] = useState({ email: '', password: '', again: '', code: given ?? '' });
  const [recovery, setRecovery] = useState('');
  const f = useForm(async () => {
    if (v.password.length < 10) throw new Error('Use at least 10 characters for the password.');
    if (v.password !== v.again) throw new Error('The two passwords are different.');
    setRecovery((await post('setup', v)).recovery);
  });
  if (recovery) return <Gate state={state} title="Save your recovery code" text="Forgot your password one day? This code sets a new one."><div className="stack"><Recovery code={recovery} onDone={() => { go(''); onDone(); }} /></div></Gate>;
  const on = (k: keyof typeof v) => ({ value: v[k], onChange: (e: any) => set({ ...v, [k]: e.target.value }) });
  return (
    <Gate state={state} title="Set up your gateway" text="Your email is only a login name. Nothing is sent anywhere.">
      <form className="stack" onSubmit={f.submit}>
        {!given && <TextField label="Setup code" hint="Shown in the terminal where you started Fruit Gateway" required autoComplete="off" {...on('code')} />}
        <TextField label="Admin email" type="email" icon="mail" required autoFocus autoComplete="username" {...on('email')} />
        <PasswordField label="Password" hint="At least 10 characters. It also encrypts your logins." required autoComplete="new-password" {...on('password')} />
        <PasswordField label="Password again" required autoComplete="new-password" {...on('again')} />
        {f.error && <Callout tone="danger">{f.error}</Callout>}
        <Button type="submit" size="lg" block loading={f.busy}>Create gateway</Button>
      </form>
    </Gate>
  );
}

export function Login({ state, onDone }: { state: State; onDone: () => void }) {
  const [mode, setMode] = useState<'in' | 'forgot'>('in');
  const [v, set] = useState({ email: '', password: '', code: '' });
  const [recovery, setRecovery] = useState('');
  const f = useForm(async () => {
    if (mode === 'in') { await post('login', v); onDone(); }
    else setRecovery((await post('recover', v)).recovery);
  });
  const on = (k: keyof typeof v) => ({ value: v[k], onChange: (e: any) => set({ ...v, [k]: e.target.value }) });
  if (recovery) return <Gate state={state} title="Save your new recovery code" text="Your password is changed. The old code no longer works."><div className="stack"><Recovery code={recovery} onDone={onDone} /></div></Gate>;
  if (mode === 'forgot') return (
    <Gate state={state} title="Set a new password" text="Use the recovery code you saved during setup.">
      <form className="stack" onSubmit={f.submit}>
        <TextField label="Recovery code" required autoFocus autoComplete="off" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" {...on('code')} />
        <PasswordField label="New password" hint="At least 10 characters" required autoComplete="new-password" {...on('password')} />
        {f.error && <Callout tone="danger">{f.error}</Callout>}
        <Button type="submit" size="lg" block loading={f.busy}>Set password</Button>
        <Button variant="plain" block onClick={() => setMode('in')}>Back to sign in</Button>
      </form>
    </Gate>
  );
  return (
    <Gate state={state} title={state.unlocked ? `Sign in to ${state.look.name}` : `${state.look.name} is locked`} text={state.unlocked ? undefined : 'Your password unlocks your logins and starts your MCPs.'}>
      <form className="stack" onSubmit={f.submit}>
        <TextField label="Email" type="email" icon="mail" required autoFocus autoComplete="username" {...on('email')} />
        <PasswordField label="Password" required autoComplete="current-password" {...on('password')} />
        {f.error && <Callout tone="danger">{f.error}</Callout>}
        <Button type="submit" size="lg" block loading={f.busy}>{state.unlocked ? 'Sign in' : 'Unlock'}</Button>
        <Button variant="plain" block onClick={() => setMode('forgot')}>Forgot password?</Button>
      </form>
    </Gate>
  );
}

export function Authorize({ state, id }: { state: State; id: string }) {
  const { data, error } = useData<{ name: string; returnsTo: string }>(`authorize/${id}`);
  const profiles = useData<any[]>('profiles').data;
  const [profile, setProfile] = useState('default');
  const [busy, run] = useBusy();
  const answer = (allow: boolean) => run(async () => { location.href = (await post(`authorize/${id}`, { allow, profile })).url; });
  if (error) return <Gate state={state} title="This request has expired" text={error.message}><Button block onClick={() => go('')}>Open the gateway</Button></Gate>;
  if (!data) return null;
  return (
    <Gate state={state} title={`Let “${data.name}” use your tools?`} text={<>It will return to <b>{data.returnsTo}</b>. Only allow this if you just started it yourself.</>}>
      <div className="stack">
        <Select label="What it can use" value={profile} onChange={setProfile} options={(profiles ?? []).map((p) => ({ value: p.id, label: p.name, description: `${p.tools} tools` }))} />
        <Button size="lg" block loading={busy} onClick={() => answer(true)}>Allow</Button>
        <Button size="lg" variant="gray" block onClick={() => answer(false)}>Do not allow</Button>
      </div>
    </Gate>
  );
}
