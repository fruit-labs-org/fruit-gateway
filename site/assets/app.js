// Fruit Gateway site: theme, copy buttons and mobile menu. No dependencies.
const $ = (s, el = document) => el.querySelector(s);

/* Theme */
const themeBtn = $('#theme');
const currentTheme = () => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const paintTheme = () => { if (themeBtn) { const d = currentTheme() === 'dark'; themeBtn.setAttribute('aria-label', d ? 'Switch to light mode' : 'Switch to dark mode'); } };
themeBtn?.addEventListener('click', () => { const n = currentTheme() === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; try { localStorage.setItem('theme', n); } catch {} paintTheme(); });
paintTheme();

/* Copy */
const live = $('#live');
const announce = (m) => { if (live) { live.textContent = ''; setTimeout(() => (live.textContent = m), 30); } };
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {} ta.remove(); return ok;
  }
}
const timers = new Map();
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy]'); if (!btn) return;
  const ok = await copyText($(btn.dataset.copy)?.textContent ?? '');
  const label = btn.dataset.label || btn.textContent; btn.dataset.label = label;
  btn.style.minWidth = `${btn.offsetWidth}px`; // the row must not jump when the word changes
  btn.textContent = ok ? 'Copied' : 'Copy failed'; btn.classList.toggle('copied', ok);
  announce(ok ? 'Copied to clipboard' : 'Copy failed. Select the text and copy it by hand.');
  clearTimeout(timers.get(btn));
  timers.set(btn, setTimeout(() => { btn.textContent = label; btn.classList.remove('copied'); btn.style.minWidth = ''; }, 1600));
});

/* Mobile menu */
const menuBtn = $('#menu'), side = $('#side');
if (menuBtn && side) {
  const set = (o) => { document.body.classList.toggle('menu-open', o); menuBtn.setAttribute('aria-expanded', String(o)); menuBtn.setAttribute('aria-label', o ? 'Close menu' : 'Open menu'); };
  menuBtn.addEventListener('click', () => set(!document.body.classList.contains('menu-open')));
  side.addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('menu-open')) { set(false); menuBtn.focus(); } });
}
