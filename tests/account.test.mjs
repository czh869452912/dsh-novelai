import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, key } from './helpers.mjs'
import { opusStatus, models } from '../dist/core/recipe.js'
import { startupToken } from '../scripts/startup-token.mjs'

const basic = {
  active: true,
  tier: 3,
  trainingStepsLeft: { fixedTrainingStepsLeft: 80, purchasedTrainingSteps: 20 }
}
const usage = { percent: 64, purchasedPercent: 2, isNegative: false, timeUntilNextPercent: 71 }

test('Opus 只返回余额与配额摘要，不把账号信息或凭据交给画稿', async (t) => {
  const { call, save, preview, calls } = await setup(t, async () =>
    Response.json({ ...basic, usage: { ...usage, debug: 'private' }, paymentProcessorData: 'private' })
  )
  const account = await call({ op: 'balance' })
  assert.equal(account.tier, 3)
  assert.deepEqual(account.usage, { percent: 64, purchased: 2, unavailable: false, nextPercentSeconds: 71 })
  assert.ok(!JSON.stringify(account).includes('private'))
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ' + key)
  await save({ width: 832, height: 1216 })
  const v = await preview()
  assert.equal(opusStatus(account, v).warn, false)
  assert.match(opusStatus(account, v).text, /V5 额度/)
  for (const extra of [
    { samples: 2 },
    { steps: 29 },
    { width: 1344, height: 832 },
    { action: 'upscale' },
    { action: 'infill' },
    { action: 'img2img' },
    { recipe: { ...v.recipe, references: [{}] } }
  ]) {
    assert.equal(opusStatus(account, { ...v, ...extra }).warn, true)
  }
  assert.equal(opusStatus({ ...account, active: false }, v), undefined)
  assert.equal(opusStatus({ ...account, tier: 2 }, v), undefined)
  assert.equal(opusStatus({ ...account, usage: null }, v).warn, true)
  assert.equal(opusStatus({ ...account, usage: { ...account.usage, unavailable: true } }, v).warn, true)
  assert.equal(opusStatus({ ...account, usage: { ...account.usage, percent: 0 } }, v).warn, true)
  const legacy = { ...v, recipe: { ...v.recipe, model: models[2] } }
  assert.equal(opusStatus({ ...account, usage: null }, legacy).warn, false)
  assert.equal(calls.length, 1)
})
test('Opus 附加用量缺少或异常时保留有效余额，禁止猜测剩余额度', async (t) => {
  for (const partial of [null, { isNegative: false }, { percent: 0 }, { percent: '0', isNegative: true }]) {
    const { call } = await setup(t, async () => Response.json({ ...basic, usage: partial }))
    const account = await call({ op: 'balance' })
    assert.equal(account.usage, null)
    assert.equal(account.fixed + account.purchased, 100)
  }
})
test('Windows 启动器优先使用进程环境，显式禁用时不读持久化变量', () => {
  const original = process.env.NOVELAI_TOKEN
  try {
    process.env.NOVELAI_TOKEN = key
    assert.equal(startupToken(), key)
    process.env.NOVELAI_TOKEN = ''
    assert.equal(startupToken(), '')
  } finally {
    if (original === undefined) delete process.env.NOVELAI_TOKEN
    else process.env.NOVELAI_TOKEN = original
  }
})
