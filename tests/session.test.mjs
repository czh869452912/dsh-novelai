import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../dist/client/session.js'
import { emptyRecipe } from '../dist/core/recipe.js'
import { newPage, newPanel } from '../dist/core/comic.js'
import { setup, png } from './helpers.mjs'

test('新稿清空旧提案并拦截迟到的工具调用，历史稿和片段仍可读', async (t) => {
  const { call, save, db, preview, confirm, calls } = await setup(t)
  const first = await save({}, 0, ['seed'])
  await call({ op: 'snippet', name: '主色', text: 'blue sky' })
  const old = { base: 1, variants: [{ title: '远景', reason: '突出主体', changes: { prompt: 'hill' } }] }
  const { ideas } = db.propose('A', old)
  const pending = await preview()
  const fresh = await call({ op: 'reset', rev: 1 })
  assert.equal(fresh.rev, 2)
  assert.deepEqual(fresh.draft, emptyRecipe())
  assert.deepEqual(fresh.locks, [])
  assert.equal(fresh.snippets.length, 1)
  assert.equal(fresh.proposals.length, 0)
  assert.deepEqual(await call({ op: 'version', rev: 1 }), first.draft)
  await assert.rejects(confirm(pending.ticket), /更新/)
  await assert.rejects(call({ op: 'review', id: ideas[0].id, rev: 2, keys: ['prompt'] }), /已处理/)
  assert.throws(() => db.propose('A', old), /更新/)
  assert.equal(calls.length, 0)
})
test('保留最近 80 版，读取旧版本不改变当前稿', async (t) => {
  const { call, save } = await setup(t)
  for (let i = 0; i < 85; i++) await save({ title: 'R' + (i + 1) }, i)
  const history = await call({ op: 'versions' })
  assert.equal(history.length, 80)
  assert.equal(history.at(-1).rev, 6)
  await assert.rejects(call({ op: 'version', rev: 5 }))
  assert.equal((await call({ op: 'version', rev: 10 })).title, 'R10')
  assert.equal((await call({ op: 'state' })).rev, 85)
})
test('超小图片可以导入，但在创建超分记录前被拦截', async (t) => {
  const { call, preview, save, calls } = await setup(t)
  await save()
  const pic = await call({ op: 'upload', name: 'tiny.png', data: png(1, 1).toString('base64') })
  await assert.rejects(preview(1, pic.id), /超分原图/)
  assert.deepEqual((await call({ op: 'state' })).jobs, [])
  assert.equal(calls.length, 0)
})
test('慢速自动保存期间继续打字时按版本串行保存，不丢后续编辑', async (t) => {
  const { call } = await setup(t)
  let resolve
  const wait = new Promise((r) => {
    resolve = r
  })
  const writes = []
  const s = new Session({
    rpc: async (action) => {
      if (action.op === 'save') {
        writes.push([action.rev, action.draft.title])
        await wait
      }
      return call(action)
    }
  })
  await s.refresh()
  s.change({ title: '山' })
  const first = s.flush()
  s.change({ title: '山间的灯火' })
  resolve()
  await Promise.all([first, s.flush()])
  assert.deepEqual(writes, [
    [0, '山'],
    [1, '山间的灯火']
  ])
  assert.equal(s.snapshot().data.rev, 2)
  assert.equal(s.snapshot().dirty, false)
})
test('漫画慢保存时继续编辑再切模式，串行写完两版，通用原稿和漫画各自保留', async (t) => {
  const { call, save } = await setup(t)
  const gate = Promise.withResolvers()
  const writes = []
  const desk = new Session({
    rpc: async (action) => {
      if (action.op === 'comicSave') {
        writes.push([action.rev, action.book.pages[0].title])
        await gate.promise
      }
      return call(action)
    }
  })
  const original = await save({ title: '山' })
  await desk.refresh()
  await desk.mutate({ op: 'workspace', mode: 'comic' })
  desk.change({ title: '不应写入' })
  desk.changeComic((book) => book.pages.push({ ...newPage([newPanel('stars')]), title: '夜' }))
  const first = desk.flush()
  desk.changeComic((book) => {
    book.pages[0].title = '夜班车'
  })
  const switching = desk.mutate({ op: 'workspace', mode: 'general' })
  assert.equal(desk.snapshot().busy, true)
  gate.resolve()
  const [, restored] = await Promise.all([first, switching])
  assert.deepEqual(writes, [
    [0, '夜'],
    [1, '夜班车']
  ])
  assert.equal(restored.rev, original.rev)
  assert.deepEqual(restored.draft, original.draft)
  assert.equal(restored.comic, undefined)
  desk.changeComic(() => assert.fail('通用模式不能编辑漫画'))
  const back = await desk.mutate({ op: 'workspace', mode: 'comic' })
  assert.equal(back.comic.rev, 2)
  assert.equal(back.comic.book.pages[0].title, '夜班车')
  assert.equal(desk.snapshot().dirty, false)
})
test('漫画多窗口冲突会保留本地待备份稿并阻止切换，重载能恢复另一窗口的版本', async (t) => {
  const { call } = await setup(t)
  await call({ op: 'workspace', mode: 'comic' })
  const a = new Session({ rpc: call }),
    b = new Session({ rpc: call })
  await Promise.all([a.refresh(), b.refresh()])
  a.changeComic((book) => book.pages.push(newPage([newPanel('snow')])))
  b.changeComic((book) => book.pages.push(newPage([newPanel('rain')])))
  await a.flush()
  await assert.rejects(b.mutate({ op: 'workspace', mode: 'general' }), /另一处/)
  assert.equal(b.snapshot().dirty, true)
  assert.equal(b.snapshot().data.comic.book.pages[0].panels[0].prompt, 'rain')
  await b.refresh(true)
  assert.equal(b.snapshot().data.comic.book.pages[0].panels[0].prompt, 'snow')
  assert.equal(b.snapshot().dirty, false)
})
test('审阅响应到达前在另一窗格编辑，只同步实际修改的字段', async (t) => {
  const { db, call, save } = await setup(t)
  await save()
  const id = db.propose('A', {
    base: 1,
    variants: [{ title: '雾', reason: '柔化边界', changes: { prompt: 'foggy coast' } }]
  }).ideas[0].id
  const gate = Promise.withResolvers(),
    started = Promise.withResolvers()
  const s = new Session({
    rpc: async (action) => {
      const data = await call(action)
      if (action.op === 'review') {
        started.resolve()
        await gate.promise
      }
      return data
    }
  })
  await s.refresh()
  const review = s.mutate({ op: 'review', id, keys: ['prompt'] })
  await started.promise
  s.change({ title: '雾中的海岸' }, ['seed'])
  const flushed = s.flush()
  gate.resolve()
  await Promise.all([review, flushed])
  const { data, dirty } = s.snapshot()
  assert.equal(dirty, false)
  assert.equal(data.draft.prompt, 'foggy coast')
  assert.equal(data.draft.title, '雾中的海岸')
  assert.deepEqual(data.locks, ['seed'])
  assert.equal(data.rev, 3)
})
test('多窗口冲突不会覆盖其他稿件，本地文字可备份或再次载入', async (t) => {
  const { call, save } = await setup(t)
  const s = new Session({ rpc: call })
  await s.refresh()
  s.change({ prompt: '保留未保存的文字' })
  await save({ prompt: '新版本' })
  await assert.rejects(s.flush(), /另一处/)
  await s.refresh()
  assert.equal(s.snapshot().data.draft.prompt, '保留未保存的文字')
  assert.ok(s.snapshot().dirty)
  await s.refresh(true)
  assert.equal(s.snapshot().data.draft.prompt, '新版本')
  assert.equal(s.snapshot().dirty, false)
})
test('对话开关复用首次画稿读取，未加载完成时点击也能取得正确状态', async (t) => {
  const { call } = await setup(t)
  const gate = Promise.withResolvers()
  let reads = 0
  const session = new Session({
    rpc: async (action) => {
      reads++
      await gate.promise
      return call(action)
    }
  })
  const initial = session.refresh()
  const onClick = session.refresh().then(() => session.snapshot().data)
  await Promise.resolve()
  gate.resolve()
  const data = await onClick
  await initial
  assert.equal(reads, 1)
  assert.equal(data.direct, false)
  assert.equal(data.configured, true)
})
test('从对话进入画台时重新查询结果，不复用工具完成前已发出的旧请求', async (t) => {
  const { call, save } = await setup(t)
  const captured = Promise.withResolvers()
  const gate = Promise.withResolvers()
  let reads = 0
  const session = new Session({
    rpc: async (action) => {
      const data = await call(action)
      if (++reads === 1) {
        captured.resolve()
        await gate.promise
      }
      return data
    }
  })
  const old = session.refresh()
  await captured.promise
  await save({ prompt: 'latest snapshot' })
  const opening = session.syncForOpen()
  gate.resolve()
  await Promise.all([opening, old])
  assert.equal(reads, 2)
  assert.equal(session.snapshot().data.draft.prompt, 'latest snapshot')
  session.change({ prompt: 'local edits' })
  await session.syncForOpen()
  assert.equal(session.snapshot().data.draft.prompt, 'local edits')
  await session.flush()
})
test('多窗口同步直出权限，草稿冲突时也能立即撤销', async (t) => {
  const { call, save } = await setup(t)
  const desk = new Session({ rpc: call })
  const dock = new Session({ rpc: call })
  await Promise.all([desk.refresh(), dock.refresh()])
  await dock.mutate({ op: 'direct', enabled: true })
  await desk.refresh()
  assert.equal(desk.snapshot().data.direct, true)
  assert.equal(desk.snapshot().data.rev, 0)
  assert.equal(desk.snapshot().data.stamp, dock.snapshot().data.stamp)
  desk.change({ prompt: '不覆盖冲突内容' })
  await save({ prompt: '其他窗口的稿件' })
  await assert.rejects(desk.flush(), /另一处/)
  await desk.mutate({ op: 'direct', enabled: false })
  assert.equal(desk.snapshot().data.direct, false)
  assert.equal(desk.snapshot().data.draft.prompt, '不覆盖冲突内容')
  assert.equal(desk.snapshot().dirty, true)
  await dock.refresh()
  assert.equal(dock.snapshot().data.direct, false)
  assert.equal(dock.snapshot().data.draft.prompt, '其他窗口的稿件')
})
