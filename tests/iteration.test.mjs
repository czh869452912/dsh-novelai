import test from 'node:test'
import assert from 'node:assert/strict'
import { join, relative, resolve, isAbsolute } from 'node:path'
import { setup, png, respond } from './helpers.mjs'
import { agentTools } from '../dist/dsh/agent.js'
import { saveTool } from '../dist/dsh/save.js'
import { visionTool } from '../dist/dsh/vision.js'
import { sheet } from '../dist/dsh/prompting.js'
import { allowsDrawing } from '../dist/dsh/request.js'
import { readPng } from '../dist/server/pixels.js'
import { emptyRecipe, issues, models, recipe } from '../dist/core/recipe.js'
import { buildRequest, freezeDraft, captions } from '../dist/core/protocol.js'

const ctx = (name, text = '再迭代下一版', id = 'A') => {
  const events = [
    { type: 'turn/start' },
    {
      type: 'user/message',
      time: Date.now(),
      surfaceOp: 'append',
      data: { id: crypto.randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text }] }
    },
    { type: 'tool/call', data: { name, callId: 'live' } }
  ]
  const session = {
    id,
    header: { cwd: resolve('workspace') },
    firstLiveSeq: 0,
    seq: events.length,
    readEvents: async () => events,
    requestHeader: () => ({ config: { model: 'test', provider: 'fixture' } })
  }
  return { agent: { session }, toolStep: {}, signal: new AbortController().signal, name, callId: 'live' }
}
async function samples(t) {
  let n = 0
  const env = await setup(t, async () =>
    respond([{ image: png(64, 64, ++n * 30).toString('base64'), index: 0, seed: n * 101 }])
  )
  const pictures = []
  for (let i = 0; i < 3; i++) {
    await env.save({ title: 'Version ' + (i + 1), prompt: 'tower ' + (i + 1) }, i)
    pictures.push((await env.submit(i + 1)).images[0])
  }
  const upload = env.db.upload('A', 'later', png())
  return { ...env, pictures, upload }
}
function visionContext() {
  const colors = []
  const services = {
    llm: { resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }) },
    attachments: {
      saveImage: async ({ data }) => {
        const { width, height, data: rgba } = readPng(data)
        colors.push(rgba[0])
        return { attachmentId: 'saved-' + rgba[0], bytes: data.length, width, height, mediaType: 'image/png' }
      }
    }
  }
  return { colors, services }
}

test('续改时自动提供本轮真实目标画面，保留已编辑画稿，历史顺序排除上传，比较附两张图', async (t) => {
  const { studio, call, save, pictures, upload, calls } = await samples(t)
  const { colors, services } = visionContext()
  const [read] = agentTools(studio, () => services)
  async function load(args = {}, text = '改成傍晚，机位不变') {
    const output = await read.execute(args, ctx('nai_read', text))
    const [state, ...images] = read.output.render(args, output)
    return { data: JSON.parse(state.text), images: images.map((v) => v.attachment.attachmentId) }
  }
  await call({ op: 'direct', enabled: true })
  await save({ prompt: 'hand edit' }, 3)
  const edit = await load()
  assert.equal(edit.data.draft.prompt, 'hand edit')
  assert.equal(edit.data.lastDrawing.matchesDraft, false)
  assert.deepEqual(edit.images, ['saved-90'])
  assert.deepEqual(
    edit.data.versions.map((v) => [v.back, v.version, v.image]),
    [
      [0, 3, pictures[2].id],
      [1, 2, pictures[1].id],
      [2, 1, pictures[0].id]
    ]
  )
  const past = await load({ back: 2, compare: pictures[1].id })
  assert.equal(past.data.selected.recipe.seed, 101)
  assert.deepEqual(past.images, ['saved-30', 'saved-60'])
  assert.deepEqual(
    past.data.review.map((v) => v.image),
    [pictures[0].id, pictures[1].id]
  )
  assert.deepEqual((await load({ image: pictures[0].id, compare: pictures[0].id })).images, ['saved-30'])
  assert.deepEqual((await load({ image: upload.id })).images, [])
  assert.equal((await load({ image: upload.id })).data.review[0].vision, 'share-required')
  assert.deepEqual((await load({ preview: false })).images, [])
  assert.deepEqual((await load({}, '只看参数，不用看图')).images, [])
  await call({ op: 'direct', enabled: false })
  assert.deepEqual((await load({}, '只改画台提示词，先别画')).images, ['saved-90'])
  assert.deepEqual(colors, [90, 30, 60, 30, 90])
  const look = visionTool(services, studio)
  assert.equal((await look.execute({ back: 1 }, ctx('nai_look'))).image, pictures[1].id)
  await assert.rejects(look.execute({ back: -1 }, ctx('nai_look')))
  await assert.rejects(look.execute({ back: 3 }, ctx('nai_look')))
  await assert.rejects(load({ back: 2, image: pictures[0].id }))
  await assert.rejects(read.execute({ image: pictures[0].id }, ctx('nai_read', '查看', 'B')))
  const other = await read.execute({ image: pictures[0].id }, { ...ctx('nai_read'), parent: {} })
  assert.equal(other.preview, undefined)
  services.llm.resolveModelInfo = async () => ({ inputModalities: ['text'] })
  const plain = await load({ back: 1 })
  assert.equal(plain.data.review[0].vision, 'text-only')
  assert.deepEqual(plain.images, [])
  assert.equal(calls.length, 3)
})

test('参考图技能默认布局经过正式协议，七个位置共享同一设定，轻度排除不抵消多视角', async (t) => {
  const { studio } = await setup(t)
  const [read] = agentTools(studio)
  const out = await read.execute({}, ctx('nai_read', '给信使做一张多视角参考图'))
  const state = JSON.parse(out.state)
  assert.equal(state.referenceSheet, sheet.content)
  assert.equal(
    JSON.parse((await read.execute({}, ctx('nai_read', '风景图'))).state).referenceSheet,
    undefined
  )
  const example = JSON.parse(sheet.content.split('```json')[1].split('```')[0])
  const d = freezeDraft({ ...state.draft, ...example }, 160)
  assert.deepEqual(issues(d), [])
  const { parameters: p, input } = buildRequest(d)
  assert.equal(state.draft.guidance, 5)
  assert.equal(p.scale, 4.5)
  assert.equal(p.steps, 23)
  assert.equal(p.v4_prompt.use_coords, true)
  assert.equal(p.v4_prompt.caption.char_captions.length, 7)
  assert.equal(new Set(p.v4_prompt.caption.char_captions.map((v) => JSON.stringify(v.centers))).size, 7)
  assert.deepEqual(
    p.v4_prompt.caption.char_captions.map((v) => v.centers[0]),
    example.characters.map(({ x, y }) => ({ x, y }))
  )
  assert.match(input, /multiple views/)
  assert.doesNotMatch(captions(d).negative, /multiple views/)
  assert.deepEqual(
    p.v4_prompt.caption.char_captions.map((c) => c.centers[0].x),
    [0.9, 0.1, 0.3, 0.5, 0.7, 0.7, 0.7]
  )
  assert.equal((JSON.stringify(p.v4_prompt.caption).match(/copper bob/g) || []).length, 1)
  assert.match(p.v4_prompt.caption.char_captions[0].char_caption, /copper bob/)
  assert.match(p.v4_negative_prompt.caption.char_captions[5].char_caption, /mannequin/)
  assert.ok(d.width * d.height <= 1048576)
  const count = (n, model = models[0]) =>
    issues(
      recipe.parse({
        ...emptyRecipe(),
        model,
        characters: Array.from({ length: n }, () => ({ prompt: 'vase' }))
      })
    )
  assert.equal(count(22).length, 0)
  assert.ok(count(23).some((e) => e.key === 'characters'))
  assert.ok(count(7, models[2]).some((e) => e.key === 'characters'))
})

test('已有成图定稿与导出不重复出图，新的绘图加交付仍可进行', () => {
  for (const text of [
    '我觉得上上版挺好，就用这个',
    '上一张保存到 assets/cat.png',
    '导出上上版',
    'save the last image as cover.png'
  ])
    assert.equal(allowsDrawing(text), false, text)
  for (const text of ['就用这个方案', '给我画一张海报，保存到 assets', '请出图并保存'])
    assert.equal(allowsDrawing(text), true, text)
})

test('原图写入 DSH 会话工作区，遵循本轮沙箱，禁止覆盖、越界、链接跳转、读取上传和跨会话', async (t) => {
  const { db, pictures, upload, calls } = await samples(t)
  const root = resolve('workspace-moved')
  const policy = { mode: 'workspace-write', workspaceRoot: root }
  const files = new Map()
  const services = {
    get: (key) => (key === 'sandboxPolicy' ? { resolve: () => policy } : undefined),
    fs: {
      sandboxMode: 'workspace-write',
      resolve: async (path, opts) =>
        path.startsWith('link') ? resolve(root, 'alternative.png') : resolve(opts?.cwd ?? root, path),
      processPath: (path) => path,
      contains: (parent, child) =>
        !relative(parent, child).startsWith('..') && !isAbsolute(relative(parent, child)),
      lstat: async (path, { cwd }) => (files.has(resolve(cwd, path)) ? { type: 'file' } : undefined),
      writeBytes: async (target, data, intent, signal, sandbox) => {
        assert.equal(intent.kind, 'createIfAbsent')
        assert.equal(signal.aborted, false)
        assert.equal(sandbox, policy)
        assert.equal(files.has(target), false)
        files.set(target, data)
      }
    }
  }
  const save = saveTool(services, db)
  const run = (args, exec = ctx('nai_save', '选用上上版，保存原图')) => save.execute(args, exec)
  const path = 'art/人物.png'
  const saved = JSON.parse(await run({ back: 2, path }))
  assert.equal(saved.image, pictures[0].id)
  assert.equal(saved.path, path)
  assert.deepEqual(files.get(join(root, path)), db.bytes('A', pictures[0].id))
  const second = JSON.parse(await run({ image: pictures[1].id, path: join(root, 'b.png') }))
  assert.equal(second.path, 'b.png')
  await assert.rejects(run({ path, back: 0 }), /已存在/)
  for (const dest of [
    '../other.png',
    '..\\other.png',
    'sub/../bad.png',
    'e.exe',
    'C:other.png',
    'f:mal.png',
    'aux.png',
    '.git/abc.png',
    'link/file.png',
    '\\\\server\\other\\test.png',
    resolve(root, '..', 'elsewhere.png')
  ])
    await assert.rejects(run({ path: dest, back: 1 }))
  await assert.rejects(run({ path: 'new.png', image: upload.id }), /生成/)
  await assert.rejects(run({ path: 'new.png', image: pictures[1].id, back: 0 }))
  await assert.rejects(run({ path: 'new.png', image: pictures[1].id }, ctx('nai_save', '保存', 'B')))
  await assert.rejects(run({ path: 'new.png', back: 0 }, { ...ctx('nai_save'), parent: {} }))
  policy.mode = 'read-only'
  await assert.rejects(run({ path: 'new.png', back: 0 }), /权限/)
  assert.equal(files.size, 2)
  assert.equal(calls.length, 3)
})
