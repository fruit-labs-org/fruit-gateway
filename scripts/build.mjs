// Bundles the command into dist/cli.js and the web page into dist/ui.
import { build } from 'esbuild';
import { build as vite } from 'vite';
import react from '@vitejs/plugin-react';
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const used = new Set();
const note = (id) => { const m = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)(?!.*node_modules)/.exec(id); if (m) used.add(m[1].replace('\\', '/')); };
rmSync(join(root, 'dist'), { recursive: true, force: true });

const r = await build({
  entryPoints: [join(root, 'src/cli/main.ts')], outdir: join(root, 'dist'), entryNames: 'cli', chunkNames: 'lib/[name]-[hash]', splitting: true,
  bundle: true, platform: 'node', format: 'esm', target: 'node22', minify: true, legalComments: 'none', metafile: true, logLevel: 'warning',
  define: { __VERSION__: JSON.stringify(pkg.version) },
  banner: { js: "import { createRequire as __cr } from 'node:module';const require = __cr(import.meta.url);" },
});
Object.keys(r.metafile.inputs).forEach(note);
const cli = join(root, 'dist/cli.js');
writeFileSync(cli, '#!/usr/bin/env node\n' + readFileSync(cli, 'utf8'));
chmodSync(cli, 0o755);

await vite({
  root: join(root, 'ui'), configFile: false, base: '/', logLevel: 'warn',
  plugins: [react(), { name: 'licences', generateBundle() { for (const id of this.getModuleIds()) note(id); } }],
  define: { __VERSION__: JSON.stringify(pkg.version) },
  build: { outDir: join(root, 'dist/ui'), emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
});

// Everything is bundled, so its licences travel with the package.
let text = 'Fruit Gateway includes these open source packages.\n';
for (const name of [...used].sort()) {
  const dir = join(root, 'node_modules', name);
  if (!existsSync(join(dir, 'package.json'))) continue;
  const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const f = readdirSync(dir).find((x) => /^licen[cs]e/i.test(x));
  text += `\n${'='.repeat(70)}\n${name} ${p.version} (${p.license ?? 'see below'})\n\n${f ? readFileSync(join(dir, f), 'utf8').trim() : ''}\n`;
}
text += `\n${'='.repeat(70)}\nDM Sans (SIL Open Font License 1.1)\nCopyright 2014 The DM Sans Project Authors (https://github.com/googlefonts/dm-fonts)\nhttps://openfontlicense.org\n`;
writeFileSync(join(root, 'THIRD-PARTY-NOTICES.txt'), text);
console.log('built', pkg.version, `(${used.size} bundled packages)`);
