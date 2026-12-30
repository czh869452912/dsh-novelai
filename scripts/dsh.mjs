import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { startupToken } from './startup-token.mjs'

export const cli = resolve(process.env.DSH_CLI || '.lab/host/node_modules/@deepseek-ai/dsh/lib/bin.js')
const localNode = resolve('.lab/node/node_modules/node-win-x64/bin/node.exe')
export const node = process.platform === 'win32' && existsSync(localNode) ? localNode : process.execPath
export const environment = (home) => ({
  ...process.env,
  PATH: dirname(node) + delimiter + process.env.PATH,
  DSH_HOME: home
})
export const pluginLink = 'link:' + process.cwd().replaceAll('\\', '/')
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!existsSync(cli)) throw Error('请先运行 npm run setup:dsh 或设置 DSH_CLI')
  if (!existsSync('dist/client.js')) throw Error('请先运行 npm run build')
  const home = resolve('.lab/dev-home')
  const profile = join(home, 'profiles/web/package.json')
  const env = environment(home)
  delete env.NOVELAI_TOKEN
  const run = (...args) => {
    const result = spawnSync(node, [cli, ...args], { env, stdio: 'inherit', windowsHide: true })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  const config = existsSync(profile) ? JSON.parse(readFileSync(profile, 'utf8')) : {}
  if (
    config.dependencies?.['dsh-novelai'] !== pluginLink ||
    !config.dsh?.profile?.bundles?.includes('dsh-novelai')
  )
    run('plugin', '--profile', 'web', 'add', pluginLink)
  const args = process.argv.slice(2)
  if (!args.some((arg) => arg === '--port' || arg.startsWith('--port='))) args.push('--port', '0')
  env.NOVELAI_TOKEN = startupToken()
  run('web', ...args)
}
