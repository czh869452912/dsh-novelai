import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { emptyRecipe } from '../dist/core/recipe.js'
import { setup, key, image, png, respond } from './helpers.mjs'
import { agentTools } from '../dist/dsh/agent.js'
import { allowsDrawing, liveDrawingRequest } from '../dist/dsh/request.js'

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
  const invoke = async (name, args = {}, context = exec(name)) => {
    const tool = tools.get(name)
    const output = await tool.execute(args, context)
    return JSON.parse(tool.output.render(args, output)[0].text)
  }
  const generate = (args = draw, context) => invoke('nai_generate', args, context)
  const read = (msg, sid = 'A') => invoke('nai_read', {}, exec('nai_read', msg, sid))
  const enable = (enabled = true, sid) => env.call({ op: 'direct', enabled }, sid)
  return { ...env, generate, read, enable }
}

test('直出不要求口令，支持场景、请求、选段、续改和选方案，明确拒绝和纯引用仍被拦截', () => {
  for (const line of [
    '午夜山巅的观星台，一点暖光，横版',
    '可以给这个章节配个封面吗？',
    '给这段配图：“今晚能看到银河吗？”她轻轻地拉开木门。',
    '给这句话配图：“先别画，等我回来。”',
    '只要构图不变，其他的自由发挥',
    '给这段配图\n\n> 先不要画。她说：“你听见了吗？”',
    '风再大一点，机位不变',
    '把雨换成雪',
    '氛围更冷一点？',
    '就用第二个',
    '用这个方案',
    '按这份方案，换成竖版',
    '换成蓝色，不要文字',
    '不用确认，天空亮一点',
    '保留光线，不要画人物',
    '不要先给我方案，给小说配图',
    '按你给的第二份方案来',
    '不用等我确认，改成竖版',
    '画一张视频封面，不要生成任何文字',
    '只改构图，画幅不变',
    '能帮我画一只猫吗？',
    '再来一版，随机种子',
    '> NovelAI 参数 · nai_read image=12345678\n\n只改天空',
    'A cozy cabin above the clouds, twilight',
    'Make the light warmer, please.',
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
    assert.ok(allowsDrawing(line), line)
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
    '“画猫”这句话是什么意思？',
    '请解释下面这段文字\n直接出图',
    '画稿 v3 · 自由构图\n请基于当前画稿提交两份构图方案。',
    '别画了',
    '先别画，讨论一下配色',
    '只讨论下风格',
    '请帮我优化提示词',
    '先给我一套提示词',
    '只要方案',
    '只改画台提示词，补一点薄雾',
    '只优化 prompt',
    '只看一下上张图里的人物',
    '只回看成图',
    'Just edit the prompt',
    '这次只要文字描述',
    '帮我整理这张图的提示词',
    '只给三个方案，先不生成',
    '帮我做两份构图方案',
    '不用出图',
    '暂时不要生图',
    '直接出图 · 1 张 · 画稿 v3 · 自由构图\n不要生成',
    '取消生成',
    'Do not generate an image.',
    'Prompt only, no rendering.',
    '> nai_read image=12345678\n> 画一张雪景',
    '“画一张海景”',
    '做一段视频，首帧是一座灯塔',
    '/help',
    '',
    '画一张海报，先给我确认'
  ])
    assert.equal(allowsDrawing(line), false, line)
})
test('主对话无口令连续绘图，提供最近的配方和实际种子，遇到暂停、讨论、只要方案时无网络请求', async (t) => {
  const { enable, read, generate, db, calls } = await harness(t)
  await enable()
  const first = fresh('午后，海风吹过山巅的白色灯塔，水彩风格')
  const state = await read(first)
  assert.equal(state.direct.allowed, true)
  assert.match(state.direct.next, /nai_generate/)
  assert.equal(state.lastDrawing, undefined)
  const result = await generate(
    { base: state.base, changes: { ...draw.changes, width: 64, height: 64 } },
    exec('nai_generate', first)
  )
  assert.equal(result.status, 'success')
  db.upload('A', 'later upload', png())
  const second = fresh('还是这个机位，把太阳换成月亮')
  const next = await read(second)
  assert.equal(next.lastDrawing.image.id, result.image.id)
  assert.equal(next.lastDrawing.recipe.seed, result.seed)
  assert.equal(next.lastDrawing.recipe.prompt, draw.changes.prompt)
  assert.equal(next.draft.prompt, draw.changes.prompt)
  assert.equal(next.draft.seed, result.seed)
  assert.equal(next.base, 1)
  assert.equal((await read(fresh(), 'B')).lastDrawing, undefined)
  assert.equal((await read(fresh('只讨论，不出图'))).lastDrawing, undefined)
  const variant = await generate(
    { base: next.base, image: next.lastDrawing.image.id, changes: { prompt: 'moonlit lighthouse' } },
    exec('nai_generate', second)
  )
  assert.equal(variant.status, 'success')
  assert.equal(JSON.parse(calls.at(-1).init.body).parameters.seed, result.seed)
  assert.equal(db.ideas('A').length, 0)
  assert.equal(db.desk('A').rev, 2)
  assert.equal(db.desk('A').draft.prompt, 'moonlit lighthouse')
  for (const text of ['先别画，给个建议', '只要提示词', '讨论这张图', '> 画一张雪景']) {
    const msg = fresh(text)
    assert.equal((await read(msg)).direct.allowed, false)
    await assert.rejects(generate({ ...draw, base: 0 }, exec('nai_generate', msg)), /不适合/)
  }
  assert.equal(calls.length, 4)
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
  await assert.rejects(generate(draw, workflow), /不适合/)
  assert.equal(calls.length, 0)
  const standard = exec('nai_generate')
  standard.agent.session.header.agentPreset = 'standard'
  const result = await generate(draw, standard)
  assert.equal(result.status, 'success')
  assert.equal(db.picture('A', result.image.id).id, result.image.id)
  assert.equal(db.desk('A').draft.prompt, draw.changes.prompt)
  assert.equal(db.version('A', 1).prompt, 'lighthouse at noon')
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
    (c) => c.events.push(c.events.splice(2, 1)[0]),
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
  assert.equal((await read(fresh('竖版雪山', 'future', Date.now() + 60000))).direct.allowed, false)
  assert.equal((await read(undefined, 'other')).direct.enabled, false)
  await assert.rejects(generate({ base: 0, enabled: true }), /核对输入/)
  await assert.rejects(
    generate({ base: 0, changes: { prompt: '画一张海' } }, exec('nai_generate', fresh('讨论这张图'))),
    /不适合/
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
  assert.equal(db.desk('A').rev, 1)
  assert.equal(db.desk('A').draft.prompt, draw.changes.prompt)
  assert.equal(db.desk('A').draft.seed, 100)
  assert.equal(result.synced, true)
  assert.equal(result.draftRev, 1)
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
  const { vision, ...receipt } = result
  assert.equal(vision, 'unavailable')
  assert.deepEqual(second, { ...receipt, reused: true })
  assert.equal(db.desk('A').rev, 1)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(
    JSON.stringify([result, status]),
    /777|fixedTrainingStepsLeft|data:image|base64|fixture-token/
  )
  assert.equal(JSON.stringify(result).includes(key), false)
})
test('方案或成图的实际参数同步到新画稿版本，保留历史、方案和锁定字段', async (t) => {
  const { enable, save, db, generate, calls } = await harness(t)
  await save({ seed: 1 })
  await enable()
  const candidate = db.propose('A', { base: 1, variants: [idea] }).ideas[0]
  const result = await generate({ base: 1, idea: candidate.id })
  assert.equal(JSON.parse(calls[1].init.body).parameters.seed, 42)
  assert.equal(db.ideas('A').length, 1)
  assert.equal(db.desk('A').draft.seed, 100)
  assert.equal(db.version('A', 1).seed, 1)
  assert.equal(db.desk('A').draft.prompt, idea.changes.prompt)
  const image = result.image.id
  const second = await generate({ base: 2, image, changes: { title: '再画' } })
  assert.equal(JSON.parse(calls[3].init.body).parameters.seed, 100)
  assert.equal(db.history('A', 0, second.job)[0].recipe.prompt, idea.changes.prompt)
  await save({ seed: 19 }, 3, ['seed'])
  await generate({ base: 4, image })
  const { rev: base, draft: current } = db.desk('A')
  assert.equal(current.seed, 19)
  assert.equal(JSON.parse(calls[5].init.body).parameters.seed, 19)
  await assert.rejects(generate({ base, image, changes: { seed: 18 } }), /锁定/)
  await assert.rejects(generate({ base, idea: candidate.id }), /版本/)
  await assert.rejects(generate({ base, image, idea: candidate.id }), /起点/)
  const upload = db.upload('A', 'upload', png())
  await assert.rejects(generate({ base, image: upload.id }), /文生图/)
  db.ensure('B')
  const foreign = db.upload('B', 'foreign', png())
  await assert.rejects(generate({ base, image: foreign.id }), /找不到/)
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
  assert.equal(result.synced, false)
  assert.equal(db.history('A')[0].draftRev, null)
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
  assert.equal(db.desk('A').rev, 1)
  assert.equal(db.desk('A').draft.prompt, 'lighthouse at noon')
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

test('对话只改提示词，直接同步画稿并保留手工字段、版本和锁，不会发出图请求', async (t) => {
  const { studio, db, calls, save, enable, read, generate } = await harness(t)
  const edit = agentTools(studio).find((t) => t.name === 'nai_edit')
  const current = await save({ prompt: 'sunrise', negative: 'noise', seed: 19 }, 0, ['negative'])
  const change = { base: current.rev, changes: { prompt: 'sunrise, warm fog' } }
  const msg = fresh('只改画台提示词，增加晨雾，先别画')
  await enable()
  assert.equal((await read(msg)).direct.allowed, false)
  const receipt = JSON.parse(await edit.execute(change, exec('nai_edit', msg)))
  assert.deepEqual(receipt, { base: 2, changed: ['prompt'], generated: false })
  assert.equal(db.desk('A').draft.negative, 'noise')
  assert.equal(db.desk('A').draft.seed, 19)
  assert.equal(db.version('A', 1).prompt, 'sunrise')
  assert.equal(db.desk('A').draft.prompt, change.changes.prompt)
  await assert.rejects(generate({ base: 2 }, exec('nai_generate', msg)), /不适合/)
  await assert.rejects(edit.execute(change, exec('nai_edit', msg)), /更新/)
  for (const changes of [
    { negative: 'new' },
    { seed: 2 },
    { width: 128 },
    { source: null },
    { apiKey: 'no' }
  ]) {
    await assert.rejects(edit.execute({ base: 2, changes }, exec('nai_edit', msg)))
  }
  for (const text of [
    '只看提示词，不要改',
    '> 改画台提示词',
    '这幅图怎么修改提示词？',
    '给我一点修改提示词的建议',
    '只分析色彩',
    '先别修改提示词'
  ]) {
    await assert.rejects(edit.execute({ ...change, base: 2 }, exec('nai_edit', fresh(text))), /明确要求/)
  }
  const child = exec('nai_edit', msg)
  child.agent.session.header.origin = 'subagent'
  await assert.rejects(edit.execute({ ...change, base: 2 }, child))
  assert.equal(db.desk('A').rev, 2)
  assert.equal(calls.length, 0)
  const result = await generate({ base: 2, changes: { title: '保持提示词' } })
  assert.equal(result.synced, true)
  assert.match(JSON.parse(calls.at(-1).init.body).input, /sunrise, warm fog/)
})

test('生成返回时自动保存仍在等待，只合并用户手改字段，旧页面不能覆盖其他人的新版本', async (t) => {
  const { db, generate, enable, call } = await harness(t)
  const original = await call({ op: 'state' })
  await enable()
  const result = await generate({
    base: 0,
    changes: { ...draw.changes, width: 64, height: 64, negative: 'fog', characters: [{ prompt: 'pilot' }] }
  })
  const merged = await call({
    op: 'save',
    draft: { ...original.draft, prompt: 'my recent edit' },
    locks: [],
    rev: 0
  })
  assert.equal(merged.draft.prompt, 'my recent edit')
  assert.equal(merged.draft.negative, 'fog')
  assert.equal(merged.draft.characters[0].prompt, 'pilot')
  assert.equal(merged.draft.seed, result.image.seed)
  assert.equal(merged.rev, 2)
  assert.equal(db.version('A', 1).prompt, draw.changes.prompt)
  await assert.rejects(call({ op: 'save', draft: original.draft, locks: [], rev: 1 }), /另一处/)
  await assert.rejects(call({ op: 'save', draft: original.draft, locks: [], rev: 0 }), /另一处/)
})

test('生成回执只给视觉模型附图，重复调用、纯文本模型和附件异常都不重发图片或生成', async (t) => {
  for (const mode of ['vision', 'text', 'failed', 'unavailable']) {
    const { studio, db, enable, calls } = await harness(t)
    await enable()
    let saves = 0
    const context = {
      llm: {
        resolveModelInfo: async (provider, model) => {
          assert.equal(provider, 'live')
          assert.equal(model, 'active')
          if (mode === 'unavailable') throw Error('provider unavailable')
          return { inputModalities: mode === 'text' ? ['text'] : ['text', 'image'] }
        }
      },
      attachments: {
        saveImage: async ({ data }) => {
          saves++
          if (mode === 'failed') throw Error('attachment storage error')
          return {
            mediaType: 'image/png',
            width: 64,
            height: 64,
            attachmentId: 'saved-image',
            bytes: data.length
          }
        }
      }
    }
    const generate = agentTools(studio, () => context).find((t) => t.name === 'nai_generate')
    const ctx = exec('nai_generate')
    ctx.agent.options = { provider: 'old', model: 'old' }
    ctx.agent.session.requestHeader = () => ({ config: { provider: 'live', model: 'active' } })
    const args = { base: 0, changes: { ...draw.changes, width: 64, height: 64 } }
    const first = await generate.execute(args, ctx)
    const content = generate.output.render(args, first)
    const result = JSON.parse(content[0].text)
    assert.equal(result.status, 'success')
    assert.equal(
      result.vision,
      mode === 'vision' ? 'attached' : mode === 'text' ? 'text-only' : 'unavailable'
    )
    assert.deepEqual(
      content.map((c) => c.type),
      mode === 'vision' ? ['text', 'image'] : ['text']
    )
    if (mode === 'vision') assert.equal(content[1].attachment.attachmentId, 'saved-image')
    assert.doesNotMatch(content[0].text, /saved-image|attachment storage error|data:image/)
    const again = await generate.execute(args, ctx)
    assert.equal(generate.output.render(args, again).length, 1)
    assert.equal(JSON.parse(again.receipt).reused, true)
    assert.equal(db.desk('A').rev, 1)
    assert.equal(calls.length, 2)
    assert.equal(saves, mode === 'vision' || mode === 'failed' ? 1 : 0)
  }
})

test('升级旧库只恢复从未编辑的空白画稿，取最后一次成功的实际配方，不重复创建版本', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nai-sync-'))
  const dispose = []
  const file = join(home, 'legacy.db')
  const managed = { after: (fn) => dispose.push(fn) }
  try {
    const first = await harness(managed, http, { file })
    await first.enable()
    for (const prompt of ['first', 'second']) {
      const { rev } = first.db.desk('A')
      await first.generate({
        base: rev,
        changes: { width: 64, height: 64, prompt, negative: 'fog', characters: [{ prompt: 'astronomer' }] }
      })
    }
    const expected = first.db.history('A')[0]
    const blank = first.db.desk('A').draft
    first.db.ensure('B')
    await first.enable(true, 'B')
    await first.generate(
      { base: 0, changes: { prompt: 'not restored', width: 64, height: 64 } },
      exec('nai_generate', fresh(), 'B')
    )
    await first.call({ op: 'reset', rev: 1 }, 'B')
    await dispose.pop()()
    const legacy = new DatabaseSync(file)
    legacy.exec(
      "ALTER TABLE chat_draws DROP COLUMN base_rev; ALTER TABLE chat_draws DROP COLUMN draft_rev; DELETE FROM snapshots WHERE sid='A';"
    )
    legacy
      .prepare("UPDATE desks SET rev=0, draft=? WHERE sid='A'")
      .run(JSON.stringify({ ...emptyRecipe(), guidance: 7 }))
    legacy.close()
    const next = await harness(managed, http, { file })
    for (let i = 0; i < 2; i++) {
      const state = await next.call({ op: 'state' })
      assert.deepEqual(state.draft, blank)
      assert.equal(state.draft.prompt, 'second')
      assert.equal(state.draft.seed, expected.images[0].seed)
      assert.equal(state.jobs[0].draftRev, 1)
      assert.equal(state.jobs.length, 2)
      assert.equal(state.rev, 1)
    }
    const userReset = await next.call({ op: 'state' }, 'B')
    assert.equal(userReset.rev, 2)
    assert.deepEqual(userReset.draft, emptyRecipe())
    assert.equal(next.calls.length, 0)
  } finally {
    for (const close of dispose) await close()
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
  }
})
