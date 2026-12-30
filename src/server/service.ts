import { randomInt } from 'node:crypto'
import { z } from 'zod'
import {
  action,
  canUpscale,
  emptyRecipe,
  fields,
  id,
  lockList,
  MAX_SEED,
  medium,
  models,
  recipe,
  type Job,
  type Preview
} from '../core/recipe.js'
import { buildRequest, captions, freezeDraft, upscaleRequest } from '../core/protocol.js'
import { Library, uuid, sessionId } from './library.js'
import { MB, decode64, normalizeImage, readPng, resize, encode } from './pixels.js'
import { NovelAI, ProviderError, tokenSchema, decodeResponse } from './transport.js'

const rev = z.int().min(0)
const offset = rev.max(1000000).default(0)
const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('state'), known: rev.optional() }),
  z.strictObject({
    op: z.literal('save'),
    rev,
    draft: recipe,
    locks: lockList,
    label: z.string().max(100).optional()
  }),
  z.strictObject({
    op: z.literal('review'),
    rev,
    id,
    keys: z.array(z.enum(fields)).max(fields.length).nullable()
  }),
  z.strictObject({ op: z.literal('reset'), rev }),
  z.strictObject({ op: z.literal('versions') }),
  z.strictObject({ op: z.literal('version'), rev }),
  z.strictObject({
    op: z.literal('snippet'),
    id: id.optional(),
    name: z.string().trim().min(1).max(50),
    text: z.string().trim().min(1).max(3000)
  }),
  z.strictObject({ op: z.literal('removeSnippet'), id }),
  z.strictObject({
    op: z.literal('upload'),
    mask: z.boolean().default(false),
    data: z.string().max(23 * MB),
    name: z.string().trim().min(1).max(160)
  }),
  z.strictObject({ op: z.literal('image'), id, thumb: z.boolean().default(false) }),
  z.strictObject({ op: z.literal('picture'), id }),
  z.strictObject({ op: z.literal('shareForVision'), id }),
  z.strictObject({ op: z.literal('star'), id, star: z.boolean() }),
  z.strictObject({ op: z.literal('history'), offset, id: id.optional() }),
  z.strictObject({
    op: z.literal('gallery'),
    offset,
    filter: z.enum(['all', 'star', 'upload', 'result']).default('all'),
    search: z.string().max(200).default('')
  }),
  z.strictObject({ op: z.literal('connect'), token: z.string().max(4096) }),
  z.strictObject({ op: z.literal('balance'), token: tokenSchema.optional() }),
  z.strictObject({
    op: z.literal('suggest'),
    model: z.enum(models),
    prompt: z.string().trim().min(1).max(100)
  }),
  z.strictObject({ op: z.literal('preview'), rev, upscale: id.optional() }),
  z.strictObject({ op: z.literal('confirm'), ticket: id }),
  z.strictObject({ op: z.literal('recover'), id }),
  z.strictObject({ op: z.literal('acknowledge'), id })
])
export function publicError(error: unknown) {
  if (error instanceof z.ZodError) {
    const path = error.issues[0].path.join('.')
    return '请核对输入' + (path ? ' · ' + path : '') + '，数值或格式不符合要求'
  }
  // Do not relay upstream bodies, local paths, stack traces or arbitrary fetch errors.
  if (error instanceof ProviderError) return error.message
  if (error instanceof Error && /[\u3400-\u9fff]/u.test(error.message)) return error.message.slice(0, 320)
  return '处理失败，请检查本地存储、连接和请求参数'
}
export class Studio {
  private tokens = new Map<string, string>()
  private tickets = new Map<string, Preview>()
  private vision = new Map<string, { id: string; grant: string; expires: number }>()
  private pending = new Set<Promise<void>>()
  private readonly fallback: string
  constructor(
    readonly db: Library,
    private api = new NovelAI(),
    token = process.env.NOVELAI_TOKEN ?? ''
  ) {
    this.fallback = tokenSchema.safeParse(token).data ?? ''
  }
  private key(sid: string) {
    return this.tokens.get(sid) ?? this.fallback
  }
  private connection(sid: string) {
    return this.tokens.has(sid) ? 'session' : this.fallback ? 'environment' : 'none'
  }
  state(sid: string) {
    return { ...this.db.state(sid, !!this.key(sid)), connection: this.connection(sid) }
  }
  async settle() {
    await Promise.allSettled([...this.pending])
  }
  async close() {
    this.tokens.clear()
    this.tickets.clear()
    this.vision.clear()
    await this.settle()
    this.db.close()
  }
  takeImage(sid: string, grant: string) {
    const entry = this.vision.get(sid)
    if (!entry || entry.grant !== grant || entry.expires <= Date.now())
      throw Error('没有有效的看图授权。请作者重新在图片详情中选择「AI 看图」。')
    this.vision.delete(sid)
    const image = readPng(this.db.bytes(sid, entry.id))
    const scale = Math.min(1, 768 / Math.max(image.width, image.height))
    const data = encode(
      resize(
        image,
        Math.max(1, Math.round(image.width * scale)),
        Math.max(1, Math.round(image.height * scale))
      )
    )
    return { id: entry.id, data }
  }
  private preview(sid: string, rev: number, upscale?: string): Preview {
    const { draft } = this.db.desk(sid, rev)
    const base = { ticket: uuid(), revision: rev, expires: Date.now() + 180000 }
    let view: Preview
    if (upscale) {
      const image = this.db.picture(sid, upscale)
      if (!canUpscale(image))
        throw Error('超分原图每边需在 32 至 24,576 像素内，总像素最多 3,145,728，不能使用蒙版')
      const snapshot = {
        ...emptyRecipe(),
        source: upscale,
        model: models[1],
        title: image.name.slice(0, 90) + ' · 2×',
        width: image.width * 2,
        height: image.height * 2
      }
      view = {
        ...base,
        action: 'upscale',
        model: snapshot.model,
        width: snapshot.width,
        height: snapshot.height,
        prompt: '',
        negative: '',
        seed: null,
        samples: 1,
        steps: null,
        recipe: snapshot
      }
    } else {
      const snapshot = freezeDraft(draft, randomInt(MAX_SEED + 1))
      const { prompt, negative } = captions(snapshot)
      view = {
        ...base,
        action: action(snapshot),
        model: snapshot.model,
        width: snapshot.width,
        height: snapshot.height,
        prompt,
        negative,
        seed: snapshot.seed,
        samples: snapshot.samples,
        steps: medium(snapshot) ? 14 : snapshot.steps,
        recipe: snapshot
      }
    }
    for (const [key, item] of this.tickets) if (item.expires < Date.now()) this.tickets.delete(key)
    this.tickets.set(sid, view)
    return structuredClone(view)
  }
  private prepare(sid: string, job: Job) {
    const d = job.recipe
    const image = (id: string, kind: 'source' | 'mask' | 'reference' | 'upscale') =>
      normalizeImage(this.db.bytes(sid, id), kind, d.width, d.height)
    if (job.action === 'upscale') return JSON.stringify(upscaleRequest(image(d.source!, 'upscale')))
    const media = {
      source: d.source ? image(d.source, 'source') : undefined,
      mask: d.mask ? image(d.mask, 'mask') : undefined,
      references: d.references.map((ref) => image(ref.image, 'reference'))
    }
    const body = JSON.stringify(buildRequest(d, media))
    if (Buffer.byteLength(body) > 36 * MB) throw Error('请求超过 36 MB，请减少参考图')
    return body
  }
  private confirm(sid: string, ticket: string) {
    const view = this.tickets.get(sid)
    if (!view || view.ticket !== ticket || view.expires <= Date.now())
      throw Error('本次确认已用过或过期，请重新预览')
    this.tickets.delete(sid)
    const token = this.key(sid)
    if (!token) throw Error('请先连接 NovelAI')
    this.db.desk(sid, view.revision)
    const job: Job = {
      id: ticket,
      action: view.action,
      recipe: view.recipe,
      created: Date.now(),
      status: 'running',
      message: '',
      images: []
    }
    const payload = this.prepare(sid, job)
    // Persist the used ticket before network I/O. Returning immediately lets the author continue editing.
    this.db.begin(sid, job, view.revision)
    const task = this.submit(sid, job, token, payload)
    this.pending.add(task)
    const done = () => this.pending.delete(task)
    void task.then(done, done)
  }
  private async submit(sid: string, job: Job, token: string, payload: string) {
    let received = false
    try {
      const data = await this.api.generate(token, payload, job.action === 'upscale')
      this.db.storeReceipt(sid, job.id, data)
      received = true
      await this.import(sid, job, data)
    } catch (e) {
      if (e instanceof ProviderError && e.status >= 400 && e.status < 500 && e.status !== 408)
        this.db.fail(sid, job.id, 'failed', e.message)
      else
        this.db.fail(
          sid,
          job.id,
          'unknown',
          received
            ? '回执已经保存，图片尚未成功导入。请尝试从本地恢复。'
            : '连接中断或服务未返回完整结果，可能已扣费。请核对 NovelAI 记录，本次不会自动重发。'
        )
    }
  }
  private async import(sid: string, job: Job, data: Buffer) {
    const images = await decodeResponse(data, { ...job.recipe, upscale: job.action === 'upscale' })
    this.db.complete(sid, job, images)
  }
  async dispatch(session: string, input: unknown): Promise<unknown> {
    const sid = sessionId.parse(session)
    const cmd = command.parse(input)
    if (this.db.stamp(sid) < 0) this.db.ensure(sid)
    this.db.timeout()
    switch (cmd.op) {
      case 'state':
        if (this.db.stamp(sid) === cmd.known)
          return { unchanged: true, configured: !!this.key(sid), connection: this.connection(sid) }
        break
      case 'save':
        this.db.save(sid, cmd.rev, cmd.draft, [...new Set(cmd.locks)], cmd.label)
        break
      case 'review':
        this.db.review(sid, cmd.rev, cmd.id, cmd.keys)
        break
      case 'reset':
        this.db.reset(sid, cmd.rev)
        break
      case 'versions':
        return this.db.versions(sid)
      case 'version':
        return this.db.version(sid, cmd.rev)
      case 'snippet':
      case 'removeSnippet':
        this.db.snippet(sid, cmd)
        break
      case 'upload':
        return this.db.upload(sid, cmd.name, decode64(cmd.data, 16 * MB), cmd.mask)
      case 'gallery':
        return this.db.gallery(sid, cmd.offset, cmd.filter, cmd.search)
      case 'picture':
        return this.db.picture(sid, cmd.id)
      case 'shareForVision': {
        if (this.db.picture(sid, cmd.id).kind === 'mask') throw Error('请从画库选择一张图片')
        const grant = uuid()
        this.vision.set(sid, { id: cmd.id, grant, expires: Date.now() + 600000 })
        return { grant }
      }
      case 'history':
        return this.db.history(sid, cmd.offset, cmd.id)
      case 'image':
        return this.db.bytes(sid, cmd.id, cmd.thumb).toString('base64')
      case 'star':
        this.db.star(sid, cmd.id, cmd.star)
        break
      case 'connect': {
        this.tickets.delete(sid)
        if (!cmd.token.trim()) this.tokens.delete(sid)
        else {
          const token = tokenSchema.safeParse(cmd.token)
          if (!token.success) throw Error('令牌格式不正确，请粘贴单独的 API Token')
          this.tokens.set(sid, token.data)
        }
        break
      }
      case 'suggest':
        try {
          return await this.api.suggest(this.key(sid), cmd.model, cmd.prompt)
        } catch (e) {
          if (e instanceof ProviderError) throw e
          throw Error('标签查询失败，请检查令牌与网络连接')
        }
      case 'balance': {
        const token = cmd.token ?? this.key(sid)
        if (!token) throw Error('请先输入令牌或连接 NovelAI')
        try {
          return await this.api.balance(token)
        } catch (e) {
          if (e instanceof ProviderError) throw e
          throw Error('无法读取余额，请检查网络连接或稍后重试')
        }
      }
      case 'preview':
        return this.preview(sid, cmd.rev, cmd.upscale)
      case 'confirm':
        this.confirm(sid, cmd.ticket)
        break
      case 'acknowledge':
        this.db.acknowledge(sid, cmd.id)
        break
      case 'recover': {
        const receipt = this.db.receipt(sid, cmd.id)
        const job = this.db.history(sid, 0, cmd.id)[0]
        try {
          await this.import(sid, job, receipt)
        } catch {
          throw Error('仍无法解析本地回执。请核对账户，不会再次调用生成接口。')
        }
        break
      }
    }
    return this.state(sid)
  }
}
