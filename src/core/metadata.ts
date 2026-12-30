import { z } from 'zod'
import { models, recipe, type Recipe } from './recipe.js'

const text = new TextDecoder()
const max = 512 * 1024
const caption = z.object({
  base_caption: z.string().optional(),
  char_captions: z
    .array(
      z.object({
        char_caption: z.string(),
        centers: z.array(z.object({ x: z.number(), y: z.number() })).optional()
      })
    )
    .max(32)
    .optional()
})
const comment = z
  .object({
    v4_prompt: z.object({ caption, use_coords: z.boolean().optional() }).optional(),
    v4_negative_prompt: z.object({ caption }).optional(),
    prompt: z.string().optional(),
    model: z.string().optional(),
    uc: z.string().optional(),
    negative_prompt: z.string().optional(),
    tag_hint_transparent_background: z.boolean().nullish()
  })
  .passthrough()
export async function pngText(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 33 || data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a)
    throw Error('请选择一张 NovelAI 原始 PNG 图片')
  const entries: Record<string, string> = {}
  let budget = max
  for (let i = 8; i + 12 <= bytes.length;) {
    const n = data.getUint32(i)
    const type = text.decode(bytes.subarray(i + 4, i + 8))
    if (n > bytes.length - i - 12) throw Error('PNG 区块不完整')
    const chunk = bytes.subarray(i + 8, i + 8 + n)
    i += 12 + n
    if (type === 'IEND') break
    if (!['iTXt', 'tEXt', 'zTXt'].includes(type) || n > max) continue
    const end = chunk.indexOf(0)
    if (end < 1 || end > 79) continue
    const key = text.decode(chunk.subarray(0, end))
    if (!['Source', 'Software', 'Description', 'Comment'].includes(key)) continue
    let offset = end + 1
    const compressed = type === 'zTXt' || (type === 'iTXt' && chunk[offset] === 1)
    if (type === 'zTXt') offset++
    if (type === 'iTXt') {
      const lang = chunk.indexOf(0, offset + 2),
        translated = chunk.indexOf(0, lang + 1)
      if (lang < 0 || translated < 0) continue
      offset = translated + 1
    }
    const raw = chunk.slice(offset)
    if (compressed) {
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
      const strings = []
      const decoder = new TextDecoder()
      try {
        for (;;) {
          const { done, value } = await stream.read()
          if (done) break
          budget -= value.length
          if (budget < 0) throw Error('PNG 文字信息过大')
          strings.push(decoder.decode(value, { stream: true }))
        }
        entries[key] = strings.join('') + decoder.decode()
      } finally {
        await stream.cancel().catch(() => {})
      }
    } else {
      budget -= raw.length
      if (budget < 0) throw Error('PNG 文字信息过大')
      entries[key] = text.decode(raw)
    }
  }
  return entries
}

export function readMetadata(entries: Record<string, string>) {
  let obj: unknown
  try {
    obj = JSON.parse(entries.Comment || '{}')
  } catch {
    throw Error('无法读取 PNG 中的生成参数')
  }
  const parsed = comment.safeParse(obj)
  if (
    !parsed.success ||
    (!parsed.data.v4_prompt &&
      !entries.Software?.includes('NovelAI') &&
      !parsed.data.model?.startsWith('nai-diffusion-'))
  )
    throw Error('没有找到可识别的 NovelAI 参数')
  const c = parsed.data,
    fields: Partial<Recipe> = {}
  const notices: string[] = []
  const positive = c.v4_prompt?.caption,
    negative = c.v4_negative_prompt?.caption
  const id = (c.model ?? entries.Source ?? '').replace(/-inpainting$/, '')
  const fast = id.endsWith('-medium') || /NovelAI Diffusion V5 70AB5786/i.test(id)
  const model =
    models.find((m) => m === id.replace(/-medium$/, '')) ??
    (/NovelAI Diffusion V5 (0ADF9AB7|70AB5786)/i.test(id) ? models[0] : undefined)
  if (model) {
    fields.model = model
    fields.effort = fast ? 'medium' : 'high'
  } else notices.push('原模型不明确，保留当前模型。')
  const prompt = positive?.base_caption ?? c.prompt ?? entries.Description
  const uc = negative?.base_caption ?? c.uc ?? c.negative_prompt
  if (prompt !== undefined) Object.assign(fields, { prompt, quality: 'none', autoText: false, mode: 'anime' })
  if (uc !== undefined) Object.assign(fields, { negative: uc, undesired: 'none' })
  if (positive?.char_captions) {
    fields.characters = positive.char_captions.map((a, i) => ({
      name: '',
      prompt: a.char_caption,
      negative: negative?.char_captions?.[i]?.char_caption ?? '',
      enabled: true,
      x: a.centers?.[0]?.x ?? 0.5,
      y: a.centers?.[0]?.y ?? 0.5
    }))
    fields.useCoordinates = c.v4_prompt?.use_coords ?? false
  }
  for (const [key, external] of Object.entries({
    width: 'width',
    height: 'height',
    seed: 'seed',
    steps: 'steps',
    guidance: 'scale',
    rescale: 'cfg_rescale',
    sampler: 'sampler',
    schedule: 'noise_schedule'
  })) {
    const raw = c[external]
    if (raw == null) continue
    const data = recipe.shape[key as keyof Recipe].safeParse(raw)
    if (data.success) Object.assign(fields, { [key]: data.data })
    else notices.push('已跳过不支持的参数 ' + external)
  }
  if (c.tag_hint_transparent_background != null) fields.transparent = c.tag_hint_transparent_background
  if (prompt === undefined && !fields.characters?.length && fields.seed === undefined)
    throw Error('这张图片中没有可恢复的生成参数')
  const valid = recipe.partial().safeParse(fields)
  if (!valid.success) throw Error('参数超过当前画台限制')
  return { fields: valid.data, notices }
}
