import { crc32 } from 'node:zlib'
import { fromBuffer, type Entry } from 'yauzl'
import { z } from 'zod'
import { MAX_PIXELS, MAX_SEED, models, type Balance } from '../core/recipe.js'
import { pngText, readMetadata } from '../core/metadata.js'
import { MB, readPng, decode64, thumbnail } from './pixels.js'

const origin = 'https://image.novelai.net/ai/'
const maxBody = 64 * MB
export const tokenSchema = z
  .string()
  .trim()
  .min(8)
  .max(4096)
  .regex(/^[\x21-\x7e]+$/)
export type ResultImage = {
  bytes: Buffer
  thumb: Buffer
  width: number
  height: number
  seed: number | null
  index: number
}
const jsonImage = z.object({
  index: z.int().min(0).max(3),
  seed: z.int().min(0).max(MAX_SEED).optional(),
  image: z
    .string()
    .min(1)
    .max(28 * MB)
})

async function unzip(buffer: Buffer, limit: number, entryLimit: number) {
  return new Promise<Buffer[]>((resolve, reject) => {
    fromBuffer(
      buffer,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (error, zip) => {
        if (error || !zip) return reject(Error('无法读取 ZIP 文件'))
        const images: Buffer[] = []
        let total = 0
        const fail = () => {
          zip.close()
          reject(Error('ZIP 内容不完整或超出大小限制'))
        }
        zip.on('error', fail)
        if (!zip.entryCount || zip.entryCount > limit) return fail()
        zip.on('end', () => {
          zip.close()
          resolve(images)
        })
        zip.on('entry', (entry: Entry) => {
          if (
            entry.isEncrypted() ||
            !/^[^\\/]+\.png$/i.test(entry.fileName) ||
            entry.uncompressedSize > entryLimit
          )
            return fail()
          zip.openReadStream(entry, (err, stream) => {
            if (err || !stream) return fail()
            const parts: Buffer[] = []
            stream.on('error', fail)
            stream.on('data', (chunk: Buffer) => {
              total += chunk.length
              if (total > maxBody) {
                stream.destroy()
                return fail()
              }
              parts.push(chunk)
            })
            stream.on('end', () => {
              const bytes = Buffer.concat(parts)
              if (bytes.length !== entry.uncompressedSize || crc32(bytes) !== entry.crc32) return fail()
              images.push(bytes)
              zip.readEntry()
            })
          })
        })
        zip.readEntry()
      }
    )
  })
}
export async function decodeResponse(
  buffer: Buffer,
  expected: { samples: number; width: number; height: number; upscale: boolean }
): Promise<ResultImage[]> {
  if (!buffer.length || buffer.length > maxBody) throw Error('图片回执为空或超过上限')
  const limit = expected.upscale ? 20 * MB : 12 * MB
  let payload: { bytes: Buffer; index: number; seed?: number }[]
  if (buffer.readUInt16BE(0) === 0x504b) {
    payload = (await unzip(buffer, expected.samples, limit)).map((bytes, index) => ({ bytes, index }))
  } else if (buffer.readUInt16BE(0) === 0x8950) payload = [{ bytes: buffer, index: 0 }]
  else {
    const data = z
      .object({ images: z.array(jsonImage).min(1).max(expected.samples) })
      .parse(JSON.parse(buffer.toString('utf8')))
    payload = data.images.map(({ index, seed, image }) => ({ bytes: decode64(image, limit), index, seed }))
  }
  const indices = new Set<number>()
  const images: ResultImage[] = []
  for (const { bytes, index, seed } of payload.sort((a, b) => a.index - b.index)) {
    if (indices.has(index) || index >= expected.samples || bytes.length > limit)
      throw Error('图片序号或大小有误')
    indices.add(index)
    const pixels = readPng(bytes, MAX_PIXELS * (expected.upscale ? 4 : 1))
    const { width, height } = pixels
    if (width !== expected.width || height !== expected.height) throw Error('图片尺寸与预期不符')
    let actual = seed ?? null
    if (actual === null && !expected.upscale) {
      try {
        actual = readMetadata(await pngText(bytes)).fields.seed ?? null
      } catch {
        /* A valid image may lack readable NovelAI metadata. */
      }
    }
    images.push({ bytes, index, width, height, seed: actual, thumb: thumbnail(pixels) })
  }
  return images
}

export class ProviderError extends Error {
  constructor(public readonly status: number) {
    const hint: Record<number, string> = {
      400: '参数无效，请核对模型和尺寸',
      401: '令牌验证失败。请核对 Account 中完整的 Persistent API Token，保留前缀。修改环境变量后请重启宿主。',
      402: '余额不足，请核对 Anlas',
      403: '当前账号没有该项权限，请核对订阅',
      413: '图片过大，请减少参考图',
      422: '模型不接受这组参数',
      429: '请求过于频繁，请稍后再试'
    }
    super('NovelAI ' + status + ' · ' + (hint[status] ?? '服务暂时不可用，请核对本次请求状态'))
  }
}
async function body(response: Response, limit: number) {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new ProviderError(response.status)
  }
  if (!response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {})
    throw Error('响应为空或超过限制')
  }
  const reader = response.body.getReader(),
    chunks: Buffer[] = []
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > limit) throw Error('响应超出大小限制')
      chunks.push(Buffer.from(value))
    }
    return Buffer.concat(chunks)
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export class NovelAI {
  constructor(private readonly http: typeof fetch = globalThis.fetch) {}
  private headers(token: string) {
    if (!tokenSchema.safeParse(token).success) throw Error('请先连接 NovelAI')
    return { Authorization: 'Bearer ' + token, Accept: 'application/json' }
  }
  async balance(token: string): Promise<Balance> {
    const response = await this.http('https://image.novelai.net/user/subscription', {
      headers: this.headers(token),
      signal: AbortSignal.timeout(20000),
      redirect: 'error'
    })
    const value = JSON.parse((await body(response, MB)).toString('utf8'))
    const amount = z.int().min(0)
    const { active, tier, trainingStepsLeft, usage } = z
      .object({
        active: z.boolean(),
        tier: amount.nullish().catch(null),
        usage: z
          .object({
            percent: z.number().nonnegative(),
            purchasedPercent: z.number().nonnegative().nullish().catch(null),
            isNegative: z.boolean(),
            timeUntilNextPercent: amount.nullish().catch(null)
          })
          .nullish()
          .catch(null),
        trainingStepsLeft: z.object({
          fixedTrainingStepsLeft: amount,
          purchasedTrainingSteps: amount
        })
      })
      .parse(value)
    // No account identifiers, payment details, or raw subscription data escape this method.
    return {
      active,
      tier: tier ?? null,
      usage: usage
        ? {
            percent: usage.percent,
            unavailable: usage.isNegative,
            purchased: usage.purchasedPercent ?? null,
            nextPercentSeconds: usage.timeUntilNextPercent ?? null
          }
        : null,
      fixed: trainingStepsLeft.fixedTrainingStepsLeft,
      purchased: trainingStepsLeft.purchasedTrainingSteps,
      fetchedAt: Date.now()
    }
  }
  async suggest(token: string, model: (typeof models)[number], prompt: string) {
    const query = new URLSearchParams({ model, prompt, lang: 'en' })
    const response = await this.http(origin + 'generate-image/suggest-tags?' + query, {
      headers: token ? this.headers(token) : { Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
      redirect: 'error'
    })
    const data = JSON.parse((await body(response, MB)).toString('utf8'))
    const list = Array.isArray(data) ? data : data?.tags
    return z
      .array(z.object({ tag: z.string().min(1).max(200) }))
      .parse(list)
      .slice(0, 16)
      .map(({ tag }) => tag)
  }
  // Exactly one POST per consumed ticket. Never resend a timed-out or unreadable operation.
  async generate(token: string, payload: string, upscale = false) {
    if (Buffer.byteLength(payload) > 36 * MB) throw Error('请求超过 36 MB，请减少参考图')
    const response = await this.http(origin + (upscale ? 'upscale' : 'generate-image'), {
      method: 'POST',
      headers: { ...this.headers(token), 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(240000),
      redirect: 'error',
      body: payload
    })
    return body(response, maxBody)
  }
}
