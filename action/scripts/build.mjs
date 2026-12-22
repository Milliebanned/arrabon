import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: 'dist/index.js',
  legalComments: 'none',
  logLevel: 'info',
  // Deterministic output so `npm run check-dist` can diff it.
  sourcemap: false,
  minify: false,
});
