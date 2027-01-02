import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const npm = process.env.npm_execpath
if (!npm) throw new Error('请使用 npm run release')
const dir = 'release'
mkdirSync(dir, { recursive: true })
const [pkg] = JSON.parse(
  execFileSync(process.execPath, [npm, 'pack', '--ignore-scripts', '--pack-destination', dir, '--json'], {
    encoding: 'utf8',
    windowsHide: true
  })
)
const included = pkg.files.map((f) => f.path)
for (const file of [
  'dist/client.js',
  'dist/dsh/contract.js',
  'dist/dsh/index.js',
  'dist/dsh/request.js',
  'dist/dsh/prompting.js',
  'dist/dsh/vision.js',
  'dist/dsh/save.js',
  'dist/dsh/storyboard.js',
  'dist/core/comic.js',
  'dist/server/comics.js',
  'dist/core/tags.js',
  'dist/server/tags.js',
  'dist/server/service.js',
  'assets/icon.png',
  'assets/tags/LICENSE',
  'assets/tags/source.json',
  'assets/tags/danbooru.csv.gz',
  'skills/novelai-reference-sheet/SKILL.md',
  'locale/zh.json',
  'cordis.patch.yml',
  'README.md',
  'NOTICE.md',
  'docs/screens/comic.webp',
  'docs/screens/dsh.webp',
  'docs/screens/direct.webp'
]) {
  if (!included.includes(file)) throw Error('安装包缺少 ' + file)
}
if (
  included.some((path) =>
    /^(?:\.|node_modules|src|tests|scripts|release|dist\/studio|dist\/client\/)|\.db(?:-|$)/.test(path)
  )
)
  throw Error('安装包中包含工作目录或本地数据文件')
const path = join(dir, pkg.filename)
const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
writeFileSync(join(dir, 'SHA256SUMS'), digest + '  ' + pkg.filename + '\n')
console.log(path, '(' + pkg.size + ' bytes, ' + pkg.entryCount + ' files)')
console.log('SHA256 ' + digest)
