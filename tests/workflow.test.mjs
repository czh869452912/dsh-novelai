import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setup, draft, respond, image, png, key } from './helpers.mjs'
import { agentTools, readForAgent } from '../dist/dsh/agent.js'
import { Library } from '../dist/server/library.js'
import { Studio } from '../dist/server/service.js'

const choice = (changes = { prompt: 'blue' }) => ({ title: '蓝调', reason: '加强蓝色与金色的对比', changes })
const execution = { agent: { session: { id: 'A' } }, signal: new AbortController().signal }
test('普通会话只查询画台不会建稿，不跨会话读取或提交', async (t) => {
  const { db, studio, call, calls, save } = await setup(t)
  await save({ prompt: 'private prompt in A' })
  const [read] = agentTools(studio)
  const ctx = { ...execution, agent: { session: { id: 'B', header: { agentPreset: 'video' } } } }
  assert.equal(await call({ op: 'hasDesk' }, 'B'), false)
  assert.equal(db.stamp('B'), -1)
  const initial = JSON.parse((await read.execute({}, ctx)).state)
  assert.equal(await call({ op: 'hasDesk' }, 'B'), true)
  assert.equal(initial.direct.allowed, false)
  assert.equal(initial.draft.prompt, '')
  assert.equal(initial.base, 0)
  await assert.rejects(read.execute({ session: 'A' }, ctx))
  assert.equal(calls.length, 0)
})
test('DSH 会话工具支持直出，提案仍保留分项审阅与锁定', async (t) => {
  const { db, studio, call, save, calls } = await setup(t)
  await save({}, 0, ['seed'])
  const tools = agentTools(studio)
  assert.deepEqual(
    tools.map((t) => t.name),
    ['nai_read', 'nai_propose', 'nai_edit', 'nai_generate', 'nai_tags']
  )
  const [read, propose] = tools
  const current = JSON.parse((await read.execute({}, execution)).state)
  assert.equal(current.base, 1)
  assert.deepEqual(current.locked, ['seed', 'extraNoiseSeed'])
  assert.ok(!JSON.stringify(current).includes(key))
  await assert.rejects(
    propose.execute({ base: 1, variants: [choice(), choice({ seed: 11 })] }, execution),
    /锁定/
  )
  assert.equal(db.ideas('A').length, 0)
  await assert.rejects(propose.execute({ base: 0, variants: [choice()] }, execution), /更新/)
  await assert.rejects(propose.execute({ base: 1, variants: [choice({ apiKey: 'secret' })] }, execution))
  const result = JSON.parse(
    await propose.execute(
      { base: 1, variants: [choice({ prompt: 'night', negative: 'sun' }), choice({ prompt: 'warm sun' })] },
      execution
    )
  )
  assert.equal(db.desk('A').draft.prompt, draft().prompt)
  assert.equal(result.ideas.length, 2)
  await call({ op: 'review', rev: 1, id: result.ideas[0].id, keys: ['prompt'] })
  assert.equal(db.desk('A').draft.prompt, 'night')
  assert.equal(db.desk('A').draft.negative, '')
  await assert.rejects(call({ op: 'review', rev: 2, id: result.ideas[1].id, keys: ['prompt'] }), /提案后修改/)
  assert.equal(calls.length, 0)
})
test('提案合并保留作者无关修改，新锁阻止旧提案', async (t) => {
  const { db, call, save } = await setup(t)
  await save()
  const [p, q] = db.propose('A', { base: 1, variants: [choice(), choice({ seed: 31 })] }).ideas
  await save({ steps: 15 }, 1, ['seed'])
  await assert.rejects(call({ op: 'review', rev: 2, id: q.id, keys: ['seed'] }), /锁定/)
  const merged = await call({ op: 'review', rev: 2, id: p.id, keys: ['prompt'] })
  assert.equal(merged.draft.steps, 15)
  assert.equal(merged.draft.prompt, 'blue')
  await assert.rejects(save({ steps: 10 }, 2), /更新/)
  assert.equal((await call({ op: 'versions' })).length, 3)
  assert.equal((await call({ op: 'version', rev: 1 })).prompt, draft().prompt)
})
test('凭据只在内存，工具和其他会话都不能取走图片或回执', async (t) => {
  const { call, save, db } = await setup(t, undefined, { token: '' })
  await save()
  const state = await call({ op: 'connect', token: key })
  assert.equal(state.configured, true)
  assert.ok(!JSON.stringify(state).includes(key))
  const pic = await call({ op: 'upload', name: 'sample', data: image().image })
  const other = await call({ op: 'state' }, 'B')
  assert.equal(other.configured, false)
  assert.equal(other.uploads.length, 0)
  await assert.rejects(call({ op: 'image', id: pic.id }, 'B'), /无法读取/)
  await assert.rejects(
    call({ op: 'save', rev: 0, locks: [], draft: draft({ source: pic.id }) }, 'B'),
    /找不到/
  )
  assert.throws(() => readForAgent(db, 'B', { image: pic.id }))
  await assert.rejects(call({ op: 'preview', rev: 1, url: 'https://invalid.invalid/' }))
  assert.equal((await call({ op: 'connect', token: '' })).configured, false)
})
test('预览无网络，过期版本、跨会话、旧凭据与重复确认拒绝，单次提交', async (t) => {
  let finish
  const { call, studio, save, preview, confirm, calls } = await setup(
    t,
    () => new Promise((r) => (finish = r))
  )
  await save()
  const first = await preview()
  assert.equal(calls.length, 0)
  await save({ prompt: 'harbor' }, 1)
  await assert.rejects(confirm(first.ticket), /更新/)
  const second = await preview(2)
  await call({ op: 'connect', token: 'second-key' })
  await assert.rejects(confirm(second.ticket), /过期/)
  const third = await preview(2)
  await assert.rejects(call({ op: 'confirm', ticket: third.ticket }, 'B'))
  assert.equal((await confirm(third.ticket)).jobs[0].status, 'running')
  await assert.rejects(confirm(third.ticket))
  await assert.rejects(confirm((await preview(2)).ticket), /正在处理/)
  await save({ prompt: 'next' }, 2)
  finish(respond())
  await studio.settle()
  const result = await call({ op: 'state' })
  assert.equal(result.jobs[0].status, 'success')
  assert.equal(result.jobs[0].recipe.prompt, 'harbor')
  assert.equal(result.draft.prompt, 'next')
  assert.equal(result.jobs[0].images[0].seed, 100)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://image.novelai.net/ai/generate-image')
  const { init } = calls[0]
  assert.equal(init.headers.Authorization, 'Bearer second-key')
  assert.equal(init.redirect, 'error')
  assert.equal(JSON.parse(init.body).parameters.seed, third.seed)
  assert.equal(JSON.parse(init.body).input, third.prompt)
})
test('无令牌可预览和匿名查标签，生成被拦截', async (t) => {
  const { save, preview, confirm, calls, call } = await setup(
    t,
    async () => new Response(JSON.stringify({ tags: [{ tag: 'sky' }] })),
    { token: '' }
  )
  await save()
  await assert.rejects(confirm((await preview()).ticket), /连接/)
  assert.equal(calls.length, 0)
  assert.deepEqual(await call({ op: 'suggest', model: draft().model, prompt: 'sky' }), ['sky'])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.headers.Authorization, undefined)
})
test('仅手动核对余额，临时测试不会替换凭据，订阅原文不进入状态和对话', async (t) => {
  const { call, db, calls } = await setup(
    t,
    async (url, init) => {
      assert.equal(url, 'https://image.novelai.net/user/subscription')
      assert.equal(init.body, undefined)
      assert.equal(init.redirect, 'error')
      return Response.json({
        active: true,
        paymentProcessorData: 'PRIVATE',
        trainingStepsLeft: { fixedTrainingStepsLeft: 215, purchasedTrainingSteps: 81 }
      })
    },
    { token: '' }
  )
  await assert.rejects(call({ op: 'balance' }), /令牌/)
  assert.equal(calls.length, 0)
  const data = await call({ op: 'balance', token: key })
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ' + key)
  assert.equal(data.fixed + data.purchased, 296)
  assert.deepEqual(Object.keys(data).sort(), ['active', 'fetchedAt', 'fixed', 'purchased', 'tier', 'usage'])
  assert.equal(data.tier, null)
  assert.equal(data.usage, null)
  const state = await call({ op: 'state' })
  assert.equal(state.configured, false)
  assert.ok(!JSON.stringify(state).includes('PRIVATE'))
  assert.ok(!JSON.stringify(readForAgent(db, 'A', {})).includes('purchased'))
  assert.equal(calls.length, 1)
})
test('多图部分成功仅记录实际接收的回执，不自动补图，可引用实际种子', async (t) => {
  const { save, submit, calls, db } = await setup(t)
  await save({ samples: 3 })
  const job = await submit()
  assert.equal(job.status, 'partial')
  assert.equal(calls.length, 1)
  assert.equal(job.images.length, 1)
  assert.equal(readForAgent(db, 'A', { image: job.images[0].id }).selected.recipe.seed, 100)
})
test('上传、图生图、黑白蒙版重绘、超分均只发当前需要的内容', async (t) => {
  const { call, save, submit, calls } = await setup(t, async (url) =>
    url.endsWith('upscale') ? respond([image(0, 128, 128)]) : respond()
  )
  const upload = (mask = false, c = 127) =>
    call({ op: 'upload', mask, data: png(64, 64, c).toString('base64'), name: 'image' })
  const base = await upload(),
    ref = await upload(false, 90)
  await assert.rejects(upload(true, 0), /蒙版为空/)
  const mask = await upload(true)
  await save({ source: base.id, references: [{ image: ref.id, type: 'style' }] })
  await submit()
  const one = JSON.parse(calls[0].init.body)
  assert.equal(one.action, 'img2img')
  assert.equal(one.parameters.director_reference_images.length, 1)
  await save({ source: base.id, mask: mask.id }, 1)
  const result = await submit(2)
  const two = JSON.parse(calls[1].init.body)
  assert.equal(two.action, 'infill')
  assert.ok(two.parameters.mask)
  assert.equal(two.parameters.director_reference_images, undefined)
  const enlarged = await submit(2, result.images[0].id)
  assert.equal(enlarged.images[0].width, 128)
  assert.equal(calls[2].url, 'https://image.novelai.net/ai/upscale')
  assert.deepEqual(Object.keys(JSON.parse(calls[2].init.body)).sort(), [
    'declared_blur_sigma',
    'image',
    'model'
  ])
})
test('网络异常置为未知，须核对后才可新建请求，不重试', async (t) => {
  const { save, submit, call, preview, confirm, calls } = await setup(t, async () => {
    throw Error(key)
  })
  await save()
  const job = await submit()
  assert.equal(job.status, 'unknown')
  assert.ok(!job.message.includes(key))
  await assert.rejects(confirm((await preview()).ticket), /核对/)
  assert.equal(calls.length, 1)
  await call({ op: 'acknowledge', id: job.id })
  await submit()
  assert.equal(calls.length, 2)
})
test('异常回执保留，恢复操作始终离线，错误正文不进入界面', async (t) => {
  const { save, submit, call, calls } = await setup(t, async () => new Response(key))
  await save()
  const job = await submit()
  assert.equal(job.recoverable, true)
  assert.equal(job.status, 'unknown')
  assert.ok(!JSON.stringify(job).includes(key))
  await assert.rejects(call({ op: 'recover', id: job.id }), /本地回执/)
  assert.equal(calls.length, 1)
})
test('401、429、500 有区分，不泄露服务商正文', async (t) => {
  for (const status of [401, 429, 500]) {
    const { save, submit, calls } = await setup(t, async () => new Response(key, { status }))
    await save()
    const job = await submit()
    assert.equal(job.status, status === 500 ? 'unknown' : 'failed')
    assert.ok(!job.message.includes(key))
    assert.equal(calls.length, 1)
  }
})
test('宿主中断后仍能找回草稿和回执，只在本地恢复一次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nai-studio-'))
  try {
    const path = join(dir, 'local.db')
    const first = new Library(path)
    first.ensure('A')
    first.save('A', 0, draft(), ['characters'])
    const job = {
      id: 'deadbeef10',
      action: 'generate',
      created: Date.now() - 310000,
      recipe: draft({ seed: 20 })
    }
    first.begin('A', job, 1)
    first.storeReceipt('A', job.id, Buffer.from(JSON.stringify({ images: [image()] })))
    first.close()
    const studio = new Studio(
      new Library(path),
      {
        generate() {
          assert.fail('恢复时不许生成')
        }
      },
      ''
    )
    try {
      const state = await studio.dispatch('A', { op: 'state' })
      assert.equal(state.jobs[0].status, 'unknown')
      assert.deepEqual(state.locks, ['characters'])
      const recovered = await studio.dispatch('A', { op: 'recover', id: job.id })
      assert.equal(recovered.jobs[0].images.length, 1)
      assert.equal(recovered.jobs[0].status, 'success')
      await assert.rejects(studio.dispatch('A', { op: 'recover', id: job.id }))
    } finally {
      await studio.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
