import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import {
  diff,
  directInput,
  emptyRecipe,
  fieldNames,
  issues,
  lockedKeys,
  mediaIds,
  proposalInput,
  recipe,
  type Candidate,
  type Field,
  type Fragment,
  type Group,
  type Job,
  type Picture,
  type Recipe,
  type StudioState
} from '../core/recipe.js'
import { encode, makeMask, MB, readPng, thumbnail } from './pixels.js'
import type { ResultImage } from './transport.js'
import type { ComicTarget } from '../core/comic.js'
import { ComicStore } from './comics.js'

export const sessionId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\x00-\x1f]+$/)
export const uuid = () => randomUUID().replaceAll('-', '')
const conflict = '草稿已在另一处更新，请先重新载入并核对修改'
const pictureFields = 'id,name,width,height,kind,seed,created,star,job'
type Row = { rev: number; stamp: number; draft: string; locks: string }
export type DrawRequest = { id: string; time: number; base?: number; idea?: string }
type RawJob = Omit<Job, 'recipe' | 'images' | 'recoverable' | 'direct'> & {
  recipe: string
  recoverable: number
  direct: number
}
type RawPicture = Omit<Picture, 'star'> & { star: number }
const picture = (row: RawPicture): Picture => ({ ...row, star: !!row.star })
const readRecipe = (s: string): Recipe => recipe.parse(JSON.parse(s))
const promptEdit = z.strictObject({
  base: z.int().nonnegative(),
  changes: recipe.pick({ prompt: true, negative: true, characters: true, useCoordinates: true }).partial()
})
const limitBytes = (v: unknown, n: number) => {
  if (Buffer.byteLength(JSON.stringify(v)) > n) throw Error('草稿内容太长，请精简后再试')
}

export class Library {
  private db: DatabaseSync
  readonly comics: ComicStore
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    this.db.exec(
      'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;'
    )
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS desks(
        sid TEXT PRIMARY KEY, rev INTEGER NOT NULL DEFAULT 0, stamp INTEGER NOT NULL DEFAULT 0,
        draft TEXT NOT NULL, locks TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS snapshots(
        sid TEXT NOT NULL REFERENCES desks, rev INTEGER NOT NULL, created INTEGER NOT NULL,
        label TEXT NOT NULL, draft TEXT NOT NULL, PRIMARY KEY(sid,rev)
      );
      CREATE TABLE IF NOT EXISTS ideas(
        sid TEXT NOT NULL REFERENCES desks, id TEXT PRIMARY KEY, base INTEGER NOT NULL,
        title TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL, original TEXT NOT NULL, draft TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
      );
      CREATE INDEX IF NOT EXISTS ideas_pending ON ideas(sid,status,created);
      CREATE TABLE IF NOT EXISTS snippets(
        sid TEXT NOT NULL REFERENCES desks, id TEXT PRIMARY KEY, name TEXT NOT NULL,
        text TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(sid,name)
      );
      CREATE TABLE IF NOT EXISTS jobs(
        sid TEXT NOT NULL REFERENCES desks, id TEXT PRIMARY KEY, created INTEGER NOT NULL, action TEXT NOT NULL,
        status TEXT NOT NULL, recipe TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', receipt BLOB, acknowledged INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS jobs_by_session ON jobs(sid,created);
      CREATE UNIQUE INDEX IF NOT EXISTS serial_requests ON jobs(status) WHERE status='running';
      CREATE TABLE IF NOT EXISTS chat_draws(
        sid TEXT NOT NULL REFERENCES desks, request TEXT NOT NULL, job TEXT NOT NULL UNIQUE REFERENCES jobs,
        base_rev INTEGER, draft_rev INTEGER, PRIMARY KEY(sid,request)
      );
      CREATE TABLE IF NOT EXISTS pictures(
        sid TEXT NOT NULL REFERENCES desks, id TEXT PRIMARY KEY, name TEXT NOT NULL, width INTEGER NOT NULL,
        height INTEGER NOT NULL, kind TEXT NOT NULL, seed INTEGER, created INTEGER NOT NULL, star INTEGER NOT NULL DEFAULT 0,
        job TEXT REFERENCES jobs, raw BLOB NOT NULL, thumb BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pictures_by_session ON pictures(sid,created);
      CREATE INDEX IF NOT EXISTS pictures_by_job ON pictures(sid,job)
    `)
    // Earlier versions only linked the user message to its job. Keep those
    // rows distinguishable from jobs submitted against the initial revision.
    const columns = this.all<{ name: string }>('PRAGMA table_info(chat_draws)')
    if (!columns.some((c) => c.name === 'base_rev'))
      this.db.exec('ALTER TABLE chat_draws ADD COLUMN base_rev INTEGER')
    if (!columns.some((c) => c.name === 'draft_rev'))
      this.db.exec('ALTER TABLE chat_draws ADD COLUMN draft_rev INTEGER')
    this.comics = new ComicStore(this.db, (work) => this.atomic(work))
  }
  close() {
    this.db.close()
  }
  private all<T>(query: string, ...args: SQLInputValue[]) {
    return this.db.prepare(query).all(...args) as T[]
  }
  private one<T>(query: string, ...args: SQLInputValue[]) {
    return this.db.prepare(query).get(...args) as T | undefined
  }
  private run(query: string, ...args: SQLInputValue[]) {
    return this.db.prepare(query).run(...args).changes
  }
  private atomic<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  ensure(sid: string) {
    sessionId.parse(sid)
    if (this.run('INSERT OR IGNORE INTO desks(sid,draft) VALUES(?,?)', sid, JSON.stringify(emptyRecipe())))
      return
    // Upgrade an untouched pre-sync desk on first use only. A reset or any
    // manual save has a nonzero revision and must never resurrect an old job.
    const old = this.one<{ job: string | null }>(
      `SELECT CASE WHEN c.job IS NOT NULL AND c.base_rev IS NULL THEN j.id END AS job
       FROM desks d JOIN jobs j ON j.sid=d.sid
       LEFT JOIN chat_draws c ON c.job=j.id AND c.sid=j.sid
       WHERE d.sid=? AND d.rev=0 AND j.status='success' AND NOT EXISTS(SELECT 1 FROM comic_jobs WHERE job=j.id)
       ORDER BY j.created DESC,j.rowid DESC LIMIT 1`,
      sid
    )
    const jobId = old?.job
    if (jobId)
      this.atomic(() => {
        const current = this.desk(sid)
        // The old blank desk used guidance 7. Only accept the two known defaults.
        if (
          current.rev ||
          current.locks.length ||
          diff(
            current.draft.guidance === 7 ? { ...emptyRecipe(), guidance: 7 } : emptyRecipe(),
            current.draft
          ).length
        )
          return
        const job = this.history(sid, 0, jobId)[0]
        if (job?.images[0]) this.syncDrawing(sid, job, job.images[0].seed, 0)
      })
  }
  desk(sid: string, rev?: number) {
    const row = this.one<Row>('SELECT * FROM desks WHERE sid=?', sid)
    if (!row) throw Error('会话不存在，请重新打开画台')
    if (rev !== undefined && rev !== row.rev) throw Error(conflict)
    return {
      rev: row.rev,
      stamp: row.stamp,
      draft: readRecipe(row.draft),
      locks: JSON.parse(row.locks) as Group[]
    }
  }
  private bump(sid: string) {
    this.run('UPDATE desks SET stamp=stamp+1 WHERE sid=?', sid)
  }
  stamp(sid: string) {
    return this.one<{ stamp: number }>('SELECT stamp FROM desks WHERE sid=?', sid)?.stamp ?? -1
  }
  private validateSources(sid: string, d: Recipe) {
    for (const key of mediaIds(d)) {
      const p = this.picture(sid, key)
      if (this.comics.ownsImage(key)) throw Error('请在漫画模式中使用漫画素材')
      if (
        (key === d.mask) !== (p.kind === 'mask') ||
        (key === d.mask && (key === d.source || d.references.some((r) => r.image === key)))
      )
        throw Error('底图、蒙版或参考图用途不匹配')
    }
  }
  private record(sid: string, d: Recipe, locks: Group[], rev: number, label: string) {
    limitBytes(d, 128 * 1024)
    this.validateSources(sid, d)
    const json = JSON.stringify(d)
    if (
      !this.run(
        'UPDATE desks SET draft=?,locks=?,rev=rev+1,stamp=stamp+1 WHERE sid=? AND rev=?',
        json,
        JSON.stringify(locks),
        sid,
        rev
      )
    )
      throw Error(conflict)
    this.run(
      'INSERT INTO snapshots(sid,rev,created,label,draft) VALUES(?,?,?,?,?)',
      sid,
      rev + 1,
      Date.now(),
      label,
      json
    )
    this.run('DELETE FROM snapshots WHERE sid=? AND rev<=?', sid, rev + 1 - 80)
  }
  reset(sid: string, rev: number) {
    this.atomic(() => {
      this.comics.assertMode(sid, false)
      this.desk(sid, rev)
      this.record(sid, emptyRecipe(), [], rev, '新画稿')
      this.run("UPDATE ideas SET status='dismissed' WHERE sid=? AND status='pending'", sid)
    })
  }
  save(sid: string, rev: number, draft: Recipe, locks: Group[], label = '手动编辑') {
    this.atomic(() => {
      this.comics.assertMode(sid, false)
      const now = this.desk(sid)
      if (now.rev !== rev) {
        // An input debounce can straddle the arrival of a drawing. Rebase only
        // across that one known sync, never across another editor's save.
        if (
          now.rev !== rev + 1 ||
          !this.one('SELECT 1 FROM chat_draws WHERE sid=? AND base_rev=? AND draft_rev=?', sid, rev, now.rev)
        )
          throw Error(conflict)
        const base = rev ? this.version(sid, rev) : emptyRecipe()
        const patch = Object.fromEntries(diff(base, draft).map((key) => [key, draft[key]]))
        draft = recipe.parse({ ...now.draft, ...patch })
      }
      if (!diff(now.draft, draft).length && JSON.stringify(now.locks) === JSON.stringify(locks)) return
      this.record(sid, draft, locks, now.rev, label)
    })
  }
  versions(sid: string) {
    return this.all<{ rev: number; created: number; label: string; title: string }>(
      "SELECT rev,created,label,json_extract(draft,'$.title') AS title FROM snapshots WHERE sid=? ORDER BY rev DESC",
      sid
    )
  }
  version(sid: string, rev: number) {
    const row = this.one<{ draft: string }>('SELECT draft FROM snapshots WHERE sid=? AND rev=?', sid, rev)
    if (!row) throw Error('未找到该版本')
    return readRecipe(row.draft)
  }
  ideas(sid: string, id?: string): Candidate[] {
    return this.all<{
      id: string
      base: number
      title: string
      reason: string
      created: number
      original: string
      draft: string
    }>(
      "SELECT * FROM ideas WHERE sid=? AND status='pending'" +
        (id ? ' AND id=?' : '') +
        ' ORDER BY created DESC, rowid ASC LIMIT 12',
      sid,
      ...(id ? [id] : [])
    ).map(({ id, base, title, reason, created, original, draft }) => ({
      id,
      base,
      title,
      reason,
      created,
      before: readRecipe(original),
      after: readRecipe(draft)
    }))
  }
  private agentEdit(sid: string, current: ReturnType<Library['desk']>, next: Recipe) {
    this.comics.assertMode(sid, false)
    const { draft, locks } = current
    const changed = diff(draft, next)
    const protectedFields = lockedKeys(locks)
    const locked = changed.filter((k) => protectedFields.has(k))
    if (locked.length) throw Error('不可修改作者锁定的字段 · ' + locked.map((k) => fieldNames[k]).join('、'))
    if (next.mask && next.source !== draft.source && next.mask === draft.mask)
      throw Error('更换底图后请解除原蒙版')
    this.validateSources(sid, next)
    limitBytes(next, 128 * 1024)
    const errors = issues(next)
    if (errors.length) throw Error(errors.map((v) => v.message).join('。'))
    return changed
  }
  editPrompt(sid: string, input: unknown) {
    const { base, changes } = promptEdit.parse(input)
    return this.atomic(() => {
      const current = this.desk(sid, base)
      const next = recipe.parse({ ...current.draft, ...changes })
      const changed = this.agentEdit(sid, current, next)
      if (changed.length) this.record(sid, next, current.locks, base, '对话修改提示词')
      return { base: base + Number(changed.length > 0), changed, generated: false }
    })
  }
  directDraft(sid: string, input: unknown, request: DrawRequest) {
    const { base, image, idea, changes } = directInput.parse(input)
    if (request.base !== undefined && request.base !== base)
      throw Error('画稿版本已变更，请作者重新发出绘图指令')
    if (request.idea && (idea !== request.idea || Object.keys(changes ?? {}).length))
      throw Error('请原样使用作者点选的方案，不能另改参数')
    if (image && idea) throw Error('请选择一张成图或一份方案作为起点')
    const current = this.desk(sid, base)
    const { draft, locks } = current
    let start = draft
    if (idea) {
      const proposal = this.ideas(sid, idea)[0]
      if (!proposal || proposal.base !== base) throw Error('方案已处理或版本已变更，请根据当前画稿重新构图')
      start = proposal.after
    } else if (image) {
      const pic = this.picture(sid, image)
      if (this.comics.ownsImage(image)) throw Error('漫画成图不能作为通用直出的起点')
      const job = pic.job && this.history(sid, 0, pic.job)[0]
      if (!job || job.action !== 'generate') throw Error('仅可沿用当前会话的文生图配方')
      start = { ...job.recipe, seed: pic.seed ?? job.recipe.seed }
    }
    if (mediaIds(draft).length || mediaIds(start).length)
      throw Error('对话直出不发送图片。请在画台确认带底图、蒙版或精确参考的请求')
    // Reapply the author's current locks before applying explicit changes.
    const preserved = Object.fromEntries([...lockedKeys(locks)].map((k) => [k, draft[k]]))
    const next = recipe.parse({ ...start, brief: draft.brief, ...preserved, ...changes, samples: 1 })
    this.agentEdit(sid, current, next)
    return { base, draft: next, idea }
  }
  propose(sid: string, input: unknown) {
    const { base, variants } = proposalInput.parse(input)
    return this.atomic(() => {
      const current = this.desk(sid, base)
      const { draft } = current
      const count = this.one<{ n: number }>(
        "SELECT count(*) AS n FROM ideas WHERE sid=? AND status='pending'",
        sid
      )!.n
      if (count + variants.length > 12) throw Error('待选方案上限为 12 个，请先在画台采纳或移除部分方案')
      const created = Date.now()
      const ideas = variants.map(({ title, reason, changes }) => {
        const next = recipe.parse({ ...draft, ...changes })
        const changed = this.agentEdit(sid, current, next)
        if (!changed.length) throw Error('没有修改内容，请仅提交有变化的字段')
        const id = uuid()
        this.run(
          'INSERT INTO ideas(sid,id,base,title,reason,created,original,draft) VALUES(?,?,?,?,?,?,?,?)',
          sid,
          id,
          base,
          title,
          reason,
          created,
          JSON.stringify(draft),
          JSON.stringify(next)
        )
        return { id, title, reason, changed }
      })
      this.bump(sid)
      return { base, ideas }
    })
  }
  review(sid: string, rev: number, id: string, keys: Field[] | null) {
    this.atomic(() => {
      this.comics.assertMode(sid, false)
      const item = this.ideas(sid, id)[0]
      if (!item) throw Error('方案已处理或不属于当前会话')
      if (keys) {
        const { draft, locks } = this.desk(sid, rev)
        const protect = lockedKeys(locks)
        const allowed = diff(item.before, item.after)
        const edited = diff(item.before, draft)
        const patch: Partial<Recipe> = {}
        if (!keys.length) throw Error('请选择要采纳的修改')
        for (const k of keys) {
          if (!allowed.includes(k) || protect.has(k)) throw Error('此项未变更或已锁定，请重新核对')
          if (edited.includes(k)) throw Error(fieldNames[k] + ' 已在提案后修改，请让 AI 按最新草稿调整')
          Object.assign(patch, { [k]: item.after[k] })
        }
        const next = recipe.parse({ ...draft, ...patch })
        if (next.mask && draft.source !== next.source && draft.mask === next.mask)
          throw Error('更换底图时请同时解除原蒙版')
        if (next.mask && draft.source !== item.before.source && next.source !== item.after.source)
          throw Error('底图已改变，请重新核对蒙版')
        const error = issues(next)[0]
        if (error) throw Error(error.message)
        this.record(sid, next, locks, rev, '采纳 · ' + item.title)
      } else this.bump(sid)
      this.run('UPDATE ideas SET status=? WHERE sid=? AND id=?', keys ? 'accepted' : 'dismissed', sid, id)
    })
  }
  snippets(sid: string) {
    return this.all<Fragment>('SELECT id,name,text FROM snippets WHERE sid=? ORDER BY created DESC', sid)
  }
  snippet(sid: string, command: { id?: string; name?: string; text?: string }) {
    this.atomic(() => {
      if (command.name && command.text) {
        const all = this.snippets(sid)
        if (all.length >= 60 && !command.id) throw Error('本会话可保存 60 个片段')
        if (all.some((s) => s.name === command.name && s.id !== command.id)) throw Error('已有同名片段')
        if (command.id) {
          if (
            !this.run(
              'UPDATE snippets SET name=?,text=? WHERE sid=? AND id=?',
              command.name,
              command.text,
              sid,
              command.id
            )
          )
            throw Error('片段不存在')
        } else
          this.run(
            'INSERT INTO snippets VALUES(?,?,?,?,?)',
            sid,
            uuid(),
            command.name,
            command.text,
            Date.now()
          )
      } else if (command.id) this.run('DELETE FROM snippets WHERE sid=? AND id=?', sid, command.id)
      this.bump(sid)
    })
  }
  picture(sid: string, id: string) {
    const p = this.one<RawPicture>('SELECT ' + pictureFields + ' FROM pictures WHERE sid=? AND id=?', sid, id)
    if (!p) throw Error('在本会话找不到这张图片')
    return picture(p)
  }
  bytes(sid: string, id: string, thumb = false) {
    const row = this.one<{ data: Uint8Array }>(
      'SELECT ' + (thumb ? 'thumb' : 'raw') + ' AS data FROM pictures WHERE sid=? AND id=?',
      sid,
      id
    )
    if (!row) throw Error('无法读取这张图，请重新选择')
    return Buffer.from(row.data)
  }
  star(sid: string, id: string, star: boolean) {
    this.atomic(() => {
      this.run('UPDATE pictures SET star=? WHERE sid=? AND id=?', star ? 1 : 0, sid, id)
      this.bump(sid)
    })
  }
  private putPicture(sid: string, pic: Picture, bytes: Buffer, thumb: Buffer) {
    this.run(
      'INSERT INTO pictures(sid,' + pictureFields + ',raw,thumb) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      sid,
      pic.id,
      pic.name,
      pic.width,
      pic.height,
      pic.kind,
      pic.seed,
      pic.created,
      pic.star ? 1 : 0,
      pic.job,
      bytes,
      thumb
    )
  }
  upload(sid: string, name: string, bytes: Buffer, mask = false, comic = false) {
    if (bytes.length > 16 * MB) throw Error('导入图片超过 16 MB')
    const pixels = readPng(bytes)
    const p: Picture = {
      id: uuid(),
      name,
      kind: mask ? 'mask' : 'upload',
      width: pixels.width,
      height: pixels.height,
      created: Date.now(),
      star: false,
      seed: null,
      job: null
    }
    const raw = encode(mask ? makeMask(pixels) : pixels),
      thumb = thumbnail(pixels)
    if (raw.length > 20 * MB) throw Error('转为 PNG 后图片过大，请先缩小原图')
    this.atomic(() => {
      this.comics.assertMode(sid, comic)
      this.putPicture(sid, p, raw, thumb)
      if (comic) this.comics.markImage(p.id)
      this.bump(sid)
    })
    return p
  }
  gallery(sid: string, offset = 0, filter = 'all', search = '', comic = false) {
    const where =
      filter === 'star'
        ? ' AND star=1'
        : filter === 'upload'
          ? " AND kind='upload'"
          : filter === 'result'
            ? ' AND job IS NOT NULL'
            : ''
    return this.all<RawPicture>(
      'SELECT ' +
        pictureFields +
        " FROM pictures WHERE sid=? AND kind!='mask'" +
        (comic ? ' AND EXISTS' : ' AND NOT EXISTS') +
        '(SELECT 1 FROM comic_images WHERE picture=pictures.id)' +
        where +
        ' AND instr(lower(name),lower(?))>0 ORDER BY created DESC,rowid DESC LIMIT 48 OFFSET ?',
      sid,
      search,
      offset
    ).map(picture)
  }
  // Number generated results independently from draft revisions. Uploads,
  // masks and enlarged copies must not shift "two versions ago".
  results(sid: string, offset = 0, limit = 10) {
    return this.all<{ image: string; name: string; seed: number | null; created: number; version: number }>(
      `SELECT id AS image, name, seed, created, row_number() OVER (ORDER BY created, rowid) AS version
        FROM pictures WHERE sid=? AND kind='result' AND job IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM comic_images WHERE picture=pictures.id)
        ORDER BY created DESC,rowid DESC LIMIT ? OFFSET ?`,
      sid,
      limit,
      offset
    ).map((row, i) => ({ ...row, back: offset + i }))
  }
  resultId(sid: string, back: number) {
    const found = this.results(sid, back, 1)[0]
    if (!found) throw Error('没有对应的成图版本，请用 nai_read 核对 versions')
    return found.image
  }
  // A later upload or upscale must not hide the recipe for a chat follow-up.
  latestDrawing(sid: string) {
    return this.one<{ id: string }>(
      `SELECT p.id FROM pictures p JOIN jobs j ON p.job=j.id AND p.sid=j.sid
       WHERE p.sid=? AND j.action='generate' AND json_array_length(j.recipe,'$.references')=0
       AND NOT EXISTS(SELECT 1 FROM comic_images WHERE picture=p.id)
       ORDER BY p.created DESC,p.rowid DESC LIMIT 1`,
      sid
    )?.id
  }
  history(sid: string, offset = 0, job?: string, comic = false): Job[] {
    const rows = this.all<RawJob>(
      'SELECT id,created,action,status,recipe,message,(receipt IS NOT NULL) AS recoverable,acknowledged,EXISTS(SELECT 1 FROM chat_draws WHERE job=jobs.id) AS direct,(SELECT draft_rev FROM chat_draws WHERE job=jobs.id) AS draftRev FROM jobs WHERE sid=?' +
        (job
          ? ' AND id=?'
          : (comic ? ' AND EXISTS' : ' AND NOT EXISTS') + '(SELECT 1 FROM comic_jobs WHERE job=jobs.id)') +
        ' ORDER BY created DESC,rowid DESC LIMIT 16 OFFSET ?',
      sid,
      ...(job ? [job] : []),
      offset
    )
    return rows.map((row) => ({
      ...row,
      recipe: readRecipe(row.recipe),
      recoverable: !!row.recoverable,
      direct: !!row.direct,
      images: this.all<RawPicture>(
        'SELECT ' + pictureFields + ' FROM pictures WHERE sid=? AND job=? ORDER BY rowid',
        sid,
        row.id
      ).map(picture)
    }))
  }
  state(sid: string, configured: boolean): StudioState {
    const current = this.desk(sid)
    const comic = this.comics.active(sid)
    const otherJob = this.one<{ status: 'running' | 'unknown' }>(
      "SELECT status FROM jobs WHERE sid=? AND (status='running' OR (status='unknown' AND acknowledged=0)) AND EXISTS(SELECT 1 FROM comic_jobs WHERE job=jobs.id) != ? LIMIT 1",
      sid,
      Number(comic)
    )?.status
    const uploads = this.gallery(sid, 0, 'upload').slice(0, 12)
    return {
      ...current,
      proposals: this.ideas(sid),
      snippets: this.snippets(sid),
      jobs: this.history(sid, 0, undefined, comic),
      ...(comic ? { comic: this.comics.state(sid) } : {}),
      ...(otherJob ? { otherJob } : {}),
      uploads,
      configured
    }
  }
  chatJob(sid: string, request: string) {
    const row = this.one<{ job: string }>(
      'SELECT job FROM chat_draws WHERE sid=? AND request=?',
      sid,
      request
    )
    return row ? this.history(sid, 0, row.job)[0] : undefined
  }
  begin(sid: string, job: Job, rev: number, request?: DrawRequest, comic?: ComicTarget) {
    recipe.parse(job.recipe)
    this.atomic(() => {
      this.comics.assertMode(sid, !!comic)
      if (!comic) this.desk(sid, rev)
      if (comic && request) throw Error('漫画模式仅支持手动确认')
      if (request && this.chatJob(sid, request.id)) throw Error('这条绘图指令已提交，请查看原生成记录')
      if (request?.idea && this.ideas(sid, request.idea)[0]?.base !== rev)
        throw Error('方案已处理或版本已变更，本次未出图')
      if (this.one("SELECT 1 FROM jobs WHERE status='running'"))
        throw Error('另有请求正在处理，完成后可再次确认')
      if (this.one("SELECT 1 FROM jobs WHERE sid=? AND status='unknown' AND acknowledged=0", sid))
        throw Error('上次生成结果未知，请先到历史记录核对，避免重复扣费')
      if (this.one('SELECT 1 FROM jobs WHERE id=?', job.id)) throw Error('本次确认已经使用')
      this.run(
        "INSERT INTO jobs(sid,id,created,action,status,recipe) VALUES(?,?,?,?,'running',?)",
        sid,
        job.id,
        job.created,
        job.action,
        JSON.stringify(job.recipe)
      )
      if (comic) this.comics.bind(sid, job.id, rev, comic)
      if (request)
        this.run(
          'INSERT INTO chat_draws(sid,request,job,base_rev) VALUES(?,?,?,?)',
          sid,
          request.id,
          job.id,
          rev
        )
      this.bump(sid)
    })
  }
  timeout(now = Date.now()) {
    const cutoff = now - 300000
    const row = this.one<{ sid: string; id: string }>(
      "SELECT sid,id FROM jobs WHERE status='running' AND created<?",
      cutoff
    )
    if (row) this.fail(row.sid, row.id, 'unknown', '生成中断，请核对账户记录。系统不会自动重发。')
  }
  acknowledge(sid: string, id: string) {
    this.atomic(() => {
      this.run("UPDATE jobs SET acknowledged=1 WHERE sid=? AND id=? AND status='unknown'", sid, id)
      this.bump(sid)
    })
  }
  receipt(sid: string, id: string) {
    const row = this.one<{ receipt: Uint8Array }>(
      "SELECT receipt FROM jobs WHERE sid=? AND id=? AND status='unknown' AND receipt IS NOT NULL",
      sid,
      id
    )
    if (!row) throw Error('本地没有可导入的回执')
    return Buffer.from(row.receipt)
  }
  storeReceipt(sid: string, id: string, data: Buffer) {
    this.run("UPDATE jobs SET receipt=? WHERE sid=? AND id=? AND status='running'", data, sid, id)
  }
  // Called inside the receipt transaction. Saving a result, making its
  // recipe editable and advancing the version are one observable change.
  private syncDrawing(sid: string, job: Job, seed: number | null, base: number) {
    const current = this.desk(sid)
    if (current.rev !== base) return
    const { draft, locks } = current
    const preserved = Object.fromEntries([...lockedKeys(locks)].map((k) => [k, draft[k]]))
    const next = { ...job.recipe, seed: seed ?? job.recipe.seed, brief: draft.brief, ...preserved }
    const changed = diff(draft, next).length > 0
    if (changed) this.record(sid, next, locks, base, '对话成图')
    this.run('UPDATE chat_draws SET draft_rev=? WHERE sid=? AND job=?', base + Number(changed), sid, job.id)
  }
  complete(sid: string, job: Job, images: ResultImage[]) {
    this.atomic(() => {
      const partial = images.length < job.recipe.samples
      if (
        !this.run(
          "UPDATE jobs SET status=?,message=?,receipt=NULL WHERE sid=? AND id=? AND status IN ('running','unknown')",
          partial ? 'partial' : 'success',
          partial ? '仅收到 ' + images.length + ' 张，已保留。不会自动补发。' : '',
          sid,
          job.id
        )
      )
        throw Error('该回执已经处理')
      for (const { index, width, height, seed, bytes, thumb } of images) {
        const pictureId = uuid()
        const name =
          (job.recipe.title || job.recipe.prompt.slice(0, 40) || '新画稿') +
          (images.length > 1 ? ' · ' + (index + 1) : '')
        this.putPicture(
          sid,
          {
            id: pictureId,
            name,
            width,
            height,
            seed,
            kind: job.action === 'upscale' ? 'upscale' : 'result',
            created: job.created,
            star: false,
            job: job.id
          },
          bytes,
          thumb
        )
        if (this.comics.ownsJob(sid, job.id)) this.comics.markImage(pictureId)
      }
      const chat = this.one<{ base: number | null }>(
        'SELECT base_rev AS base FROM chat_draws WHERE sid=? AND job=?',
        sid,
        job.id
      )
      if (chat?.base != null && !partial && images[0]) this.syncDrawing(sid, job, images[0].seed, chat.base)
      this.bump(sid)
    })
  }
  fail(sid: string, id: string, status: 'failed' | 'unknown', message: string) {
    this.atomic(() => {
      this.run(
        "UPDATE jobs SET status=?,message=? WHERE sid=? AND id=? AND status='running'",
        status,
        message,
        sid,
        id
      )
      this.bump(sid)
    })
  }
}
