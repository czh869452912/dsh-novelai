// Loaded only by check-dsh.mjs inside the disposable DSH test process.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { key, image, respond } from './helpers.mjs'

if (process.env.DSH_NAI_TEST_KEY !== 'fixture-only' || !process.env.DSH_HOME) throw Error('缺少测试环境')
const http = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (!url.hostname.endsWith('novelai.net')) return http(input, init)
  if (
    url.origin !== 'https://image.novelai.net' ||
    url.pathname !== '/ai/generate-image' ||
    init.method !== 'POST' ||
    init.headers.Authorization !== 'Bearer ' + key
  )
    return new Response('', { status: 403 })
  const body = JSON.parse(init.body)
  if (!body.input.includes('lighthouse') || body.action !== 'generate' || body.parameters.n_samples !== 1)
    return new Response('', { status: 400 })
  appendFileSync(join(process.env.DSH_HOME, 'submitted.txt'), body.action + '\n')
  return respond([image(0, body.parameters.width, body.parameters.height)])
}
