import { tagFragment, type TagResults } from '../core/tags.js'
import { localTags, mergeTags } from './tags.js'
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
  mediaIds,
  models,
  opusExceptions,
  opusStatus,
  recipe,
  type Job,
  type Preview
} from '../core/recipe.js'
import { buildRequest, captions, freezeDraft, upscaleRequest } from '../core/protocol.js'
import { comicBook, comicRecipe, type ComicTarget } from '../core/comic.js'
import { Library, uuid, sessionId, type DrawRequest } from './library.js'
import { MB, decode64, encode, normalizeImage, readPng, thumbnail } from './pixels.js'
import { NovelAI, ProviderError, tokenSchema, decodeResponse } from './transport.js'

const rev = z.int().min(0)
const offset = rev.max(1000000).default(0)
const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('hasDesk') }),
  z.strictObject({ op: z.literal('attachment'), id }),
  z.strictObject({ op: z.literal('state'), known: rev.optional() }),
  z.strictObject({ op: z.literal('workspace'), mode: z.enum(['general', 'comic']) }),
  z.strictObject({ op: z.literal('comicSave'), rev, book: comicBook }),
  z.strictObject({ op: z.literal('comicReview'), rev, id, accept: z.boolean() }),
  z.strictObject({ op: z.literal('comicVersions') }),
  z.strictObject({ op: z.literal('comicVersion'), rev }),
  z.strictObject({ op: z.literal('comicRestore'), rev, from: rev }),
  z.strictObject({ op: z.literal('comicPreview'), rev, page: id, panel: id.optional() }),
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
    comic: z.boolean().default(false),
    mask: z.boolean().default(false),
    data: z.string().max(23 * MB),
    name: z.string().trim().min(1).max(160)
  }),
  z.strictObject({
    op: z.literal('image'),
    id,
    thumb: z.union([z.boolean(), z.literal('chat')]).default(false)
  }),
  z.strictObject({ op: z.literal('picture'), id }),
  z.strictObject({ op: z.literal('shareForVision'), id }),
  z.strictObject({ op: z.literal('star'), id, star: z.boolean() }),
  z.strictObject({ op: z.literal('history'), offset, id: id.optional() }),
  z.strictObject({
    op: z.literal('gallery'),
    comic: z.boolean().default(false),
    offset,
    filter: z.enum(['all', 'star', 'upload', 'result']).default('all'),
    search: z.string().max(200).default('')
  }),
  z.strictObject({ op: z.literal('connect'), token: z.string().max(4096) }),
  z.strictObject({ op: z.literal('direct'), enabled: z.boolean() }),
  z.strictObject({ op: z.literal('balance'), token: tokenSchema.optional() }),
  z.strictObject({
    op: z.literal('tags'),
    model: z.enum(models),
    query: z.string().trim().min(1).max(60).refine(tagFragment),
    online: z.boolean().default(false),
    limit: z.int().min(1).max(16).default(8)
  }),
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
function drawingReceipt(job: Job, reused: boolean) {
  const image = job.images[0]
  return {
    status: job.status,
    job: job.id,
    reused,
    draftRev: job.draftRev ?? undefined,
    synced: image ? job.draftRev != null : undefined,
    message: job.message || (job.status === 'running' ? '已提交，请等待画库更新，不要重复提交' : undefined),
    image,
    model: job.recipe.model,
    steps: medium(job.recipe) ? 14 : job.recipe.steps,
    seed: image?.seed ?? job.recipe.seed
  }
}
export class Studio {
  private tokens = new Map<string, string>()
  private direct = new Map<string, { since: number }>()
  private tickets = new Map<string, Preview & { switched: number }>()
  private vision = new Map<string, { id: string; grant: string; expires: number; switched: number }>()
  private pending = new Set<Promise<unknown>>()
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
    return {
      ...this.db.state(sid, !!this.key(sid)),
      connection: this.connection(sid),
      direct: this.directEnabled(sid)
    }
  }
  async settle() {
    await Promise.allSettled([...this.pending])
  }
  async close() {
    this.tokens.clear()
    this.direct.clear()
    this.tickets.clear()
    this.vision.clear()
    await this.settle()
    this.db.close()
  }
  takeImage(sid: string, grant: string) {
    const entry = this.vision.get(sid)
    if (
      !entry ||
      entry.grant !== grant ||
      entry.expires <= Date.now() ||
      entry.switched !== this.db.comics.since(sid)
    )
      throw Error('没有有效的看图授权。请作者重新在图片详情中选择「在主对话中引用」里的「分享预览」。')
    this.vision.delete(sid)
    const image = readPng(this.db.bytes(sid, entry.id))
    const data = thumbnail(image, 768)
    return { id: entry.id, data }
  }
  // Uploads, masks and image-derived results still require an explicit share.
  drawingPreview(sid: string, image?: string) {
    if (this.db.comics.active(sid) && !image) throw Error('漫画模式请指定要查看的候选图')
    const id = image ?? this.db.latestDrawing(sid)
    if (!id) throw Error('当前会话还没有可查看的文生图')
    const pic = this.db.picture(sid, id)
    if (this.db.comics.ownsImage(id) !== this.db.comics.active(sid))
      throw Error('请在图片所属的模式中回看成图')
    const job = pic.kind === 'result' && pic.job && this.db.history(sid, 0, pic.job)[0]
    if (!job || job.action !== 'generate' || mediaIds(job.recipe).length)
      throw Error('这张图需要作者在画台选择「分享预览」，不要尝试从文件或数据库读取')
    return { id, data: thumbnail(readPng(this.db.bytes(sid, id)), 1280) }
  }
  private preview(sid: string, rev: number, upscale?: string, comic?: ComicTarget): Preview {
    this.db.comics.assertMode(sid, !!comic)
    const draft = comic
      ? comicRecipe(this.db.comics.read(sid, rev).book, comic)
      : this.db.desk(sid, rev).draft
    const base = { ticket: uuid(), revision: rev, expires: Date.now() + 180000 }
    let view: Preview
    if (upscale) {
      if (this.db.comics.ownsImage(upscale)) throw Error('请在漫画模式中使用漫画素材')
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
        ...(comic ? { comic } : {}),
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
    this.tickets.set(sid, { ...view, switched: this.db.comics.since(sid) })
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
    if (
      !view ||
      view.ticket !== ticket ||
      view.expires <= Date.now() ||
      view.switched !== this.db.comics.since(sid)
    )
      throw Error('本次确认已用过或过期，请重新预览')
    this.tickets.delete(sid)
    const token = this.key(sid)
    if (!token) throw Error('请先连接 NovelAI')
    this.db.comics.assertMode(sid, !!view.comic)
    if (view.comic) this.db.comics.read(sid, view.revision)
    else this.db.desk(sid, view.revision)
    void this.start(sid, token, view, view.revision)
  }
  private track<T>(task: Promise<T>) {
    this.pending.add(task)
    const done = () => this.pending.delete(task)
    void task.then(done, done)
    return task
  }
  private start(
    sid: string,
    token: string,
    view: Pick<Preview, 'ticket' | 'action' | 'recipe' | 'comic'>,
    revision: number,
    request?: DrawRequest
  ) {
    const job: Job = {
      id: view.ticket,
      action: view.action,
      recipe: view.recipe,
      created: Date.now(),
      status: 'running',
      message: '',
      images: []
    }
    const payload = this.prepare(sid, job)
    // Claim a ticket and (for chat) the originating message before the only billable POST.
    this.db.begin(sid, job, revision, request, view.comic)
    return this.track(this.submit(sid, job, token, payload))
  }
  directEnabled(sid: string) {
    return this.direct.has(sid) && !this.db.comics.active(sid)
  }
  directStatus(sid: string, request?: DrawRequest) {
    const permission = this.direct.get(sid)
    const now = Date.now()
    let reason = ''
    const comic = this.db.comics.active(sid)
    if (comic) reason = '漫画模式暂停直出。整理分镜或返修建议请用 nai_storyboard，仅作者能在画台确认出图。'
    else if (!permission) reason = '本会话未开启「Opus 直出」。需要成图时可在主对话输入框旁开启。'
    else if (!request) reason = '本轮不适合自动出图。按用户意图回答或提供所需方案，不要索要出图口令。'
    else if (
      request.time < Math.max(permission.since, this.db.comics.since(sid)) ||
      request.time > now ||
      now - request.time > 600000
    )
      reason = '本轮消息已过期或早于直出开启时间，不能追溯生成。'
    const previous = !reason && request ? this.db.chatJob(sid, request.id) : undefined
    if (previous) reason = '本条指令已经提交，不再生成'
    return {
      enabled: !!permission && !comic,
      allowed: !reason,
      reason: reason || undefined,
      previous: previous ? drawingReceipt(previous, true) : undefined,
      next: !reason
        ? '绘图、画面描述、选择方案或续改默认用 nai_generate 一次，直接交付成图，不提案、不确认。纯讨论、只要文字、无关任务不生成。'
        : undefined,
      limits: comic
        ? '分镜提案由作者审阅，生成本格或整页试稿均需在漫画模式中单独确认。'
        : '每条消息限一张文生图，最多 1,048,576 像素、28 步。成功后同步可编辑画稿，保留锁定项和等待期间的手动修改。'
    }
  }
  // Only the DSH tool adapter can supply a live request. There is deliberately
  // no RPC accepting message IDs, authorization flags or raw generation payloads.
  generateDirect(
    sid: string,
    input: unknown,
    signal: AbortSignal,
    current: () => Promise<DrawRequest | undefined>
  ) {
    return this.track(this.draw(sid, input, signal, current))
  }
  private async draw(
    sid: string,
    input: unknown,
    signal: AbortSignal,
    current: () => Promise<DrawRequest | undefined>
  ) {
    const request = await current()
    signal.throwIfAborted()
    this.db.timeout()
    const permission = this.direct.get(sid)
    const status = this.directStatus(sid, request)
    if (status.previous) return status.previous
    if (!request || !status.allowed) throw Error(status.reason)
    const token = this.key(sid)
    if (!token) throw Error('请先在画台连接 NovelAI')
    const { base, draft, idea } = this.db.directDraft(sid, input, request)
    const recipe = freezeDraft(draft, randomInt(MAX_SEED + 1))
    const view = {
      ticket: uuid(),
      action: 'generate' as const,
      recipe,
      width: recipe.width,
      height: recipe.height,
      samples: recipe.samples,
      steps: medium(recipe) ? 14 : recipe.steps
    }
    const exceptions = opusExceptions(view)
    if (exceptions.length) throw Error(exceptions.join('、') + '不在 Opus 直出范围，可在画台手动预览并生成')
    const account = await this.api.balance(token).catch((e) => {
      if (e instanceof ProviderError) throw e
      throw Error('无法核实 Opus 额度，本次未出图')
    })
    const coverage = opusStatus(account, view)
    if (!coverage || coverage.warn)
      throw Error((coverage?.text ?? '未确认有效的 Opus 订阅。') + '本次未出图，请在画台核对账户。')
    const live = await current()
    signal.throwIfAborted()
    if (live?.id !== request.id || permission !== this.direct.get(sid) || token !== this.key(sid))
      throw Error('出图授权已变更，本次未提交')
    const check = this.directStatus(sid, live)
    if (check.previous) return check.previous
    if (!check.allowed) throw Error(check.reason)
    // Once sent, finish storing the response even if the conversation stops.
    await this.start(sid, token, view, base, { ...request, idea })
    return drawingReceipt(this.db.history(sid, 0, view.ticket)[0], false)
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
    if (cmd.op === 'hasDesk') return this.db.stamp(sid) >= 0
    if ((cmd.op === 'state' && cmd.known === undefined) || this.db.stamp(sid) < 0) this.db.ensure(sid)
    this.db.timeout()
    switch (cmd.op) {
      case 'workspace':
        if (this.db.comics.switch(sid, cmd.mode === 'comic')) {
          this.tickets.delete(sid)
          this.vision.delete(sid)
          // A live Opus permission may resume, but never for a message
          // written in the other workspace or an in-flight balance check.
          if (this.direct.has(sid)) this.direct.set(sid, { since: Date.now() })
        }
        break
      case 'comicSave':
        this.db.comics.save(sid, cmd.rev, cmd.book)
        break
      case 'comicReview':
        this.db.comics.review(sid, cmd.id, cmd.rev, cmd.accept)
        break
      case 'comicVersions':
        return this.db.comics.versions(sid)
      case 'comicVersion':
        return this.db.comics.version(sid, cmd.rev)
      case 'comicRestore':
        this.db.comics.restore(sid, cmd.rev, cmd.from)
        break
      case 'comicPreview':
        return this.preview(sid, cmd.rev, undefined, { page: cmd.page, panel: cmd.panel })
      case 'state':
        if (this.db.stamp(sid) === cmd.known)
          return {
            unchanged: true,
            configured: !!this.key(sid),
            connection: this.connection(sid),
            direct: this.directEnabled(sid)
          }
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
        this.db.comics.assertMode(sid, false)
        this.db.snippet(sid, cmd)
        break
      case 'upload':
        if (cmd.comic && cmd.mask) throw Error('漫画选图不能使用蒙版')
        return this.db.upload(sid, cmd.name, decode64(cmd.data, 16 * MB), cmd.mask, cmd.comic)
      case 'gallery':
        if (cmd.comic) this.db.comics.assertMode(sid, true)
        return this.db.gallery(sid, cmd.offset, cmd.filter, cmd.search, cmd.comic)
      case 'picture':
        return this.db.picture(sid, cmd.id)
      case 'attachment': {
        // Re-encode only the pixels. Original files can carry prompts, seeds and other metadata.
        const bytes = encode(readPng(this.db.bytes(sid, cmd.id)))
        if (bytes.length > 16 * MB) throw Error('图片过大，请下载后缩小再添加')
        return bytes.toString('base64')
      }
      case 'shareForVision': {
        if (this.db.picture(sid, cmd.id).kind === 'mask') throw Error('请从画库选择一张图片')
        this.db.comics.assertMode(sid, this.db.comics.ownsImage(cmd.id))
        const grant = uuid()
        this.vision.set(sid, {
          id: cmd.id,
          grant,
          expires: Date.now() + 600000,
          switched: this.db.comics.since(sid)
        })
        return { grant }
      }
      case 'history':
        if (cmd.id) this.db.comics.assertMode(sid, this.db.comics.ownsJob(sid, cmd.id))
        return this.db.history(sid, cmd.offset, cmd.id, this.db.comics.active(sid))
      case 'image':
        if (cmd.thumb === 'chat')
          return thumbnail(readPng(this.db.bytes(sid, cmd.id)), 720).toString('base64')
        return this.db.bytes(sid, cmd.id, cmd.thumb).toString('base64')
      case 'star':
        this.db.comics.assertMode(sid, this.db.comics.ownsImage(cmd.id))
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
        this.direct.delete(sid)
        break
      }
      case 'direct': {
        if (cmd.enabled) {
          this.db.comics.assertMode(sid, false)
          if (!this.key(sid)) throw Error('请先在画台连接 NovelAI')
          this.direct.set(sid, { since: Date.now() })
        } else this.direct.delete(sid)
        break
      }
      case 'tags': {
        const local = localTags(cmd.query)
        const result: TagResults = { matches: local.slice(0, cmd.limit), online: 'off' }
        if (cmd.online) {
          try {
            const official = await this.api.suggest(this.key(sid), cmd.model, cmd.query)
            result.matches = mergeTags(cmd.query, local, official, cmd.limit)
            result.online = 'ok'
          } catch {
            result.online = 'unavailable'
          }
        }
        return result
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
        this.db.comics.assertMode(sid, this.db.comics.ownsJob(sid, cmd.id))
        this.db.acknowledge(sid, cmd.id)
        break
      case 'recover': {
        this.db.comics.assertMode(sid, this.db.comics.ownsJob(sid, cmd.id))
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
