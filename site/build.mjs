#!/usr/bin/env node
// Fruit Gateway website: the home page, the changelog (from CHANGELOG.md) and llms.txt. The gateway itself never runs here.
//   node site/build.mjs     writes site/dist      node site/serve.mjs     previews it
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '..'), OUT = path.join(HERE, 'dist');
const SITE = 'https://gateway.fruitlabs.online', GH = 'https://github.com/fruit-labs-org/fruit-gateway';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const e = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);
const write = (rel, data) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); };
fs.rmSync(OUT, { recursive: true, force: true });

const css = ['tokens.css', 'style.css', 'gateway.css'].map((f) => fs.readFileSync(path.join(HERE, 'assets', f), 'utf8')).join('\n');
const js = fs.readFileSync(path.join(HERE, 'assets/app.js'), 'utf8');
write('assets/site.css', css);
write('assets/app.js', js);
const ver = {};
for (const f of fs.readdirSync(path.join(HERE, 'assets'))) if (/\.(woff2|webp|png)$/.test(f)) { const b = fs.readFileSync(path.join(HERE, 'assets', f)); ver[f] = sha(b); write(`assets/${f}`, b); }
const icon = fs.readFileSync(path.join(ROOT, 'ui/public/favicon.svg'), 'utf8');
write('favicon.svg', icon);
const MARK = icon.replace(' xmlns="http://www.w3.org/2000/svg"', ' aria-hidden="true" focusable="false"').trim();

const shot = (n, alt) => `<figure class="shot"><img class="l" src="/assets/${n}-light.webp?v=${ver[`${n}-light.webp`]}" alt="${e(alt)}" width="1280" height="800" loading="lazy"><img class="d" src="/assets/${n}-dark.webp?v=${ver[`${n}-dark.webp`]}" alt="${e(alt)}" width="1280" height="800" loading="lazy"></figure>`;
const codebox = (id, label, text, hint = '') => `<div class="codebox"><div class="codebox-head"><h3 id="${id}-h">${label}</h3><button class="btn btn-sm btn-gray" type="button" data-copy="#${id}">Copy</button></div><pre id="${id}" tabindex="0" aria-labelledby="${id}-h">${e(text)}</pre>${hint ? `<p class="hint">${hint}</p>` : ''}</div>`;
const NAV = [['Start', '#start'], ['Accounts', '#accounts'], ['Features', '#features'], ['Security', '#security'], ['Server', '#server'], ['FAQ', '#faq']];
// Counted from the source, so the page can never disagree with the app.
const READY = (fs.readFileSync(path.join(ROOT, 'src/core/providers.ts'), 'utf8').match(/^  \{ id: '/gm) ?? []).length;
const THEME_JS = "try{var t=localStorage.getItem('theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}";

/* ---------- hero drawing ---------- */
const LEFT = [['G', 'GitHub work', 'grape'], ['G', 'GitHub home', 'grape'], ['N', 'Notion', 'plum'], ['F', 'Files', 'tangerine']];
const RIGHT = [['C', 'Claude', 'tangerine'], ['C', 'Codex', 'kiwi'], ['C', 'Cursor', 'blueberry'], ['+', 'Any agent', 'cherry']];
const chip = (x, y, [l, n, c], w) => `<rect class="chip" x="${x}" y="${y}" width="${w}" height="56" rx="18"/><rect x="${x + 10}" y="${y + 10}" width="36" height="36" rx="11" fill="var(--fd-tile-${c})"/><text class="letter" x="${x + 28}" y="${y + 34}" text-anchor="middle">${l}</text><text x="${x + 58}" y="${y + 34}">${n}</text>`;
const ly = (i) => 20 + i * 92, ry = (i) => 20 + i * 92;
const stems = [...LEFT.map((_, i) => `M190 ${ly(i) + 28}C244 ${ly(i) + 28} 244 186 292 186`), ...RIGHT.map((_, i) => `M372 186C420 186 420 ${ry(i) + 28} 472 ${ry(i) + 28}`)];
const FLOW = `<div class="flow"><svg viewBox="0 0 640 372" role="img" aria-label="Four accounts, two of them GitHub, flow into Fruit Gateway, which serves Claude, Codex, Cursor and any other agent">
${stems.map((d) => `<path class="stem" d="${d}"/>`).join('')}${stems.map((d) => `<path class="sap" pathLength="100" d="${d}"/>`).join('')}
<circle class="berry" cx="332" cy="190" r="62"/><path d="M332 130C340 96 374 88 390 98C380 126 357 138 332 130Z" fill="var(--fd-fruit-lime)"/>
<text x="332" y="187" text-anchor="middle" style="fill:#fff">Fruit</text><text x="332" y="208" text-anchor="middle" style="fill:#fff">Gateway</text>
${LEFT.map((c, i) => chip(0, ly(i), c, 190)).join('')}${RIGHT.map((c, i) => chip(472, ry(i), c, 168)).join('')}</svg></div>`;

const FEATURES = [
  ['Every kind of MCP', 'Local programs, Streamable HTTP and older SSE servers. Old and new versions of the protocol, side by side.'],
  ['Sign in once', 'Browser sign-in (OAuth), access tokens or custom headers. Every agent reuses the login, and it renews itself.'],
  ['Profiles', 'Give one agent everything and another only two read-only tools. Change it any time, without touching the agent.'],
  ['Search mode', 'Hundreds of tools fill up an agent’s context. In search mode it sees two: find a tool, and call it.'],
  ['One-click connect', 'Finds Claude Code, Codex, Cursor and nine more on your computer, and adds itself. A backup is saved first.'],
  ['Import', 'Already have MCPs set up? Bring them in from your agents’ settings, or paste a settings block.'],
  ['Activity', 'See every call: which agent, which account, how long it took, and whether it worked.'],
  ['Change alerts', 'If an MCP quietly rewrites what a tool says it does, you are told. You can hold it back until you have read it.'],
  ['Make it yours', 'Your own name, logo, colour and spacing. Light and dark.'],
];
const PROMPT = `Set up Fruit Gateway on this computer.\nRead ${SITE}/install.md and follow it exactly.\nShow me the plan and wait for my OK. I will type passwords myself.`;
const DOCKER = `git clone ${GH}\ncd fruit-gateway\ndocker build -t fruit-gateway .\ndocker run -d --name fruit-gateway --restart unless-stopped \\\n  -p 127.0.0.1:4747:4747 -v fruit-gateway:/data \\\n  -e FRUIT_GATEWAY_PUBLIC_URL=https://mcp.example.com \\\n  -e FRUIT_GATEWAY_TRUST_PROXY=1 \\\n  -e FRUIT_GATEWAY_UNLOCK_KEY="$(openssl rand -hex 32)" \\\n  fruit-gateway\ndocker logs fruit-gateway   # shows the setup code`;
const DESC = 'Fruit Gateway is one local home for all your MCP servers. Connect every account once, choose what each AI agent can use, and keep the logins encrypted on your own computer. Free and open source.';

const body = `
<section class="hero">
<div class="hero-copy">
<p class="eyebrow">Fruit Gateway · free and open source</p>
<h1>One home for all your MCPs. <span>On your computer.</span></h1>
<p class="lead">Connect GitHub, Notion, your files and every other MCP once. Even two accounts of the same one. All your AI agents reach them through a single address, and your logins stay encrypted on your own machine.</p>
<div class="actions"><button class="btn btn-filled btn-lg" type="button" data-copy="#prompt">Copy the setup prompt</button><button class="btn btn-gray btn-lg" type="button" data-copy="#run">Copy the command</button></div>
<p class="small muted hero-note">Works with any agent that speaks MCP · No account · macOS, Windows, Linux</p>
</div>
${FLOW}
</section>

<section class="block" id="start" aria-labelledby="start-h"><h2 id="start-h">Running in a minute</h2>
<div class="start">
<div>${codebox('prompt', 'Let your agent set it up', PROMPT, 'Paste it into Claude Code, Codex, Cursor or any agent on your computer. It follows <a href="/install.md">install.md</a>.')}${codebox('run', 'Or run it yourself in a terminal', 'npx fruit-gateway', 'Needs <a href="https://nodejs.org">Node.js</a> 22.13 or newer. On Windows PowerShell, type <code>npx.cmd fruit-gateway</code>.')}</div>
<div class="card"><ol><li><strong>Set your password.</strong> The page opens by itself. Choose an email and a password. Both stay on your computer.</li><li><strong>Add your MCPs.</strong> Pick from ${READY} ready ones, paste any address, or import what you already use.</li><li><strong>Connect your agents.</strong> One click for each. Restart the agent and your tools are there.</li></ol></div>
</div>
<p class="small muted" style="margin-top:16px">Done for today? Press Ctrl+C in the terminal. The gateway and every MCP it started stop. Your settings are there next time.</p>
</section>

<section class="block" aria-label="The page you get">${shot('home', 'The Fruit Gateway home page with four connected MCPs, the agent address and the latest calls')}</section>

<section class="block" id="accounts" aria-labelledby="accounts-h"><div class="split">
<div><h2 id="accounts-h">Two GitHubs? Five Notions? Fine.</h2>
<p class="lead">Add the same provider as often as you like. Each account has its own login and its own name, and the name is part of every tool. So your agent always knows which one it is using, and so do you.</p>
<ul class="names">
<li><span class="tile t-grape" aria-hidden="true">G</span><strong>GitHub work</strong><code>github_work__<wbr>create_issue</code></li>
<li><span class="tile t-grape" aria-hidden="true">G</span><strong>GitHub home</strong><code>github_home__<wbr>create_issue</code></li>
</ul></div>
${shot('connections', 'The Connections page: two Notion accounts waiting for sign-in next to connected MCPs')}
</div></section>

<section class="block" id="features" aria-labelledby="features-h"><h2 id="features-h">What it does</h2>
<ul class="grid features">${FEATURES.map(([t, d]) => `<li class="card"><h3>${t}</h3><p>${d}</p></li>`).join('')}</ul></section>

<section class="block" id="security" aria-labelledby="security-h"><h2 id="security-h">Your logins stay yours</h2>
<ul class="grid features">
<li class="card"><h3>Encrypted on disk</h3><p>Tokens, keys, addresses and commands are encrypted with AES-256-GCM. The key is locked by your password, which is never stored.</p></li>
<li class="card"><h3>Only your computer can reach it</h3><p>It listens on 127.0.0.1 and turns other websites away. After a few wrong passwords, every new try has to wait longer.</p></li>
<li class="card"><h3>A key for every agent</h3><p>Remove one agent and only that one loses access. Agents never see your real tokens.</p></li>
<li class="card"><h3>Nothing sent to us</h3><p>No tracking and no Fruit Labs server. It only talks to the MCPs you add, and to their sign-in pages.</p></li>
</ul>
<p class="small muted">Good to know: a local MCP is a program that runs with your permissions, so only add ones you trust. An agent’s own settings file holds its gateway key in plain text, as with any MCP. Forget both your password and your recovery code, and nobody can open the logins again.</p></section>

<section class="block" id="server" aria-labelledby="server-h"><div class="start">
<div><h2 id="server-h">Or run it on your server</h2><p class="lead">Same gateway, reachable from everywhere. Put it behind HTTPS, and agents sign in with the browser or a key.</p>
<ul><li>It refuses to open to the network without an https address.</li><li>First setup needs a code that only the server’s log shows.</li><li>The unlock key opens it again after a restart. Keep it in your server’s secret store.</li></ul></div>
<div>${codebox('docker', 'Docker', DOCKER, 'Then point your HTTPS proxy (Caddy, nginx, Traefik) at port 4747 and keep the original host name. nginx also needs <code>proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;</code>.')}</div>
</div></section>

<section class="block" id="faq" aria-labelledby="faq-h"><h2 id="faq-h">Questions</h2>
<div class="faq">
<details><summary>Does it work offline?</summary><p>The gateway does. It runs on your computer and needs no server of ours. Local MCPs, like your files, work without internet too. MCPs like GitHub or Notion live online, so those need a connection.</p></details>
<details><summary>Do my agents need it running all the time?</summary><p>Yes. Agents reach their tools through it, so the tools are gone while it is stopped. Start it again and they come back. Some agents need a restart to see that.</p></details>
<details><summary>Why do I enter my password after a restart?</summary><p>It is what unlocks your logins. On your own computer you can switch on automatic unlock in Settings. The key then lives in your system’s keychain. On Linux that needs a desktop keyring.</p></details>
<details><summary>How do I sign in to a second account?</summary><p>Your browser may still be signed in to the first one. Copy the sign-in link from the connection and open it in a private window.</p></details>
<details><summary>Which providers work?</summary><p>Any MCP server. For browser sign-in, most providers register Fruit Gateway by themselves. A few, like GitHub, do not, so there you use an access token or your own OAuth app. Some, like Figma, only accept apps they have approved.</p></details>
<details><summary>What does it not do yet?</summary><p>It has one admin, not teams. MCPs that ask you a question in the middle of a call (called elicitation) cannot do that through the gateway yet.</p></details>
<details><summary>How do I remove it?</summary><p>Remove your agents on the Agents page, which cleans up their settings. Then stop it and run <code>npx fruit-gateway reset</code>.</p></details>
</div></section>

<section class="cta on-cherry"><h2>Connect once. Use everywhere.</h2><p>Free, MIT licensed, and yours to change.</p><div class="actions"><button class="btn btn-white btn-lg" type="button" data-copy="#prompt">Copy the setup prompt</button><a class="btn btn-plain btn-lg" href="${GH}">View on GitHub</a></div></section>
`;

const page = ({ title, desc = DESC, at = '/', main, home = false, found = true }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
<meta name="description" content="${e(desc)}">
${found ? `<link rel="canonical" href="${SITE}${at}">` : '<meta name="robots" content="noindex">'}
<meta property="og:type" content="website"><meta property="og:site_name" content="Fruit Gateway"><meta property="og:title" content="${e(title)}"><meta property="og:description" content="${e(desc)}"><meta property="og:url" content="${SITE}${at}">${ver['og.png'] ? `<meta property="og:image" content="${SITE}/assets/og.png?v=${ver['og.png']}">` : ''}
<meta name="twitter:card" content="${ver['og.png'] ? 'summary_large_image' : 'summary'}">
<meta name="theme-color" content="#F3F3F6" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0B0B0D" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/assets/dm-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css?v=${sha(css)}">
<script>${THEME_JS}</script>
<script type="module" src="/assets/app.js?v=${sha(js)}"></script>
${home ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Fruit Gateway', applicationCategory: 'DeveloperApplication', operatingSystem: 'macOS, Windows, Linux', offers: { '@type': 'Offer', price: '0' }, url: SITE, publisher: { '@type': 'Organization', name: 'Fruit Labs', url: 'https://fruitlabs.online' } })}</script>` : ''}
<noscript><style>#theme, .menu-btn, [data-copy] { display: none !important; }</style></noscript>
</head>
<body${home ? ' class="home"' : ''}>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
<button class="icon-btn menu-btn" id="menu" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="side"><svg class="i-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg><svg class="i-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
<a class="brand" href="/">${MARK}<span>Fruit Gateway</span></a>
<nav class="nav" aria-label="Main">${NAV.map(([n, h]) => `<a href="${home ? '' : '/'}${h}">${n}</a>`).join('')}<a href="${GH}">GitHub</a></nav>
<button class="icon-btn" id="theme" type="button" aria-label="Switch colour theme"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/></svg></button>
</header>
<nav class="side" id="side" aria-label="All sections"><p>Sections</p>${NAV.map(([n, h]) => `<a href="${home ? '' : '/'}${h}">${n}</a>`).join('')}<a href="${GH}">GitHub</a><a href="https://fruitlabs.online">Fruit Labs</a></nav>
<main id="main" tabindex="-1" class="wrap">${main}</main>
<footer class="foot">
<div><a class="brand" href="/">${MARK}<span>Fruit Gateway</span></a><p><a href="https://fruitlabs.online">By Fruit Labs</a> · <a href="https://context.fruitlabs.online">Fruit Context</a> · v${e(pkg.version)}</p></div>
<nav aria-label="Footer"><a href="/changelog/"${at === '/changelog/' ? ' aria-current="page"' : ''}>Changelog</a><a href="${GH}">GitHub</a><a href="https://www.npmjs.com/package/fruit-gateway">npm</a><a href="${GH}/blob/main/LICENSE">MIT licence</a><a href="/llms.txt">llms.txt</a></nav>
</footer>
<div id="live" class="sr-only" aria-live="polite"></div>
</body>
</html>
`;
write('index.html', page({ title: 'Fruit Gateway: one home for all your MCPs', main: body, home: true }));
write('404.html', page({ title: 'Page not found · Fruit Gateway', found: false, main: '<section class="block"><h1>Page not found</h1><p class="lead"><a href="/">Back to Fruit Gateway</a></p></section>' }));

/* ---------- changelog: CHANGELOG.md is the only source ---------- */
// "## 1.2.3 (2026-01-31)" or "## Website 2026-01-31" or "## Unreleased", then one bullet per change.
const entries = [];
for (const line of fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8').split(/\r?\n/)) {
  const h = /^## (\S+)(?:\s+\(?(\d{4}-\d\d-\d\d)\)?)?\s*$/.exec(line), last = entries.at(-1);
  if (h) entries.push({ version: h[1], date: h[2] ?? null, changes: [] });
  else if (/^## /.test(line)) throw new Error(`CHANGELOG.md: cannot read the heading "${line}"`);
  else if (last && /^[-*] /.test(line)) last.changes.push(line.slice(2).trim());
  else if (last && line.trim()) { if (/^\s+\S/.test(line) && last.changes.length) last.changes.push(`${last.changes.pop()} ${line.trim()}`); else last.changes.push(line.trim()); }
}
for (const x of entries) x.changes = x.changes.map((c) => c.replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'));
const released = entries.find((x) => /^\d/.test(x.version))?.version;
if (released !== pkg.version && !entries.some((x) => x.version === 'Unreleased')) throw new Error(`CHANGELOG.md has no entry for ${pkg.version}`);
const updated = entries.map((x) => x.date).filter(Boolean).sort().at(-1);
write('changelog.json', JSON.stringify({ product: 'Fruit Gateway', version: released, updated, entries }, null, 2) + '\n');
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
write('changelog/index.html', page({
  title: 'Changelog · Fruit Gateway', desc: 'What changed in Fruit Gateway, version by version.', at: '/changelog/',
  main: `<section class="block"><h1>Changelog</h1><p class="lead">What changed, newest first. Also as <a href="/changelog.json">JSON</a>.</p>
<div class="log">${entries.map((x) => `<article class="card"><h2>${e(/^\d/.test(x.version) ? `Version ${x.version}` : x.version === 'Unreleased' ? 'Coming in the next version' : x.version)}</h2>${x.date ? `<p class="small"><time datetime="${x.date}">${day(x.date)}</time></p>` : ''}<ul>${x.changes.map((c) => `<li>${e(c)}</li>`).join('')}</ul></article>`).join('')}</div></section>`,
}));
write('install.md', fs.readFileSync(path.join(ROOT, 'install.md'), 'utf8'));
write('llms.txt', `# Fruit Gateway\n\n> ${DESC}\n\n- Setup steps for an agent: ${SITE}/install.md\n- Run: npx fruit-gateway (Node.js 22.13+), then finish the setup in the browser. A person must choose the password.\n- Agent address after setup: http://127.0.0.1:4747/mcp (Streamable HTTP; OAuth sign-in or an agent key as a Bearer token)\n- Apps that only start local programs: npx -y fruit-gateway connect, with FRUIT_GATEWAY_KEY set\n- npm: https://www.npmjs.com/package/fruit-gateway\n- Source: ${GH}\n- Changelog: ${SITE}/changelog/ (JSON: ${SITE}/changelog.json)\n\n## Features\n${FEATURES.map(([t, d]) => `- ${t}: ${d}`).join('\n')}\n`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE}/</loc></url><url><loc>${SITE}/changelog/</loc><lastmod>${updated}</lastmod></url></urlset>\n`);
write('_headers', `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: DENY\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`);
console.log('built site/dist');
