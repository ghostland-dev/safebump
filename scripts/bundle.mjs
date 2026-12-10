// Bundles the CLI into a single dependency-free file (dist/safebump.cjs)
// and copies the TypeScript lib.*.d.ts files it needs next to it.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tsLib = path.dirname(require.resolve('typescript/lib/typescript.js'));

fs.rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/safebump.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  banner: { js: '#!/usr/bin/env node' },
  legalComments: 'none',
  logLevel: 'warning',
});
for (const f of fs.readdirSync(tsLib)) {
  if (/^lib\..*\.d\.ts$/.test(f)) fs.copyFileSync(path.join(tsLib, f), path.join('dist', f));
}
fs.chmodSync('dist/safebump.cjs', 0o755);
console.log('built dist/safebump.cjs');
