import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, key } from './helpers.mjs'
import { models } from '../dist/core/recipe.js'
import { tagAt, replaceTag } from '../dist/core/tags.js'
import { localTags } from '../dist/server/tags.js'
import { agentTools } from '../dist/dsh/agent.js'

test('只完成光标当前片段，保留数值权重、动作前缀、括号、逗号和后续提示', () => {
  for (const [input, tag, expected] of [
    ['rain, 1.2::blue ha|::, sky', 'blue_hair', 'rain, 1.2::blue hair|::, sky'],
    ['-2::sky|::', 'blue sky', '-2::blue sky|::'],
    ['fog， {{blue ha|}}, sunset', 'blue hair', 'fog， {{blue hair|}}, sunset'],
    ['[blue ha|], night', 'blue hair', '[blue hair|], night'],
    ['from side, blue h|, sky', 'blue hair', 'from side, blue hair, |sky'],
    ['sky, artist:blu|', 'blue', 'sky, artist:blue, |'],
    ['source#hu|', 'hug', 'source#hug, |'],
    ['mutual#hu|', 'hug', 'mutual#hug, |'],
    ['sunset，蓝|，树', 'blue_hair', 'sunset，blue hair，|树'],
    ['a poster "sky, moon", blue ha|', 'blue_hair', 'a poster "sky, moon", blue hair, |']
  ]) {
    const text = input.replace('|', '')
    const fragment = tagAt(text, input.indexOf('|'))
    assert.ok(fragment, input)
    const result = replaceTag(text, fragment, tag)
    assert.equal(result.text.slice(0, result.caret) + '|' + result.text.slice(result.caret), expected, input)
  }
  for (const text of [
    '',
    'a',
    '1.25',
    '"rain, blue',
    '-1.5::',
    '“字，蓝',
    '1girl, ',
    'a very long sentence with too many words',
    'http://localhost/credentials',
    '@name',
    'a|b',
    '!macro:abc'
  ])
    assert.equal(tagAt(text, text.length), undefined, text)
  assert.equal(tagAt('blue hair', 2, 5), undefined)
  assert.equal(tagAt('blue hair', 6), undefined)
})
test('离线词库按精确词、别名和前缀查询，支持常用中文和词内匹配', () => {
  for (const [query, tag] of [
    ['blue_ha', 'blue hair'],
    ['蓝发', 'blue hair'],
    ['longhair', 'long hair'],
    ['sky', 'sky'],
    ['multiple views', 'multiple views']
  ]) {
    assert.equal(localTags(query)[0].tag, tag)
    assert.ok(localTags(query).every((row) => row.source === 'local'))
  }
  assert.ok(localTags('hair').some((t) => t.tag.includes('hair')))
  assert.deepEqual(localTags('qzzqnotatag'), [])
})
test('智能体与画台共用标签查询，默认只查本地，联网只传单个片段，失败回退，候选去重', async (t) => {
  let fail = false
  const { studio, save, call, calls } = await setup(t, async (url, init) => {
    if (fail) throw Error('private service error')
    assert.equal(init.headers.Authorization, 'Bearer ' + key)
    return Response.json({ tags: [{ tag: 'blue_hair' }, { tag: 'blue hair' }, { tag: 'blue hour' }] })
  })
  await save({ model: models[1], prompt: 'private draft, art', negative: 'private excluded' })
  const tags = agentTools(studio).find((v) => v.name === 'nai_tags')
  const run = async (args) =>
    JSON.parse(
      await tags.execute(args, { agent: { session: { id: 'A' } }, signal: new AbortController().signal })
    )
  const first = await run({ query: 'longhair', limit: 1 })
  assert.equal(first.matches.length, 1)
  assert.equal(first.matches[0].tag, 'long hair')
  assert.equal(first.online, 'off')
  assert.equal(calls.length, 0)
  for (const query of [
    'blue hair, other',
    'https://example.com/',
    '',
    'a'.repeat(61),
    'visual words with very long prompt text'
  ])
    await assert.rejects(run({ query, online: true }))
  assert.equal(calls.length, 0)
  const remote = await run({ query: 'blue h', online: true })
  assert.equal(remote.online, 'ok')
  assert.equal(remote.model, models[1])
  assert.equal(remote.matches.filter((v) => v.tag === 'blue hair').length, 1)
  assert.equal(remote.matches[0].source, 'both')
  assert.ok(remote.matches.some((v) => v.tag === 'blue hour'))
  assert.equal(calls.length, 1)
  const query = new URL(calls[0].url).searchParams
  assert.equal(query.get('model'), models[1])
  assert.equal(query.get('prompt'), 'blue h')
  assert.doesNotMatch(JSON.stringify(remote) + calls[0].url, /private|fixture-token/)
  fail = true
  const fallback = await call({ op: 'tags', query: 'blue ha', online: true, model: models[0] })
  assert.equal(fallback.online, 'unavailable')
  assert.equal(fallback.matches[0].tag, 'blue hair')
})
