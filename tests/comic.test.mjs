import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setup, image, png, respond, key } from './helpers.mjs'
import {
  newPage,
  newPanel,
  newLine,
  pageFrames,
  selectImage,
  comicRecipe,
  comicBook,
  uid,
  maxPanels,
  comicWarnings,
  maxComicVersions
} from '../dist/core/comic.js'
import { scriptPage } from '../dist/client/comic/pages.js'
import { captions } from '../dist/core/protocol.js'
import { agentTools, readForAgent } from '../dist/dsh/agent.js'
import { readComic, storyboardTool } from '../dist/dsh/storyboard.js'
import { Library } from '../dist/server/library.js'
import { Studio } from '../dist/server/service.js'

const enter = { op: 'workspace', mode: 'comic' },
  leave = { op: 'workspace', mode: 'general' }
const state = { op: 'state' }
const saveBook = (book, rev = 0) => ({ op: 'comicSave', rev, book })
const upload = { op: 'upload', name: '小屋', data: png().toString('base64') }
function bookFixture() {
  const page = newPage([newPanel('station'), newPanel('train'), newPanel('passenger'), newPanel('night')])
  page.title = '夜班车'
  page.style = 'ink, screentone'
  page.panels[1].lines = [newLine('到站了？', '甲'), newLine('还早。', '乙', 1)]
  const book = { pages: [page], cast: [] }
  const target = { page: page.id, panel: page.panels[1].id }
  return { book, page, target, preview: { op: 'comicPreview', ...target, rev: 1 } }
}
const echo = async (_, init) => {
  const p = JSON.parse(init.body).parameters
  return respond([image(0, p.width, p.height)])
}
function exec(name, text = '把这段拆成四格', time = Date.now()) {
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    {
      type: 'user/message',
      surfaceOp: 'append',
      time,
      data: { id: uid(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
    },
    { type: 'tool/call', data: { name, callId: 'tool', turn: 1, step: 1 } }
  ]
  const session = {
    id: 'A',
    header: { agentPreset: 'novelai' },
    firstLiveSeq: 0,
    seq: events.length,
    readEvents: async () => events
  }
  return { agent: { session }, signal: new AbortController().signal, name, callId: 'tool', toolStep: {} }
}

test('分镜文本保留台词顺序并校验行数，正负词核对不把对白当成标签', () => {
  const page = scriptPage('night｜月：出发？｜去车站。\n\n train|B: Okay')
  assert.equal(page.panels.length, 2)
  assert.deepEqual(
    page.panels[0].lines.map((l) => [l.speaker, l.text, l.style]),
    [
      ['月', '出发？', 'balloon'],
      ['', '去车站。', 'box']
    ]
  )
  assert.throws(() => scriptPage('a\n'.repeat(maxPanels + 1)), /一行一格/)
  assert.throws(() => scriptPage('a｜' + '水'.repeat(501)), /500/)
  assert.equal(comicWarnings('comic, text, Text: halftone, rain', 'rain, halftone', []).length, 0)
  assert.equal(comicWarnings('comic, screentone, text, no text', 'screentone, multiple views', []).length, 3)
})
test('漫画历史按会话隔离、有限保留，恢复为新版本且不触发请求', async (t) => {
  const { call, calls } = await setup(t)
  const { book, page } = bookFixture()
  await call(enter)
  const image = await call({ ...upload, comic: true })
  selectImage(page.panels[1], image.id)
  page.panels[1].picks[0].zoom = 160
  await call(saveBook(book))
  await call(saveBook({ cast: [], pages: [] }, 1))
  const list = { op: 'comicVersions' }
  assert.deepEqual(
    (await call(list)).map((v) => [v.rev, v.pages]),
    [
      [2, 0],
      [1, 1]
    ]
  )
  await call(enter, 'B')
  assert.deepEqual(await call(list, 'B'), [])
  await assert.rejects(call({ op: 'comicVersion', rev: 1 }, 'B'), /不存在/)
  const restore = { op: 'comicRestore', rev: 2, from: 1 }
  const restored = await call(restore)
  assert.equal(restored.comic.rev, 3)
  assert.deepEqual(restored.comic.book, book)
  await assert.rejects(call(restore), /另一处/)
  assert.equal((await call({ op: 'comicVersion', rev: 2 })).pages.length, 0)
  for (let rev = 3; rev <= maxComicVersions; rev++) await call(saveBook(book, rev))
  assert.equal((await call(list)).length, maxComicVersions)
  await assert.rejects(call({ op: 'comicVersion', rev: 1 }), /不存在/)
  await call(leave)
  await assert.rejects(call(list), /漫画/)
  assert.equal(calls.length, 0)
})

test('长篇先给目录，按页读稿只展开指定页的分镜和候选', async (t) => {
  const { db, call } = await setup(t)
  await call(enter)
  const pages = Array.from({ length: 4 }, (_, i) =>
    newPage(Array.from({ length: 4 }, () => newPanel(i + ' ' + 'x'.repeat(1800))))
  )
  await call(saveBook({ pages, cast: [] }))
  const menu = readComic(db, 'A')
  assert.equal(menu.pages.length, 0)
  assert.equal(menu.catalog.length, 4)
  assert.equal(menu.catalog[2].panels[1], pages[2].panels[1].id)
  const selected = readComic(db, 'A', 3)
  assert.equal(selected.pages.length, 1)
  assert.equal(selected.pages[0].panels[1].prompt, pages[2].panels[1].prompt)
  assert.throws(() => readComic(db, 'A', 0), /页码/)
})

test('漫画排版按读序镜像，1–8 格三种布局均在页内且不重叠', () => {
  for (let n = 1; n <= maxPanels; n++)
    for (const layout of ['story', 'grid', 'strip']) {
      const page = { ...newPage(Array.from({ length: n }, () => newPanel())), layout }
      const { width, height, frames } = pageFrames(page)
      const rtl = pageFrames({ ...page, direction: 'rtl' })
      assert.equal(frames.length, n)
      for (const [i, a] of frames.entries()) {
        assert.equal(width - a.x - a.width, rtl.frames[i].x)
        assert.ok(
          a.width > 0 &&
            a.height > 0 &&
            a.y > 0 &&
            a.x > 0 &&
            a.x + a.width < width &&
            a.y + a.height < height
        )
        for (const b of frames.slice(i + 1)) assert.ok(a.y + a.height <= b.y || a.x + a.width <= b.x)
      }
    }
})
test('逐格配方只含画面和本格角色，整页对白使用明确书写顺序，互不污染', () => {
  const { page, book, target } = bookFixture()
  const person = { id: uid(), name: '乙', appearance: 'short hair', outfit: 'red coat', negative: 'hat' }
  book.cast.push(person)
  page.panels[1].actors.push({ cast: person.id, pose: 'waving', outfit: 'blue coat', x: 25, y: 40 })
  page.direction = 'rtl'
  const local = comicRecipe(book, target),
    whole = comicRecipe(book, { page: page.id })
  assert.equal(local.autoText, false)
  assert.equal(local.undesired, 'light')
  assert.equal(local.samples, 1)
  assert.doesNotMatch(local.prompt, /还早|到站|passenger/)
  assert.deepEqual(local.characters, [
    { name: '乙', prompt: 'short hair, blue coat, waving', negative: 'hat', x: 0.25, y: 0.4, enabled: true }
  ])
  assert.equal(book.cast[0].outfit, 'red coat')
  assert.match(captions(whole).prompt, /Text: 到站了？\n\n还早。$/)
  assert.doesNotMatch(captions(whole).prompt, /no text/)
  assert.doesNotMatch(captions(whole).negative, /screentone|multiple views/)
  page.nativeText = false
  assert.doesNotMatch(comicRecipe(book, { page: page.id }).prompt, /到站|还早/)
  page.panels[0].prompt = 'Text: bad'
  assert.throws(() => comicRecipe(book, { page: page.id }), /对白/)
})
test('工作区互斥，切换使旧票据与旧轮次失效，不丢原稿、版本、锁、方案和 Opus 权限', async (t) => {
  const { db, save, preview, call, confirm, studio, calls } = await setup(t)
  await save({ prompt: 'general draft', seed: 71 }, 0, ['seed'])
  db.propose('A', { base: 1, variants: [{ title: '近景', reason: '近', changes: { prompt: 'closeup' } }] })
  const original = await call({ op: 'direct', enabled: true })
  const old = (await preview()).ticket
  const before = { time: Date.now() - 1, id: 'before' }
  const active = await call(enter)
  assert.equal(active.direct, false)
  assert.equal(active.comic.rev, 0)
  assert.equal(studio.directStatus('A', before).allowed, false)
  await assert.rejects(confirm(old), /过期/)
  await assert.rejects(preview(), /漫画/)
  await assert.rejects(call({ op: 'direct', enabled: true }), /漫画/)
  await assert.rejects(call({ op: 'reset', rev: 1 }), /漫画/)
  await assert.rejects(save({ prompt: 'wrong' }, 1), /漫画/)
  assert.throws(() => db.editPrompt('A', { base: 1, changes: { prompt: 'wrong' } }), /漫画/)
  const { book } = bookFixture()
  await call(saveBook(book))
  assert.equal((await call(state, 'B')).comic, undefined)
  const restored = await call(leave)
  assert.equal(restored.direct, true)
  assert.equal(studio.directStatus('A', before).allowed, false)
  assert.equal(restored.comic, undefined)
  for (const k of ['draft', 'locks', 'proposals', 'rev']) assert.deepEqual(restored[k], original[k])
  await assert.rejects(call(saveBook(book, 1)))
  assert.deepEqual((await call(enter)).comic.book, book)
  assert.equal(calls.length, 0)
})
test('模式切换后晚到的助手编辑和提案不会写入通用稿，旧看图授权作废', async (t) => {
  const { call, studio, save, calls } = await setup(t)
  const original = await save({ prompt: 'coast' })
  const pic = await call(upload)
  const { grant } = await call({ op: 'shareForVision', id: pic.id })
  const before = Date.now() - 5
  await call(enter)
  assert.throws(() => studio.takeImage('A', grant), /授权/)
  await assert.rejects(call({ op: 'shareForVision', id: pic.id }), /漫画/)
  await assert.rejects(call({ op: 'star', id: pic.id, star: true }), /漫画/)
  await call(leave)
  const tools = new Map(agentTools(studio).map((tool) => [tool.name, tool]))
  const changes = { prompt: 'night' }
  const old = (name) => exec(name, '修改画台提示词为夜景', before)
  await assert.rejects(tools.get('nai_edit').execute({ base: 1, changes }, old('nai_edit')), /切换/)
  await assert.rejects(
    tools
      .get('nai_propose')
      .execute({ base: 1, variants: [{ title: '春', reason: '季节', changes }] }, old('nai_propose')),
    /切换/
  )
  assert.deepEqual((await call(state)).draft, original.draft)
  assert.equal((await call(state)).proposals.length, 0)
  assert.equal(calls.length, 0)
})

test('漫画模式只读本书，AI 不能直出或修改通用稿，提案必须经作者采纳', async (t) => {
  const { call, studio, db, save, calls } = await setup(t)
  await save({ prompt: 'secret-general' })
  const tools = new Map(agentTools(studio).map((tool) => [tool.name, tool]))
  const storyboard = storyboardTool(db)
  const args = {
    base: 0,
    title: '等车',
    cast: [{ name: '乙', appearance: 'brown eyes' }],
    panels: [
      { prompt: 'station' },
      { prompt: 'waist up', actors: [{ name: '乙', pose: 'lifting a bag' }], lines: [{ text: '好早。' }] }
    ]
  }
  await assert.rejects(storyboard.execute(args, exec(storyboard.name)))
  await call({ op: 'direct', enabled: true })
  await call(enter)
  const read = await tools.get('nai_read').execute({}, exec('nai_read'))
  assert.equal(JSON.parse(read.state).mode, 'comic')
  assert.equal(JSON.parse(read.state).direct.allowed, false)
  assert.ok(!read.state.includes('secret-general'))
  assert.equal(read.preview, undefined)
  await assert.rejects(
    tools.get('nai_generate').execute({ base: 1 }, exec('nai_generate', '生成一张图')),
    /漫画模式/
  )
  await assert.rejects(
    tools
      .get('nai_propose')
      .execute(
        { base: 1, variants: [{ title: 'wrong', reason: 'wrong', changes: { prompt: 'oops' } }] },
        exec('nai_propose')
      ),
    /漫画模式/
  )
  await assert.rejects(
    storyboard.execute({ ...args, panels: [{ prompt: 'x', seed: 42 }] }, exec(storyboard.name))
  )
  await assert.rejects(storyboard.execute(args, { ...exec(storyboard.name), parent: {} }))
  const receipt = JSON.parse(await storyboard.execute(args, exec(storyboard.name)))
  assert.equal(receipt.generated, false)
  assert.equal((await call(state)).comic.book.pages.length, 0)
  await assert.rejects(storyboard.execute(args, exec(storyboard.name)), /待审/)
  const approved = await call({ op: 'comicReview', id: receipt.id, rev: 0, accept: true })
  const book = approved.comic.book,
    panel = book.pages[0].panels[1]
  assert.equal(panel.actors[0].cast, book.cast[0].id)
  assert.equal(panel.lines[0].text, '好早。')
  selectImage(panel, 'sample:0')
  await call(saveBook(book, 1))
  const changes = { base: 2, target: panel.id, title: '返修', panels: [{ prompt: 'profile' }] }
  const revision = db.comics.propose('A', changes)
  const patched = await call({ op: 'comicReview', id: revision.id, rev: 2, accept: true })
  assert.deepEqual(patched.comic.book.pages[0].panels[1], { ...panel, prompt: 'profile' })
  const stale = db.comics.propose('A', { ...changes, base: 3 })
  await call(saveBook(book, 3))
  await assert.rejects(call({ op: 'comicReview', id: stale.id, rev: 4, accept: true }), /提案后/)
  await call({ op: 'comicReview', id: stale.id, rev: 4, accept: false })
  assert.equal((await call(leave)).draft.prompt, 'secret-general')
  assert.equal(calls.length, 0)
})
test('漫画只接收会话内非蒙版图片，允许主动选通用旧图，拒绝跨会话和伪造输入', async (t) => {
  const { call, db, calls } = await setup(t)
  const general = await call(upload),
    mask = await call({ ...upload, mask: true }),
    foreign = await call(upload, 'B')
  const { book, page } = bookFixture()
  await call(enter)
  const uploaded = await call({ ...upload, comic: true })
  const first = page.panels[0]
  for (const p of [mask, foreign]) {
    first.picks = []
    selectImage(first, p.id)
    await assert.rejects(call(saveBook(book)), /会话/)
  }
  first.picks = []
  selectImage(first, general.id)
  selectImage(first, uploaded.id)
  await call(saveBook(book))
  await assert.rejects(call(saveBook(book)), /另一处/)
  await assert.rejects(call(saveBook({ ...book, token: 'bad' }, 1)))
  assert.deepEqual(
    (await call({ op: 'gallery', comic: true })).map((p) => p.id),
    [uploaded.id]
  )
  assert.deepEqual(
    db.gallery('A').map((p) => p.id),
    [general.id]
  )
  first.id = page.panels[1].id
  assert.throws(() => comicBook.parse(book))
  assert.equal(calls.length, 0)
})
test('漫画预览限定目标和版本，一次确认只发一张，出图期间插格改字不抢选片或影响通用续改', async (t) => {
  const gate = Promise.withResolvers()
  const { call, confirm, db, studio, calls, save, submit } = await setup(t, async (...args) => {
    if (JSON.parse(args[1].body).parameters.width > 64) await gate.promise
    return echo(...args)
  })
  await save({ prompt: 'general draft' })
  const general = (await submit()).images[0]
  await call(enter)
  const { book, page, preview, target } = bookFixture()
  const panel = page.panels[1]
  selectImage(panel, 'sample:1')
  await call(saveBook(book))
  const stale = await call(preview)
  panel.prompt = 'last train'
  await call(saveBook(book, 1))
  await assert.rejects(confirm(stale.ticket), /漫画/)
  const ticket = await call({ ...preview, rev: 2 })
  assert.equal(ticket.comic.panel, panel.id)
  await confirm(ticket.ticket)
  await assert.rejects(confirm(ticket.ticket), /过期/)
  panel.lines[0].text = '改字'
  page.panels.unshift(newPanel('insert'))
  await call(saveBook(book, 2))
  const running = await call(leave)
  assert.equal(running.otherJob, 'running')
  gate.resolve()
  await studio.settle()
  const after = await call(state)
  assert.equal(after.jobs[0].images[0].id, general.id)
  assert.equal(db.latestDrawing('A'), general.id)
  assert.equal(db.resultId('A', 0), general.id)
  assert.equal(db.results('A').length, 1)
  assert.equal(db.gallery('A').length, 1)
  assert.equal(calls.length, 2)
  assert.equal(JSON.parse(calls[1].init.body).parameters.n_samples, 1)
  assert.deepEqual(readForAgent(db, 'A', {}, true).lastDrawing.image, general)
  const result = (await call(enter)).comic
  const candidate = result.candidates[0]
  assert.equal(candidate.panel, target.panel)
  assert.equal(candidate.stale, false)
  assert.equal(result.book.pages[0].panels[2].lines[0].text, '改字')
  assert.equal(result.book.pages[0].panels[2].selected, 'sample:1')
  panel.prompt = 'different view'
  assert.equal((await call(saveBook(book, 3))).comic.candidates[0].stale, true)
  await call(leave)
  assert.throws(() => studio.drawingPreview('A', candidate.picture.id), /模式/)
})
test('删格后回图只进漫画画库，整页试稿不占用分镜', async (t) => {
  const gate = Promise.withResolvers()
  const { call, confirm, studio, calls } = await setup(t, async (...args) => {
    await gate.promise
    return echo(...args)
  })
  await call(enter)
  const { book, page, preview } = bookFixture()
  await call(saveBook(book))
  await confirm((await call(preview)).ticket)
  page.panels.splice(1, 1)
  await call(saveBook(book, 1))
  gate.resolve()
  await studio.settle()
  assert.deepEqual((await call(state)).comic.candidates, [])
  assert.equal((await call({ op: 'gallery', comic: true })).length, 1)
  await confirm((await call({ ...preview, rev: 2, panel: undefined })).ticket)
  await studio.settle()
  const snapshot = (await call(state)).comic
  assert.equal(snapshot.candidates.length, 1)
  assert.equal(snapshot.candidates[0].panel, undefined)
  assert.deepEqual(snapshot.book, book)
  assert.equal(calls.length, 2)
})
test('重启后漫画工作区、已选图片和未导入回执可本地恢复，不重新发送', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-comic-'))
  const file = join(dir, 'test.db')
  const db = new Library(file)
  const { book, page, target } = bookFixture()
  selectImage(page.panels[0], 'sample:0')
  db.ensure('A')
  db.comics.switch('A', true)
  db.comics.save('A', 0, book)
  const recipe = { ...comicRecipe(book, target), seed: 1 }
  const job = { id: uid(), created: Date.now() - 600000, action: 'generate', recipe }
  db.begin('A', job, 1, undefined, target)
  db.storeReceipt(
    'A',
    job.id,
    Buffer.from(JSON.stringify({ images: [image(0, recipe.width, recipe.height)] }))
  )
  db.close()
  let posts = 0
  const studio = new Studio(
    new Library(file),
    {
      generate: async () => {
        posts++
      }
    },
    key
  )
  t.after(async () => {
    await studio.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const pending = await studio.dispatch('A', state)
  assert.equal(pending.jobs[0].status, 'unknown')
  assert.deepEqual(pending.comic.book, book)
  const recovered = await studio.dispatch('A', { op: 'recover', id: job.id })
  assert.equal(recovered.comic.candidates[0].panel, target.panel)
  assert.equal(recovered.comic.candidates[0].stale, false)
  assert.equal(posts, 0)
})
