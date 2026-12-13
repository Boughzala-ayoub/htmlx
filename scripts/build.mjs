import { build } from 'esbuild'

for (const minify of [false, true]) {
  await build({
    entryPoints: ['src/htmlx.ts'],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    outfile: minify ? 'dist/htmlx.min.js' : 'dist/htmlx.js',
    minify,
    logLevel: 'info',
  })
}
