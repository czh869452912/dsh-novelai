import test from 'node:test'
import assert from 'node:assert/strict'
import { draft, png, image } from './helpers.mjs'
import { models, issues, MAX_SEED, recipe } from '../dist/core/recipe.js'
import { freezeDraft, buildRequest, captions } from '../dist/core/protocol.js'
import { decodeResponse, NovelAI } from '../dist/server/transport.js'
import { readPng, normalizeImage, referenceSize } from '../dist/server/pixels.js'

test('High 与 H3 留存回执的标签、参数和角色通道一致', () => {
  const d = freezeDraft(
    draft({
      seed: 0,
      characters: [
        { prompt: 'boy, brown hair', x: 0.2, y: 0.7, negative: 'hat' },
        { prompt: 'other', enabled: false }
      ],
      useCoordinates: true
    }),
    7
  )
  const r = buildRequest(d)
  assert.equal(r.input, 'lighthouse at noon, very aesthetic, masterpiece, no text')
  const p = r.parameters
  assert.equal(p.v4_prompt.caption.base_caption, r.input)
  assert.equal(p.v4_negative_prompt.caption.base_caption, p.negative_prompt)
  assert.deepEqual(p.v4_prompt.caption.char_captions, [
    { char_caption: 'boy, brown hair', centers: [{ x: 0.2, y: 0.7 }] }
  ])
  assert.equal(p.v4_negative_prompt.caption.char_captions[0].char_caption, 'hat')
  assert.equal(p.seed, 0)
  assert.equal(p.params_version, 4)
  assert.equal(p.prefer_brownian, true)
  assert.equal(p.straight_alpha, true)
  assert.equal(p.v4_prompt.use_coords, true)
  assert.equal(p.tag_hint_qt, 1)
  assert.equal(p.tag_hint_uc_preset, 2)
  assert.match(p.negative_prompt, /^nsfw, lowres/)
  assert.ok(!Object.hasOwn(p, 'image'))
})
test('Medium 重绘固定采样器和步数，保留原稿排除词但不外发', () => {
  const d = freezeDraft(
    draft({
      effort: 'medium',
      seed: 0,
      negative: 'draft only',
      characters: [{ prompt: 'person', negative: 'other' }],
      source: 'abc12345',
      mask: 'xyz67890',
      rescale: 0.3,
      steps: 45,
      sampler: 'k_euler',
      inpaintStrength: 0.8
    }),
    7
  )
  const r = buildRequest(d, { source: 'src', mask: 'mask' })
  assert.equal(r.action, 'infill')
  assert.equal(r.model, models[0] + '-medium-inpainting')
  const p = r.parameters
  assert.equal(p.steps, 14)
  assert.equal(p.extra_noise_seed, -1)
  assert.equal(p.cfg_rescale, undefined)
  assert.equal(p.sampler, 'k_euler_ancestral')
  assert.equal(p.img2img.strength, 0.8)
  assert.equal(p.v4_negative_prompt.caption.char_captions[0].char_caption, '')
  assert.ok(!p.negative_prompt.includes('draft only'))
  assert.equal(d.negative, 'draft only')
})
test('标签放在 text 区块前，混合提示词与随机选择保留', () => {
  const d = draft({ prompt: '||red|blue|| bird, text: GO|forest', mode: 'background', transparent: true })
  assert.equal(
    captions(d).prompt,
    'background dataset, ||red|blue|| bird, transparent background, very aesthetic, masterpiece, no text, text: GO|forest'
  )
  assert.match(captions(draft({ prompt: 'sign "Hello"' })).prompt, /teXt: Hello$/)
  assert.ok(!captions(draft({ prompt: 'sign "Hello"', model: models[3] })).prompt.includes('teXt:'))
})
test('不兼容设置阻止发送，未知字段和边界值严格检查', () => {
  for (const invalid of [
    { model: models[1], mask: 'm1234567', source: 'a1234567' },
    { width: 75 },
    { width: 4096, height: 1024 },
    { schedule: 'exponential' },
    { model: models[3], transparent: true },
    { characters: [{ prompt: '' }] },
    { model: models[2], effort: 'medium' },
    { prompt: ' ' }
  ])
    assert.throws(() => freezeDraft(draft(invalid), 3))
  for (const invalid of [
    { seed: MAX_SEED + 1 },
    { sampler: 'magic' },
    { samples: 5 },
    { apiKey: 'oops' },
    { characters: [{ prompt: 'adventurer', x: 3 }] }
  ])
    assert.equal(recipe.safeParse(draft(invalid)).success, false)
  assert.equal(issues(draft()).length, 0)
})
test('参考图选最接近原比例的尺寸，描述、权重和顺序与图片一一对应', () => {
  const d = freezeDraft(
    draft({
      references: [
        { image: 'abcdefgh', type: 'character' },
        { image: '12345678', type: 'character&style', sameOutfit: false, strength: 2.1 }
      ]
    }),
    3
  )
  assert.throws(() => buildRequest(d, { references: ['one'] }))
  const p = buildRequest(d, { references: ['one', 'two'] }).parameters
  assert.deepEqual(
    p.director_reference_descriptions.map((r) => r.caption.base_caption),
    ['character_mainoutfit', 'character&style_anyoutfit']
  )
  assert.deepEqual(p.director_reference_strength_values, [1, 2.1])
  assert.deepEqual(referenceSize(400, 400), [1024, 1024])
  assert.deepEqual(referenceSize(500, 1000), referenceSize(1000, 500).reverse())
  const bytes = Buffer.from(normalizeImage(png(70, 90), 'source', 128, 64), 'base64')
  assert.equal(readPng(bytes).width, 128)
  assert.throws(() => normalizeImage(png(64, 64, 0), 'mask', 128, 128), /蒙版为空/)
})
test('回执拒绝重复序号、伪 PNG、超限及错误尺寸', async () => {
  const spec = { width: 64, height: 64, samples: 2, upscale: false }
  for (const images of [[image(), image()], [image(3)], [image(0, 128)], [{ ...image(), image: 'AAAA' }], []])
    await assert.rejects(decodeResponse(Buffer.from(JSON.stringify({ images })), spec))
  const response = await decodeResponse(Buffer.from(JSON.stringify({ images: [image(1), image(0)] })), spec)
  assert.deepEqual(
    response.map((v) => v.seed),
    [100, 101]
  )
  const damaged = png()
  damaged[20] = 3
  assert.throws(() => readPng(damaged))
  assert.throws(() => readPng(png().subarray(0, -4)))
})
test('标签仅向固定官方地址发送选定片段，禁止跳转', async () => {
  const api = new NovelAI(async (url, init) => {
    assert.equal(new URL(url).host, 'image.novelai.net')
    assert.equal(new URL(url).searchParams.get('prompt'), 'light & fog')
    assert.equal(init.redirect, 'error')
    return Response.json({ tags: [{ tag: 'fog', count: 199 }] })
  })
  assert.deepEqual(await api.suggest('local-test', models[0], 'light & fog'), ['fog'])
})
