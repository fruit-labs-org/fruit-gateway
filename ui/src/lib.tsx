import { toast } from '@fruit-labs/design';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export class ApiError extends Error { constructor(readonly status: number, msg: string) { super(msg); } }
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method, headers: { 'X-Fruit-Gateway': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, 'Fruit Gateway is not running. Start it again with npx fruit-gateway.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 423 || (r.status === 401 && !['login', 'recover', 'setup', 'password', 'email', 'recovery', 'backup', 'restore', 'autounlock'].includes(path))) window.dispatchEvent(new Event('fg-session'));
    throw new ApiError(r.status, j.error ?? 'Something went wrong');
  }
  return j;
}
export const get = <T = any,>(p: string) => api<T>('GET', p);
export const post = <T = any,>(p: string, b: unknown = {}) => api<T>('POST', p, b);
export const patch = <T = any,>(p: string, b: unknown) => api<T>('PATCH', p, b);
export const del = <T = any,>(p: string) => api<T>('DELETE', p, {});
export const ok = (title: string, description?: string) => toast({ title, description, tone: 'success' } as any);
export const oops = (e: unknown) => toast({ title: 'That did not work', description: (e as Error).message, tone: 'danger' } as any);

/** Loads data, and keeps it fresh while the page is visible. */
export function useData<T = any>(path: string | null, every = 0): { data?: T; error?: ApiError; reload: () => Promise<void> } {
  const [s, set] = useState<{ path?: string | null; data?: T; error?: ApiError }>({});
  const now = useRef(path);
  now.current = path;
  const reload = useCallback(async () => {
    if (!path) return;
    try { const data = await get<T>(path); if (now.current === path) set({ path, data }); }
    catch (e) { if (now.current === path) set((o) => ({ path, data: o.path === path ? o.data : undefined, error: e as ApiError })); }
  }, [path]);
  useEffect(() => {
    reload();
    if (!every) return;
    const t = setInterval(() => { if (!document.hidden) reload(); }, every);
    return () => clearInterval(t);
  }, [reload, every]);
  return s.path === path ? { data: s.data, error: s.error, reload } : { reload };
}
export function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const [r, set] = useState(read);
  useEffect(() => { const f = () => { set(read()); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}
export const go = (p: string) => { location.hash = `/${p}`; };
export function useBusy(): [boolean, (f: () => Promise<unknown>) => Promise<void>] {
  const [b, set] = useState(false);
  return [b, async (f) => { set(true); try { await f(); } catch (e) { oops(e); } finally { set(false); } }];
}
export const ago = (t: number | null): string => {
  if (!t) return 'Never';
  const s = (Date.now() - t) / 1000;
  return s < 45 ? 'Just now' : s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const TINTS = ['blueberry', 'plum', 'kiwi', 'tangerine', 'grape', 'lime', 'cherry'];
export function Tile({ name, color, size = 40 }: { name: string; color?: string; size?: number }) {
  const c = color ?? TINTS[[...name].reduce((n, x) => n + x.charCodeAt(0), 0) % TINTS.length];
  return <span className="tile" aria-hidden="true" style={{ width: size, height: size, borderRadius: size * 0.3, fontSize: size * 0.42, background: `var(--fd-tile-${c})` }}>{name.trim()[0]?.toUpperCase() ?? '?'}</span>;
}
export const Mark = ({ size = 32, src }: { size?: number; src?: string }) => <img src={src || '/favicon.svg'} width={size} height={size} alt="" className="mark" />;
export const Head = ({ title, text, children }: { title: ReactNode; text?: ReactNode; children?: ReactNode }) => (
  <header className="head"><div><h1>{title}</h1>{text && <p>{text}</p>}</div>{children && <div className="head-actions">{children}</div>}</header>
);
/** Accent colour chosen by the user, with readable text on top of it. */
export function paint(hex: string) {
  const r = document.documentElement.style;
  for (const k of ['--fd-accent', '--fd-on-accent', '--fd-accent-tint', '--fd-accent-ink']) r.removeProperty(k);
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
  const [R, G, B] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  r.setProperty('--fd-accent', hex);
  r.setProperty('--fd-on-accent', 1.05 / (l + 0.05) >= (l + 0.05) / 0.06 ? '#FFFFFF' : '#1C1C1F');
  r.setProperty('--fd-accent-tint', `color-mix(in srgb, ${hex} 16%, transparent)`);
  r.setProperty('--fd-accent-ink', `color-mix(in srgb, ${hex} 55%, var(--fd-label))`);
}
export interface Conn { color?: string; id: string; slug: string; label: string; provider: string; transport: string; enabled: boolean; status: string; error: string; tools: number; resources: number; prompts: number; changed: number; where: string; auth: string; signedIn: boolean }
export interface Look { name: string; logo: string; accent: string; theme: 'system' | 'light' | 'dark'; density: string }
export interface State { ready: boolean; unlocked: boolean; signedIn: boolean; version: string; local: boolean; look: Look }

/** Opens the provider's page in a new tab. The tab opens first, so pop-up blockers allow it. */
export async function signIn(id: string) {
  const tab = window.open('about:blank', '_blank');
  try {
    const { url } = await post<{ url: string }>(`connection/${id}/signin`);
    if (tab) { tab.opener = null; tab.location.href = url; } else location.href = url;
  } catch (e) { tab?.close(); throw e; }
}
