import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
const { name } = JSON.parse(await readFile('package.json', 'utf8'))
const shared = {
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
  loader: { '.css': 'text', '.webp': 'dataurl' },
  define: { 'process.env.NODE_ENV': '"production"' }
}
await build({
  ...shared,
  entryPoints: ['src/client/main.tsx'],
  format: 'cjs',
  external: ['react'],
  outfile: 'dist/client.js',
  banner: {
    js:
      'window.__ModuleLoader__.load({id:' +
      JSON.stringify(name) +
      ',factory(require){const module={exports:{}};'
  },
  footer: { js: 'return module.exports;}});' }
})
await build({
  ...shared,
  entryPoints: ['src/client/standalone.tsx'],
  format: 'iife',
  outfile: 'dist/studio.js'
})
