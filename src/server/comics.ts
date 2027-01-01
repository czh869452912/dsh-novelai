import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  applyStoryboard,
  comicBook,
  comicRecipe,
  maxComicVersions,
  storyboard,
  uid,
  type ComicBook,
  type ComicState,
  type ComicTarget,
  type ComicVersion
} from '../core/comic.js'
import type { Picture } from '../core/recipe.js'

type Project = Pick<ComicState, 'rev' | 'book' | 'proposal'>
type Row = { rev: number; doc: string; proposal: string | null }
type Candidate = Omit<Picture, 'star'> & { star: number; page: string; panel: string; art: string }
const conflict = '漫画已在另一处修改，请先备份并重新载入'
function artKey(book: ComicBook, target: ComicTarget) {
  // User-facing titles and page numbers can change without changing the illustration.
  const { title: _, ...recipe } = comicRecipe(book, target)
  return createHash('sha256').update(JSON.stringify(recipe)).digest('hex')
}

export class ComicStore {
  constructor(
    private db: DatabaseSync,
    private atomic: <T>(work: () => T) => T
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS comic_projects(' +
        'sid TEXT PRIMARY KEY REFERENCES desks, active INTEGER NOT NULL, rev INTEGER NOT NULL, ' +
        'doc TEXT NOT NULL, proposal TEXT, switched INTEGER NOT NULL);' +
        'CREATE TABLE IF NOT EXISTS comic_versions(' +
        'sid TEXT NOT NULL REFERENCES comic_projects, rev INTEGER NOT NULL, created INTEGER NOT NULL,' +
        'label TEXT NOT NULL, doc TEXT NOT NULL, PRIMARY KEY(sid,rev));' +
        'CREATE TABLE IF NOT EXISTS comic_jobs(' +
        'job TEXT PRIMARY KEY REFERENCES jobs, sid TEXT NOT NULL REFERENCES desks, ' +
        'page TEXT NOT NULL, panel TEXT NOT NULL, art TEXT NOT NULL);' +
        'CREATE INDEX IF NOT EXISTS comic_targets ON comic_jobs(sid,page,panel);' +
        'CREATE TABLE IF NOT EXISTS comic_images(picture TEXT PRIMARY KEY REFERENCES pictures);'
    )
  }
  private bump(sid: string) {
    this.db.prepare('UPDATE desks SET stamp=stamp+1 WHERE sid=?').run(sid)
  }
  active(sid: string) {
    return !!this.db.prepare('SELECT 1 FROM comic_projects WHERE sid=? AND active=1').get(sid)
  }
  assertMode(sid: string, comic: boolean) {
    if (this.active(sid) !== comic)
      throw Error(comic ? '请先切换到漫画模式' : '当前为漫画模式，通用画稿与直出已暂停')
  }
  switch(sid: string, active: boolean) {
    return this.atomic(() => {
      if (this.active(sid) === active) return false
      this.db
        .prepare(
          'INSERT INTO comic_projects(sid,active,rev,doc,switched) VALUES(?,?,0,?,?) ' +
            'ON CONFLICT(sid) DO UPDATE SET active=excluded.active, switched=excluded.switched'
        )
        .run(sid, Number(active), JSON.stringify({ cast: [], pages: [] }), Date.now())
      this.bump(sid)
      return true
    })
  }
  since(sid: string) {
    return Number(this.db.prepare('SELECT switched FROM comic_projects WHERE sid=?').get(sid)?.switched ?? 0)
  }
  read(sid: string, rev?: number): Project {
    const row = this.db
      .prepare('SELECT rev,doc,proposal FROM comic_projects WHERE sid=? AND active=1')
      .get(sid) as Row | undefined
    if (!row) throw Error('请先切换到漫画模式')
    if (rev !== undefined && rev !== row.rev) throw Error(conflict)
    return {
      rev: row.rev,
      book: comicBook.parse(JSON.parse(row.doc)),
      ...(row.proposal ? { proposal: JSON.parse(row.proposal) } : {})
    }
  }
  private validate(sid: string, book: ComicBook) {
    const doc = JSON.stringify(book)
    if (Buffer.byteLength(doc) > 1024 * 1024) throw Error('漫画内容超过 1 MB，请精简文字或另开会话')
    const images = new Set(
      book.pages.flatMap((p) => p.panels.flatMap((panel) => panel.picks.map((pick) => pick.image)))
    )
    const match = this.db.prepare("SELECT 1 FROM pictures WHERE sid=? AND id=? AND kind!='mask'")
    for (const image of images)
      if (!image.startsWith('sample:') && !match.get(sid, image))
        throw Error('分镜图片不存在或不属于当前会话，请重新选择')
    return doc
  }
  // All book edits, including adoption and restore, advance exactly one revision.
  // Images remain in the gallery. Snapshots only refer to them by ID.
  private record(sid: string, rev: number, book: ComicBook, label: string) {
    const doc = this.validate(sid, book)
    if (
      !this.db
        .prepare('UPDATE comic_projects SET doc=?,rev=rev+1 WHERE sid=? AND rev=? AND active=1')
        .run(doc, sid, rev).changes
    )
      throw Error(conflict)
    this.db
      .prepare('INSERT INTO comic_versions(sid,rev,created,label,doc) VALUES(?,?,?,?,?)')
      .run(sid, rev + 1, Date.now(), label, doc)
    this.db.prepare('DELETE FROM comic_versions WHERE sid=? AND rev<=?').run(sid, rev + 1 - maxComicVersions)
    this.bump(sid)
  }
  save(sid: string, rev: number, book: ComicBook) {
    this.atomic(() => this.record(sid, rev, book, '手动编辑'))
  }
  versions(sid: string) {
    this.assertMode(sid, true)
    return this.db
      .prepare(
        "SELECT rev,created,label,json_array_length(doc,'$.pages') AS pages FROM comic_versions WHERE sid=? ORDER BY rev DESC"
      )
      .all(sid) as unknown as ComicVersion[]
  }
  version(sid: string, rev: number) {
    this.assertMode(sid, true)
    const row = this.db.prepare('SELECT doc FROM comic_versions WHERE sid=? AND rev=?').get(sid, rev)
    if (!row) throw Error('漫画版本不存在，请重新打开版本列表')
    return comicBook.parse(JSON.parse(String(row.doc)))
  }
  restore(sid: string, rev: number, from: number) {
    this.atomic(() => {
      if (from >= rev) throw Error('请选择更早的漫画版本')
      this.record(sid, rev, this.version(sid, from), '恢复自 v' + from)
    })
  }
  propose(sid: string, input: unknown) {
    const plan = storyboard.parse(input)
    return this.atomic(() => {
      const current = this.read(sid, plan.base)
      if (current.proposal) throw Error('有一份待审分镜，请让作者先采纳或移除')
      this.validate(sid, applyStoryboard(current.book, plan))
      const id = uid()
      this.db
        .prepare('UPDATE comic_projects SET proposal=? WHERE sid=?')
        .run(JSON.stringify({ id, plan }), sid)
      this.bump(sid)
      return {
        id,
        title: plan.title,
        count: plan.panels.length,
        base: plan.base,
        generated: false,
        review: '已送至漫画模式，等待作者采纳。没有出图。'
      }
    })
  }
  review(sid: string, id: string, rev: number, accept: boolean) {
    this.atomic(() => {
      const { book, proposal } = this.read(sid, rev)
      if (!proposal || proposal.id !== id) throw Error('分镜提案已处理或不属于当前会话')
      if (accept) {
        if (proposal.plan.base !== rev) throw Error('提案后漫画已修改，请按最新漫画重新提案')
        this.record(sid, rev, applyStoryboard(book, proposal.plan), '采纳 · ' + proposal.plan.title)
      } else this.bump(sid)
      this.db.prepare('UPDATE comic_projects SET proposal=NULL WHERE sid=?').run(sid)
    })
  }
  // Called inside Library.begin. The same durable binding survives restart,
  // late responses, reordering, and local recovery of an unknown receipt.
  bind(sid: string, job: string, rev: number, target: ComicTarget) {
    const { book } = this.read(sid, rev)
    this.db
      .prepare('INSERT INTO comic_jobs(job,sid,page,panel,art) VALUES(?,?,?,?,?)')
      .run(job, sid, target.page, target.panel ?? '', artKey(book, target))
  }
  ownsJob(sid: string, job: string) {
    return !!this.db.prepare('SELECT 1 FROM comic_jobs WHERE sid=? AND job=?').get(sid, job)
  }
  markImage(image: string) {
    this.db.prepare('INSERT INTO comic_images(picture) VALUES(?)').run(image)
  }
  ownsImage(image: string) {
    return !!this.db.prepare('SELECT 1 FROM comic_images WHERE picture=?').get(image)
  }
  state(sid: string): ComicState {
    const current = this.read(sid)
    // Candidates come from jobs rather than the editable document. A late job
    // can never race an autosave, overwrite the author's selection or revive a deleted panel.
    const rows = this.db
      .prepare(
        'SELECT * FROM (SELECT c.page,c.panel,c.art,p.id,p.name,p.width,p.height,p.kind,p.seed,p.created,p.star,p.job,' +
          'row_number() OVER(PARTITION BY c.page,c.panel ORDER BY p.created DESC,p.rowid DESC) AS rank ' +
          'FROM comic_jobs c JOIN pictures p ON c.job=p.job AND c.sid=p.sid WHERE c.sid=?) ' +
          'WHERE rank<=16 ORDER BY created DESC'
      )
      .all(sid) as unknown as (Candidate & { rank: number })[]
    const keys = new Set(rows.map((r) => r.page + '/' + r.panel))
    const targets = new Map<string, string>()
    for (const page of current.book.pages)
      for (const panel of [undefined, ...page.panels]) {
        const target = page.id + '/' + (panel?.id ?? '')
        if (!keys.has(target)) continue
        let key = ''
        try {
          key = artKey(current.book, { page: page.id, panel: panel?.id })
        } catch {
          /* incomplete work */
        }
        targets.set(target, key)
      }
    const candidates = rows.flatMap(({ page, panel, art, rank: _, star, ...picture }) => {
      const key = targets.get(page + '/' + panel)
      return key === undefined
        ? []
        : [{ page, panel: panel || undefined, picture: { ...picture, star: !!star }, stale: key !== art }]
    })
    return { ...current, candidates }
  }
}
