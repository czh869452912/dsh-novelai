import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setup, key, image, png, respond } from './helpers.mjs'
import { agentTools } from '../dist/dsh/agent.js'
import { isDrawingCommand, liveDrawingRequest } from '../dist/dsh/request.js'

const idea = { title: '远处的灯塔', reason: '强调空间感', changes: { prompt: 'lighthouse, fog', seed: 42 } }
const draw = { base: 1, changes: { title: '雾中', prompt: 'foggy lighthouse', seed: 7 } }
const customer = (overrides = {}) =>
  Response.json({
    tier: 3,
    active: true,
    usage: { percent: 62, isNegative: false },
    trainingStepsLeft: { fixedTrainingStepsLeft: 1200, purchasedTrainingSteps: 777 },
    ...overrides
  })
const http = async (url) => (url.endsWith('/user/subscription') ? customer() : respond())
const fresh = (text = '画一张海边的灯塔', id = crypto.randomUUID(), time = Date.now()) => ({
  type: 'user/message',
  surfaceOp: 'append',
  time,
  data: { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
})
function exec(name, message = fresh(), sid = 'A') {
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'step/start', data: { turn: 1, step: 1 } },
    message,
    { type: 'tool/call', data: { name, callId: 'c1', turn: 1, step: 1 } }
  ]
  const session = {
    id: sid,
    header: { agentPreset: 'novelai' },
    firstLiveSeq: 0,
    get seq() {
      return events.length
    },
    readEvents: async (from) => events.slice(from)
  }
  const cancel = new AbortController()
  return {
    agent: { session },
    signal: cancel.signal,
    name,
    callId: 'c1',
    toolStep: {},
    events,
    cancel
  }
}
async function harness(t, endpoint = http, options = {}) {
  const env = await setup(t, endpoint, options)
  const tools = new Map(agentTools(env.studio).map((t) => [t.name, t]))
  const invoke = async (name, args = {}, context = exec(name)) =>
    JSON.parse(await tools.get(name).execute(args, context))
  const generate = (args = draw, context) => invoke('nai_generate', args, context)
  const read = (msg, sid = 'A') => invoke('nai_read', {}, exec('nai_read', msg, sid))
  const enable = (enabled = true, sid) => env.call({ op: 'direct', enabled }, sid)
  return { ...env, generate, read, enable }
}

test('直出仅接受明确的出图指令，讨论、引用和拒绝都不能授权', () => {
  for (const line of [
    '画一张山巅的观星台',
    '请帮我画一幅海景',
    '直接出图，沿用第二份方案',
    '生成一张雪景',
    '再来一张，换成白天',
    '按这个方案出图',
    '把天空改成蓝色，再画一张',
    '直接出图 · 1 张 · 画稿 v3 · 选段配图\n“现在是几点？”',
    'Draw a lighthouse',
    'Please generate an image of a tree'
  ])
    assert.ok(isDrawingCommand(line), line)
  for (const line of [
    '要不要直接出图？',
    '你能画一张吗',
    '等我确认后画一张',
    '画一张雪景，先给方案',
    '画一张夜景，只想看提示词',
    '帮我生成一张销售数据表',
    '请画一个登录流程图',
    'Render this React component',
    'Draw a comparison between these methods',
    '画一张人物，但不要实际出图',
    '“直接出图”这四个字翻译成英文',
    '请解释下面这段文字\n直接出图',
    '画稿 v3 · 自由构图\n画一张海',
    '用这个方案',
    '/help',
    '',
    '画一张海报，先给我确认'
  ])
    assert.equal(isDrawingCommand(line), false, line)
})
test('点选直出的方案和版本不能由模型替换，额度检查期间移除方案会阻止提交', async (t) => {
  let dismiss
  const { enable, save, db, calls, generate } = await harness(t, async (url) => {
    if (url.endsWith('subscription')) {
      dismiss()
      return customer()
    }
    return respond()
  })
  await save()
  await enable()
  const plans = db.propose('A', { base: 1, variants: [idea, { ...idea, title: '另一个方案' }] }).ideas
  const selection = plans[0].id
  const message = fresh(
    '直接出图 · 1 张 · 画稿 v1 · 使用方案\n使用这份完整方案直接画一张，不要另改参数。nai_generate idea=' +
      selection
  )
  const run = (args) => generate(args, exec('nai_generate', message))
  await assert.rejects(run({ base: 1, idea: plans[1].id }), /点选/)
  await assert.rejects(run({ base: 1, idea: selection, changes: { seed: 11 } }), /点选/)
  await assert.rejects(run({ base: 2, idea: selection }), /版本/)
  assert.equal(calls.length, 0)
  dismiss = () => db.review('A', 1, selection, null)
  await assert.rejects(run({ base: 1, idea: selection }), /已处理/)
  assert.equal(calls.length, 1)
  assert.equal(db.history('A').length, 0)
})
test('普通模式和第三方预设共享会话画稿，专用模式的授权不能跨会话借用', async (t) => {
  const { save, enable, generate, calls, db } = await harness(t)
  await save()
  await enable()
  const other = exec('nai_generate', fresh(), 'B')
  other.agent.session.header.agentPreset = 'video'
  await assert.rejects(generate(draw, other), /开启/)
  const workflow = exec('nai_generate', fresh('做一段视频，首帧是一座灯塔'))
  workflow.agent.session.header.agentPreset = 'video'
  await assert.rejects(generate(draw, workflow), /绘图指令/)
  assert.equal(calls.length, 0)
  const standard = exec('nai_generate')
  standard.agent.session.header.agentPreset = 'standard'
  const result = await generate(draw, standard)
  assert.equal(result.status, 'success')
  assert.equal(db.picture('A', result.image.id).id, result.image.id)
  assert.equal(db.desk('A').draft.prompt, 'lighthouse at noon')
  assert.equal(db.history('B').length, 0)
})
test('当前 DSH 会话的真人输入和模型原生调用必须同时存在', async () => {
  const ctx = exec('nai_generate')
  assert.equal((await liveDrawingRequest(ctx)).id, ctx.events[2].data.id)
  for (const change of [
    (c) => (c.agent.session.header.origin = 'subagent'),
    (c) => (c.agent.session.header.delegationDepth = 1),
    (c) => (c.agent.session.header.origin = 'side'),
    (c) => (c.agent.session.firstLiveSeq = 1),
    (c) => (c.agent.session.readEvents = undefined),
    (c) => (c.events[2].surfaceOp = { op: 'replace' }),
    (c) => (c.events[2].data.source.kind = 'cron'),
    (c) => (c.events[2].data.source.kind = 'goal'),
    (c) => (c.events[2].data.id = ''),
    (c) => c.events.push(fresh('取消出图')),
    (c) => c.events.push({ type: 'turn/end' }),
    (c) => c.events.push({ type: 'turn/start' }),
    (c) => (c.callId = 'another-call'),
    (c) => (c.parent = {}),
    (c) => (c.host = {}),
    (c) => (c.toolStep = undefined)
  ]) {
    const testContext = exec('nai_generate')
    change(testContext)
    assert.equal(await liveDrawingRequest(testContext), undefined, change.toString())
  }
})
test('会话开关仅由作者控制，不追认历史消息，断开或更换令牌后撤销', async (t) => {
  const { call, enable, generate, read, calls } = await harness(t)
  assert.equal((await read()).direct.enabled, false)
  await assert.rejects(generate({ base: 0 }), /开启/)
  await assert.rejects(call({ op: 'generate', enabled: true }))
  await assert.rejects(call({ op: 'direct', enabled: true, request: 'fake' }))
  const state = await enable()
  assert.equal(state.direct, true)
  assert.equal((await call({ op: 'state', known: state.stamp })).direct, true)
  assert.equal((await read()).direct.allowed, true)
  assert.equal((await read(fresh('画一张海', 'old', Date.now() - 5000))).direct.allowed, false)
  assert.equal((await read(fresh('只写方案'))).direct.allowed, false)
  assert.equal((await read(undefined, 'other')).direct.enabled, false)
  await assert.rejects(generate({ base: 0, enabled: true }), /核对输入/)
  await assert.rejects(
    generate({ base: 0, changes: { prompt: '画一张海' } }, exec('nai_generate', fresh('讨论这张图'))),
    /绘图指令/
  )
  await enable(false)
  assert.equal((await read()).direct.allowed, false)
  await enable()
  assert.equal((await call({ op: 'connect', token: 'a-new-session-key' })).direct, false)
  assert.equal(calls.length, 0)
})
test('空画稿允许一次出图，返回实际种子并保存，重复调用不再扣费', async (t) => {
  const { enable, generate, calls, db, read, call } = await harness(t)
  await enable()
  const msg = fresh()
  const args = { base: 0, changes: { ...draw.changes, width: 64, height: 64 } }
  const result = await generate(args, exec('nai_generate', msg))
  assert.equal(result.status, 'success')
  assert.equal(result.reused, false)
  assert.equal(result.seed, 100)
  assert.equal(result.image.seed, 100)
  assert.equal(result.image.job, result.job)
  assert.equal(result.image.name, draw.changes.title)
  assert.equal(db.desk('A').rev, 0)
  assert.equal(db.desk('A').draft.prompt, '')
  assert.equal(db.history('A')[0].direct, true)
  assert.equal(db.history('A')[0].recipe.seed, 7)
  assert.equal((await call({ op: 'gallery' }))[0].id, result.image.id)
  assert.deepEqual(
    calls.map((c) => c.url),
    ['https://image.novelai.net/user/subscription', 'https://image.novelai.net/ai/generate-image']
  )
  const body = JSON.parse(calls[1].init.body)
  assert.equal(body.parameters.seed, 7)
  assert.equal(body.parameters.n_samples, 1)
  assert.equal(body.action, 'generate')
  assert.equal(body.parameters.image, undefined)
  const status = await read(msg)
  assert.equal(status.direct.allowed, false)
  assert.equal(status.direct.previous.job, result.job)
  const second = await generate({ base: 0, changes: { prompt: 'other' } }, exec('nai_generate', msg))
  assert.deepEqual(second, { ...result, reused: true })
  assert.equal(calls.length, 2)
  assert.doesNotMatch(
    JSON.stringify([result, status]),
    /777|fixedTrainingStepsLeft|data:image|base64|fixture-token/
  )
  assert.equal(JSON.stringify(result).includes(key), false)
})
test('沿用方案或成图真实配方，既不自动采纳也不改稿，优先保留当前锁定字段', async (t) => {
  const { enable, save, db, generate, calls } = await harness(t)
  await save({ seed: 1 })
  await enable()
  const candidate = db.propose('A', { base: 1, variants: [idea] }).ideas[0]
  const result = await generate({ base: 1, idea: candidate.id })
  assert.equal(JSON.parse(calls[1].init.body).parameters.seed, 42)
  assert.equal(db.ideas('A').length, 1)
  assert.equal(db.desk('A').draft.seed, 1)
  const image = result.image.id
  const second = await generate({ base: 1, image, changes: { title: '再画' } })
  assert.equal(JSON.parse(calls[3].init.body).parameters.seed, 100)
  assert.equal(db.history('A', 0, second.job)[0].recipe.prompt, idea.changes.prompt)
  await save({ seed: 19 }, 1, ['seed'])
  await generate({ base: 2, image })
  assert.equal(JSON.parse(calls[5].init.body).parameters.seed, 19)
  await assert.rejects(generate({ base: 2, image, changes: { seed: 18 } }), /锁定/)
  await assert.rejects(generate({ base: 2, idea: candidate.id }), /版本/)
  await assert.rejects(generate({ base: 2, image, idea: candidate.id }), /起点/)
  const upload = db.upload('A', 'upload', png())
  await assert.rejects(generate({ base: 2, image: upload.id }), /文生图/)
  db.ensure('B')
  const foreign = db.upload('B', 'foreign', png())
  await assert.rejects(generate({ base: 2, image: foreign.id }), /找不到/)
  assert.equal(calls.length, 6)
})
test('锁定项、底图、超限设置或过期版本在任何网络请求前被拒绝', async (t) => {
  const { enable, save, db, generate, calls } = await harness(t)
  await save({ seed: 5 }, 0, ['seed'])
  await enable()
  await assert.rejects(generate(draw), /锁定/)
  await assert.rejects(generate({ base: 0 }), /更新/)
  for (const changes of [
    { width: 1536, height: 1024 },
    { steps: 29 },
    { samples: 2 },
    { references: [] },
    { source: null },
    { token: key },
    { request: 'fake' },
    { prompt: '' },
    { width: 711 },
    { mask: null },
    { action: 'upscale' }
  ])
    await assert.rejects(generate({ base: 1, changes }))
  const file = db.upload('A', 'cover', png())
  await save({ source: file.id }, 1)
  await assert.rejects(generate({ base: 2 }), /发送图片/)
  await save({ references: [{ type: 'character', image: file.id }] }, 2)
  await assert.rejects(generate({ base: 3 }), /发送图片/)
  await save({ samples: 2 }, 3, ['rendering'])
  await assert.rejects(generate({ base: 4 }), /锁定/)
  assert.equal(calls.length, 0)
})
test('额度、订阅和余额接口异常均不触发图片提交，V4.5 无需 V5 用量', async (t) => {
  let reply
  const { enable, save, generate, calls } = await harness(t, async (url) =>
    url.endsWith('subscription') ? reply : respond()
  )
  await save()
  await enable()
  for (reply of [
    customer({ active: false }),
    customer({ tier: 2 }),
    customer({ usage: null }),
    customer({ usage: { percent: 0, isNegative: false } }),
    customer({ usage: { percent: 78, isNegative: true } }),
    new Response('unknown'),
    new Response('secret', { status: 401 })
  ]) {
    await assert.rejects(generate(), /Opus|用量|401/)
  }
  assert.equal(calls.filter((c) => c.init.method === 'POST').length, 0)
  reply = customer({ usage: null })
  const result = await generate({ base: 1, changes: { model: 'nai-diffusion-4-5-full' } })
  assert.equal(result.status, 'success')
  assert.equal(calls.filter((c) => c.init.method === 'POST').length, 1)
})

test('检查额度期间可撤销权限、中止对话或修改画稿，均不产生计费请求', async (t) => {
  let gate, entered
  const { enable, save, generate, calls, db } = await harness(t, async () => {
    entered.resolve()
    await gate.promise
    return customer()
  })
  await save()
  await enable()
  for (const action of ['abort', 'disable', 'stop', 'revision']) {
    gate = Promise.withResolvers()
    entered = Promise.withResolvers()
    const ctx = exec('nai_generate')
    const promise = generate(draw, ctx)
    await entered.promise
    if (action === 'abort') ctx.cancel.abort()
    if (action === 'disable') {
      await enable(false)
      await enable()
    }
    if (action === 'stop') ctx.events.push({ type: 'turn/end' })
    if (action === 'revision') await save({ seed: 200 }, 1)
    gate.resolve()
    await assert.rejects(promise, /abort|变更|更新/i)
  }
  assert.equal(calls.length, 4)
  assert.equal(
    calls.every((c) => c.url.endsWith('subscription')),
    true
  )
  assert.equal(db.history('A').length, 0)
})
test('并行工具调用只提交一次，提交后即使会话中止也保留真实回执', async (t) => {
  const pending = Promise.withResolvers()
  const submitted = Promise.withResolvers()
  const { enable, save, generate, calls, db } = await harness(t, async (url) => {
    if (url.endsWith('subscription')) return customer()
    submitted.resolve()
    await pending.promise
    return respond()
  })
  await save()
  await enable()
  const message = fresh()
  const ctx = exec('nai_generate', message)
  const first = generate(draw, ctx)
  const duplicate = generate(draw, exec('nai_generate', message))
  await submitted.promise
  const status = await Promise.race([first, duplicate])
  assert.equal(status.reused, true)
  assert.equal(status.status, 'running')
  ctx.cancel.abort()
  await save({ title: '继续编辑' }, 1)
  pending.resolve()
  const result = await first
  assert.equal(result.status, 'success')
  assert.equal(result.job, status.job)
  assert.equal(db.desk('A').draft.title, '继续编辑')
  assert.equal(db.gallery('A').length, 1)
  assert.equal(calls.filter((c) => c.init.method === 'POST').length, 1)
})
test('拒绝、断流和未知结果都消耗本条授权，不能自动重试', async (t) => {
  let status = 429
  const { enable, generate, calls, save, call, db } = await harness(t, async (url) => {
    if (url.endsWith('subscription')) return customer()
    if (status === 0) throw Error('connection lost')
    return new Response('secret response', { status })
  })
  await save()
  await enable()
  for (status of [429, 0]) {
    const message = fresh()
    const result = await generate(draw, exec('nai_generate', message))
    assert.equal(result.status, status ? 'failed' : 'unknown')
    assert.equal(result.image, undefined)
    assert.doesNotMatch(result.message, /secret|lost/)
    assert.deepEqual(await generate(draw, exec('nai_generate', message)), { ...result, reused: true })
    if (!status) {
      await assert.rejects(generate(), /未知/)
      await call({ op: 'acknowledge', id: result.job })
      assert.equal((await generate(draw, exec('nai_generate', message))).reused, true)
    }
  }
  assert.equal(db.history('A').length, 2)
  assert.equal(calls.filter((c) => c.init.method === 'POST').length, 2)
})
test('直出凭证不落盘，消息与历史成图的对应关系在重启后仍可识别', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nai-direct-'))
  const dispose = []
  try {
    const file = join(home, 'qa.db')
    const managed = { after: (fn) => dispose.push(fn) }
    const one = await harness(managed, http, { file })
    await one.save()
    await one.enable()
    const message = fresh()
    const result = await one.generate(draw, exec('nai_generate', message))
    await dispose.pop()()
    const two = await harness(managed, http, { file })
    assert.equal((await two.call({ op: 'state' })).direct, false)
    assert.equal(two.db.chatJob('A', message.data.id).id, result.job)
    assert.equal(two.db.chatJob('B', message.data.id), undefined)
    assert.equal(two.db.history('A')[0].direct, true)
    await two.enable()
    const replay = await two.generate(draw, exec('nai_generate', fresh('画一张海', message.data.id)))
    assert.equal(replay.reused, true)
    assert.equal(two.calls.length, 0)
  } finally {
    for (const close of dispose) await close()
    rmSync(home, { force: true, recursive: true, maxRetries: 5 })
  }
})
