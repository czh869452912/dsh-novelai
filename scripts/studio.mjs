import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { Library } from '../dist/server/library.js'
import { Studio, publicError } from '../dist/server/service.js'
import { startupToken } from './startup-token.mjs'

// A loopback preview for editing and inspecting the exact same UI without a DSH account.
// Examples go through the same proposal validation as the agent, but never contact a model.
export async function startStudio({
  port = 0,
  studio = new Studio(new Library(resolve('.local/studio.db')))
} = {}) {
  const token = randomUUID()
  const js = await readFile(new URL('../dist/studio.js', import.meta.url))
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="studio" content="' +
    token +
    '"><title>NovelAI 画台 · 独立预览</title><style>html,body,#root{height:100%;margin:0;overflow:hidden}body{background:#10171b}</style></head><body><main id="root"></main><script src="/studio.js"></script></body></html>'
  const sid = 'local-preview'
  let origin
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const end = (code, type = 'text/plain', data = '') => {
      res.writeHead(code, { 'Content-Type': type })
      res.end(data)
    }
    const json = (data) => end(200, 'application/json; charset=utf-8', JSON.stringify(data))
    if ('http://' + req.headers.host !== origin) return end(403)
    if (req.method === 'GET' && req.url === '/') return end(200, 'text/html; charset=utf-8', html)
    if (req.method === 'GET' && req.url === '/studio.js')
      return end(200, 'text/javascript; charset=utf-8', js)
    if (req.url === '/favicon.ico') return end(204)
    if (req.url !== '/api' || req.method !== 'POST') return end(404)
    if (
      req.headers.origin !== origin ||
      req.headers['x-studio'] !== token ||
      req.headers['content-type'] !== 'application/json'
    )
      return end(403)
    try {
      let size = 0
      const chunks = []
      for await (const chunk of req) {
        size += chunk.length
        if (size > 24 * 1024 * 1024) return end(413)
        chunks.push(chunk)
      }
      const action = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (action?.op === 'example') {
        studio.db.ensure(sid)
        studio.db.propose(sid, {
          base: action.rev,
          variants: [
            {
              title: '示例 · 山谷远景',
              reason: '用横幅拉开山谷和观星台的距离，把暖窗留作视觉焦点。',
              changes: {
                width: 1216,
                height: 832,
                prompt:
                  'scenery, no humans, distant observatory, wide shot, panoramic mountain valley, golden window light, stars, deep indigo sky, wind in the grass, anime landscape'
              }
            },
            {
              title: '示例 · 窗前的星光',
              reason: '采用竖幅近景，让望远镜剪影与星空形成前后层次。',
              changes: {
                width: 832,
                height: 1216,
                prompt:
                  'no humans, wooden observatory, close-up, brass telescope silhouette, window frame, reflected stars, milky way, rim light, indigo and amber, anime illustration'
              }
            }
          ]
        })
        return json({ data: studio.state(sid) })
      }
      return json({ data: await studio.dispatch(sid, action) })
    } catch (error) {
      return json({ error: publicError(error) })
    }
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  return {
    url: origin,
    close: async () => {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
      await studio.close()
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const studio = new Studio(new Library(resolve('.local/studio.db')), undefined, startupToken())
  const app = await startStudio({ port: Number(process.env.PORT ?? 4378), studio })
  console.log('NovelAI 画台  ' + app.url)
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const open = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', app.url], {
      stdio: 'ignore',
      windowsHide: true
    })
    open.on('error', () => console.log('请用浏览器打开上方地址'))
    open.unref()
  }
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => app.close())
}
