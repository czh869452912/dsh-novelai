import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateSync } from 'node:zlib'
import { png, setup } from './helpers.mjs'
import { pngText, readMetadata } from '../dist/core/metadata.js'
import { readPng } from '../dist/server/pixels.js'
import { decodeResponse } from '../dist/server/transport.js'
import { visionTool } from '../dist/dsh/vision.js'

function withText(original, tag, content) {
  const data = Buffer.concat([Buffer.from(tag), content])
  const extra = Buffer.alloc(data.length + 8)
  extra.writeUInt32BE(content.length)
  data.copy(extra, 4)
  extra.writeUInt32BE(crc32(data), 4 + data.length)
  return Buffer.concat([original.subarray(0, -12), extra, original.subarray(-12)])
}

export function metadataImage() {
  const raw = JSON.stringify({
    model: 'nai-diffusion-5-full',
    width: 512,
    height: 640,
    seed: 0,
    scale: 5.2,
    sampler: 'k_euler',
    v4_prompt: {
      caption: {
        base_caption: 'harbor, sunset',
        char_captions: [{ char_caption: 'woman, winter coat', centers: [{ x: 0.6, y: 0.2 }] }]
      },
      use_coords: true
    },
    v4_negative_prompt: { caption: { base_caption: 'fog', char_captions: [{ char_caption: 'gloves' }] } }
  })
  const src = withText(png(), 'iTXt', Buffer.from('Comment\0\0\0\0\0' + raw))
  return withText(src, 'tEXt', Buffer.from('Software\0NovelAI'))
}
test('PNG 参数从 iTXt、tEXt、zTXt 恢复，图片路径或密钥字段不导入草稿', async () => {
  const text = await pngText(metadataImage())
  const recovered = readMetadata(text)
  assert.equal(recovered.fields.characters[0].negative, 'gloves')
  assert.equal(recovered.fields.characters[0].x, 0.6)
  assert.equal(recovered.fields.guidance, 5.2)
  assert.equal(recovered.fields.prompt, 'harbor, sunset')
  assert.equal(recovered.fields.seed, 0)
  assert.equal(recovered.fields.quality, 'none')
  assert.equal(recovered.fields.undesired, 'none')
  assert.equal(recovered.fields.autoText, false)
  const img = withText(
    png(),
    'zTXt',
    Buffer.concat([
      Buffer.from('Comment\0\0'),
      deflateSync(
        JSON.stringify({
          prompt: '风景',
          model: 'nai-diffusion-5-full-medium',
          source: 'a-private-file',
          token: 'not-allowed'
        })
      )
    ])
  )
  const second = readMetadata(await pngText(img))
  assert.equal(second.fields.prompt, '风景')
  assert.equal(second.fields.effort, 'medium')
  assert.equal(second.fields.source, undefined)
  assert.equal(second.fields.token, undefined)
  await assert.rejects(pngText(Buffer.from('invalid')))
  assert.throws(() => readMetadata({}))
})
test('添加附件按会话读取完整像素，移除 PNG 文字块且保留画库原图', async (t) => {
  const original = metadataImage()
  const { call, save, submit, db, calls } = await setup(t, async () =>
    Response.json({ images: [{ index: 0, seed: 7, image: original.toString('base64') }] })
  )
  await save()
  const { images } = await submit()
  const command = { op: 'attachment', id: images[0].id }
  const exported = Buffer.from(await call(command), 'base64')
  assert.deepEqual(await pngText(exported), {})
  assert.deepEqual(readPng(exported).data, readPng(original).data)
  assert.equal((await pngText(db.bytes('A', command.id))).Software, 'NovelAI')
  await assert.rejects(call(command, 'B'), /无法读取/)
  assert.equal(calls.length, 1)
})
test('视觉分享限定单会话、单图、单次，无照片元数据，纯文本模型在取图前拒绝', async (t) => {
  const { call, studio, db } = await setup(t)
  const raw = withText(png(1536, 768), 'tEXt', Buffer.from('Description\0local-only'))
  const pic = await call({ op: 'upload', name: 'file.png', data: raw.toString('base64') })
  assert.throws(() => studio.takeImage('A', pic.id))
  const { grant } = await call({ op: 'shareForVision', id: pic.id })
  assert.throws(() => studio.takeImage('B', grant))
  assert.ok(!JSON.stringify(db.state('A', false)).includes(grant))
  const exec = {
    agent: { session: { id: 'A', requestHeader: () => ({ config: { model: 'test', provider: 'test' } }) } },
    signal: new AbortController().signal
  }
  let allow = false
  let seen
  const tool = visionTool(
    {
      llm: { resolveModelInfo: async () => ({ inputModalities: allow ? ['image'] : ['text'] }) },
      attachments: {
        saveImage: async ({ data }) => {
          seen = data
          return { attachmentId: 'mock', mediaType: 'image/png', bytes: data.length, width: 768, height: 384 }
        }
      }
    },
    studio
  )
  await assert.rejects(tool.execute({ grant }, exec), /不支持图片/)
  allow = true
  const result = await tool.execute({ grant }, exec)
  assert.equal(result.image, pic.id)
  assert.equal(readPng(seen).width, 768)
  assert.equal(readPng(seen).height, 384)
  assert.equal(seen.includes('local-only'), false)
  await assert.rejects(tool.execute({ grant }, exec), /有效的看图授权/)
  const second = await call({ op: 'shareForVision', id: pic.id })
  await call({ op: 'shareForVision', id: pic.id })
  assert.throws(() => studio.takeImage('A', second.grant))
})
test('回看本会话最近或指定文生图，去除元数据，不隐式分享上传、蒙版和衍生图', async (t) => {
  const original = metadataImage()
  const { call, studio, save, submit, db, calls } = await setup(t, async () =>
    Response.json({ images: [{ index: 0, seed: 9, image: original.toString('base64') }] })
  )
  const data = []
  const tool = visionTool(
    {
      llm: { resolveModelInfo: async () => ({ inputModalities: ['image'] }) },
      attachments: {
        saveImage: async (input) => {
          data.push(input.data)
          return {
            attachmentId: 'stored',
            bytes: input.data.length,
            width: 64,
            height: 64,
            mediaType: 'image/png'
          }
        }
      }
    },
    studio
  )
  const ctx = {
    agent: {
      session: {
        id: 'A',
        header: {},
        requestHeader: () => ({ config: { model: 'vision', provider: 'test' } })
      }
    },
    signal: new AbortController().signal
  }
  await assert.rejects(tool.execute({}, ctx), /还没有/)
  await save()
  const first = (await submit()).images[0]
  await save({ title: 'second' }, 1)
  const last = (await submit(2)).images[0]
  const source = db.upload('A', 'source', png())
  const mask = db.upload('A', 'mask', png(), true)
  await save({ source: source.id }, 2)
  const derived = (await submit(3)).images[0]
  assert.equal((await tool.execute({}, ctx)).image, last.id)
  const selected = await tool.execute({ image: first.id }, ctx)
  assert.equal(selected.image, first.id)
  assert.equal(tool.output.render({}, selected)[1].attachment.attachmentId, 'stored')
  assert.deepEqual(await pngText(data[0]), {})
  assert.deepEqual(readPng(data[0]).data, readPng(original).data)
  for (const pic of [source, mask, derived])
    await assert.rejects(tool.execute({ image: pic.id }, ctx), /分享预览/)
  await assert.rejects(tool.execute({ image: first.id, grant: 'grant' }, ctx), /请选择/)
  const foreign = { ...ctx, agent: { session: { ...ctx.agent.session, id: 'B' } } }
  await assert.rejects(tool.execute({ image: first.id }, foreign), /找不到/)
  await assert.rejects(tool.execute({}, { ...ctx, parent: {} }), /主对话/)
  assert.equal(data.length, 2)
  assert.equal(calls.length, 3)
  const grant = await call({ op: 'shareForVision', id: derived.id })
  assert.equal((await tool.execute(grant, ctx)).image, derived.id)
})
// A single stored entry, with independently constructed local and central headers.
function zip(data, name = 'image_0.png', crc = crc32(data)) {
  const file = Buffer.from(name),
    local = Buffer.alloc(30),
    dir = Buffer.alloc(46),
    end = Buffer.alloc(22)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(20, 4)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(file.length, 26)
  dir.writeUInt32LE(0x02014b50)
  dir.writeUInt16LE(20, 4)
  local.copy(dir, 6, 4, 30)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(dir.length + file.length, 12)
  end.writeUInt32LE(local.length + file.length + data.length, 16)
  return Buffer.concat([local, file, data, dir, file, end])
}
test('ZIP 与单 PNG 都能导入，拦截 ZIP 路径和错误校验值', async () => {
  const expected = { samples: 1, width: 64, height: 64, upscale: false }
  for (const data of [png(), zip(png())]) {
    const result = await decodeResponse(data, expected)
    assert.deepEqual(result[0].bytes, png())
  }
  for (const data of [zip(png(), '../escape.png'), zip(png(), 'image.png', 0), zip(png(), 'text.txt')])
    await assert.rejects(decodeResponse(data, expected))
  const result = await decodeResponse(zip(metadataImage()), expected)
  assert.equal(result[0].seed, 0)
})
