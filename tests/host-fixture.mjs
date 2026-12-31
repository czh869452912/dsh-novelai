// Loaded only by check-dsh.mjs inside the disposable DSH test process.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { key, image, respond } from './helpers.mjs'

if (process.env.DSH_NAI_TEST_KEY !== 'fixture-only' || !process.env.DSH_HOME) throw Error('缺少测试环境')
const http = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (!url.hostname.endsWith('novelai.net')) return http(input, init)
  if (
    url.origin === 'https://image.novelai.net' &&
    url.pathname === '/user/subscription' &&
    init.headers.Authorization === 'Bearer ' + key
  )
    return Response.json({
      active: true,
      tier: 3,
      usage: { percent: 63, isNegative: false },
      trainingStepsLeft: { fixedTrainingStepsLeft: 1000, purchasedTrainingSteps: 0 }
    })
  if (
    url.origin !== 'https://image.novelai.net' ||
    url.pathname !== '/ai/generate-image' ||
    init.method !== 'POST' ||
    init.headers.Authorization !== 'Bearer ' + key
  )
    return new Response('', { status: 403 })
  const body = JSON.parse(init.body)
  if (body.input.includes('observatory') && body.action === 'generate' && body.parameters.n_samples === 1) {
    if (body.parameters.scale === 6 && !body.input.includes('manual stars, blue mist'))
      return new Response('Prompt lost its manual and agent edits', { status: 400 })
    appendFileSync(join(process.env.DSH_HOME, 'submitted.txt'), 'direct\n')
    return respond([
      {
        index: 0,
        seed: 314159,
        image: readFileSync(join(process.env.DSH_HOME, 'sample.png')).toString('base64')
      }
    ])
  }
  if (!body.input.includes('lighthouse') || body.action !== 'generate' || body.parameters.n_samples !== 1)
    return new Response('', { status: 400 })
  appendFileSync(join(process.env.DSH_HOME, 'submitted.txt'), body.action + '\n')
  return respond([image(0, body.parameters.width, body.parameters.height)])
}
