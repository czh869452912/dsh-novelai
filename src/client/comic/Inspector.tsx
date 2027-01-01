import React from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Crop,
  FileImage,
  GalleryHorizontalEnd,
  ImagePlus,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Trash2,
  UserPlus,
  X,
  ZoomIn
} from 'lucide-react'
import {
  directions,
  layouts,
  lettering,
  maxCast,
  maxLines,
  newLine,
  selectImage,
  selectedImage,
  shapes,
  uid,
  type ComicBook,
  type ComicPage,
  type ComicState,
  type Panel
} from '../../core/comic.js'
import { MAX_SEED, type Picture } from '../../core/recipe.js'
import { IconButton, PictureImg, Range, Select, Toggle, useDesk } from '../ui.js'
import { sampleUrl } from './render.js'

export type Edit = (change: (panel: Panel, page: ComicPage, book: ComicBook) => void) => void
type Editor = { panel: Panel; edit: Edit }
type Candidates = ComicState['candidates']
export function TextField({
  label,
  value,
  set,
  placeholder,
  short = false,
  max,
  rows = 3
}: {
  label: string
  value: string
  set: (value: string) => void
  placeholder?: string
  short?: boolean
  max?: number
  rows?: number
}) {
  return (
    <label className="ni-comic-field">
      <span>{label}</span>
      {short ? (
        <input
          aria-label={label}
          maxLength={max ?? 60}
          value={value}
          placeholder={placeholder}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <textarea
          rows={rows}
          aria-label={label}
          maxLength={max ?? 2400}
          value={value}
          placeholder={placeholder}
          onChange={(e) => set(e.target.value)}
        />
      )}
    </label>
  )
}

export function CandidatesList({
  candidates,
  panel,
  edit,
  view
}: {
  candidates: Candidates
  panel?: Panel
  edit?: Edit
  view: (p: Picture) => void
}) {
  const { api, run } = useDesk()
  const ids = [
    ...new Set([...candidates.map((c) => c.picture.id), ...(panel?.picks.map((p) => p.image) ?? [])])
  ]
  if (!ids.length) return null
  return (
    <div className="ni-stack ni-tight">
      <div className="ni-between">
        <b>
          {panel ? '本格选片' : '整页试稿'} · {ids.length}
        </b>
        {panel && <small>{panel.selected ? '点击图片切换主图' : '点击选用主图'}</small>}
      </div>
      <div className="ni-picks">
        {ids.map((id, i) => {
          const option = candidates.find((c) => c.picture.id === id)
          const sample = sampleUrl(id),
            main = panel?.selected === id
          const zoom = () =>
            run(async () => view(option?.picture ?? (await api<Picture>({ op: 'picture', id }))))
          return (
            <div key={id} className="ni-shot">
              <button
                className="ni-thumb-select"
                title={option?.picture.name}
                aria-pressed={panel ? main : undefined}
                aria-label={(panel ? '选用候选图 ' : '查看整页试稿 ') + (i + 1)}
                onClick={() => (edit ? run(() => edit((p) => selectImage(p, id))) : zoom())}
              >
                {sample ? (
                  <img alt="示例" src={sample} />
                ) : (
                  <PictureImg id={id} name={option?.picture.name ?? '备选图片'} thumb />
                )}
                {main && (
                  <span>
                    <Check size={13} />
                    主图
                  </span>
                )}
              </button>
              <div className="ni-between">
                <small>
                  {option?.stale ? '旧稿' : sample ? '示例' : option ? '候选 ' + (i + 1) : '已选入'}
                </small>
                {!sample && <IconButton label={'放大候选图 ' + (i + 1)} icon={ZoomIn} onClick={zoom} />}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function ShotEditor({
  panel,
  edit,
  candidates,
  gallery,
  view,
  revise
}: Editor & {
  candidates: Candidates
  gallery: () => void
  view: (p: Picture) => void
  revise?: () => void
}) {
  const pick = selectedImage(panel)
  const update = (changes: Partial<Panel>) => edit((p) => Object.assign(p, changes))
  return (
    <div className="ni-stack">
      <TextField
        label="画面描述"
        rows={4}
        value={panel.prompt}
        placeholder="景别、场景和动作。对白单独排版。"
        set={(prompt) => update({ prompt })}
      />
      <div className="ni-row ni-wrap">
        <button className="ni-soft ni-grow" onClick={gallery}>
          <GalleryHorizontalEnd />
          选图或导入
        </button>
        {revise && (
          <button onClick={revise} title="引用本格到主对话，不会自动发送">
            <MessageSquarePlus />请 AI 返修
          </button>
        )}
        {pick && <IconButton icon={X} label="取消主图" onClick={() => update({ selected: null })} />}
      </div>
      <CandidatesList {...{ candidates, panel, edit, view }} />
      {pick && (
        <details className="ni-fold" key={pick.image}>
          <summary>
            <Crop />
            调整裁切 <small>可拖动画面</small>
            <ChevronDown />
          </summary>
          <div className="ni-stack ni-tight">
            {(['zoom', 'x', 'y'] as const).map((field, i) => (
              <Range
                key={field}
                label={['缩放 %', '横向位置', '纵向位置'][i]}
                min={i === 0 ? 100 : 0}
                max={i === 0 ? 400 : 100}
                step={1}
                value={pick[field]}
                onChange={(value) =>
                  edit((p) => {
                    const current = selectedImage(p)
                    if (current) current[field] = value
                  })
                }
              />
            ))}
            <div className="ni-row ni-wrap">
              <button
                onClick={() => edit((p) => Object.assign(selectedImage(p)!, { x: 50, y: 50, zoom: 100 }))}
              >
                <RotateCcw />
                重置裁切
              </button>
              <button
                title="画库原图会保留"
                onClick={() =>
                  edit((p) => {
                    p.picks = p.picks.filter((v) => v.image !== p.selected)
                    p.selected = null
                  })
                }
              >
                移出本格
              </button>
            </div>
          </div>
        </details>
      )}
      <details className="ni-fold">
        <summary>
          <FileImage />
          本格设置
          <ChevronDown />
        </summary>
        <div className="ni-stack">
          <TextField label="分镜名称" short value={panel.title} set={(title) => update({ title })} />
          <div className="ni-between ni-wrap">
            <b>出图画幅</b>
            <Select
              label="出图画幅"
              options={shapes}
              value={panel.shape}
              onChange={(shape) => update({ shape })}
            />
          </div>
          <label className="ni-comic-field">
            <span>本格种子</span>
            <input
              type="number"
              aria-label="本格种子"
              min={0}
              max={MAX_SEED}
              value={panel.seed ?? ''}
              placeholder="每次随机"
              onChange={(e) => {
                const n = +e.target.value
                if (Number.isInteger(n) && n >= 0 && n <= MAX_SEED)
                  update({ seed: e.target.value === '' ? null : n })
              }}
            />
          </label>
          <TextField label="本格排除词" value={panel.negative} set={(negative) => update({ negative })} />
        </div>
      </details>
    </div>
  )
}

export function DialogueEditor({ panel, edit }: Editor) {
  return (
    <div className="ni-stack">
      <div className="ni-between">
        <b>按发言顺序排版</b>
        <button
          disabled={panel.lines.length >= maxLines}
          onClick={() => edit((p) => p.lines.push(newLine('', '', p.lines.length)))}
        >
          <Plus />
          添加对白
        </button>
      </div>
      {!panel.lines.length && (
        <p className="ni-muted">为本格添加对白或旁白。改字只更新本地文字层，无需重画。</p>
      )}
      {panel.lines.map((line, i) => {
        const move = (delta: number) =>
          edit((p) => {
            const [l] = p.lines.splice(i, 1)
            p.lines.splice(i + delta, 0, l)
          })
        const update = (value: Partial<typeof line>) => edit((p) => Object.assign(p.lines[i], value))
        return (
          <section key={line.id} className="ni-stack ni-tight ni-comic-section">
            <div className="ni-row ni-tight">
              <b className="ni-mono">{i + 1}</b>
              <input
                className="ni-grow"
                aria-label={'说话人 ' + (i + 1)}
                placeholder="旁白或说话人"
                maxLength={60}
                value={line.speaker}
                onChange={(e) => update({ speaker: e.target.value })}
              />
              <IconButton label="提前发言" icon={ArrowUp} disabled={!i} onClick={() => move(-1)} />
              <IconButton
                label="推后发言"
                icon={ArrowDown}
                disabled={i === panel.lines.length - 1}
                onClick={() => move(1)}
              />
              <IconButton
                label={'移除对白 ' + (i + 1)}
                icon={Trash2}
                onClick={() => edit((p) => p.lines.splice(i, 1))}
              />
            </div>
            <textarea
              aria-label={'对白 ' + (i + 1)}
              placeholder="输入要印在画面上的文字"
              maxLength={500}
              value={line.text}
              rows={2}
              onChange={(e) => update({ text: e.target.value })}
            />
            <Select
              label={'文字样式 ' + (i + 1)}
              options={lettering}
              value={line.style}
              onChange={(style) => update({ style })}
            />
            <Range
              label="字号"
              min={20}
              max={72}
              step={1}
              value={line.size}
              onChange={(size) => update({ size })}
            />
            <Range label="文字横向" max={100} step={1} value={line.x} onChange={(x) => update({ x })} />
            <Range label="文字纵向" max={100} step={1} value={line.y} onChange={(y) => update({ y })} />
          </section>
        )
      })}
      {!!panel.lines.length && (
        <small>说话人用于分镜和整页试稿。导出时仅印正文，可用滑杆或数字框调整位置。</small>
      )}
    </div>
  )
}

export function CastEditor({ panel, edit, book }: Editor & { book: ComicBook }) {
  const [fresh, setFresh] = React.useState<string>()
  return (
    <div className="ni-stack">
      <div className="ni-between">
        <b>共用角色卡 · {book.cast.length}</b>
        <button
          disabled={book.cast.length >= maxCast}
          onClick={() =>
            edit((p, _, b) => {
              const id = uid()
              setFresh(id)
              b.cast.push({
                id,
                name: '角色 ' + (b.cast.length + 1),
                appearance: '',
                outfit: '',
                negative: ''
              })
              p.actors.push({ cast: id, pose: '', outfit: '', x: 50, y: 50 })
            })
          }
        >
          <UserPlus />
          新建角色
        </button>
      </div>
      <small>外观与常服在所有出场镜头共用。动作、换装和位置只影响本格。</small>
      {book.cast.map((c, i) => {
        const actor = panel.actors.find((a) => a.cast === c.id)
        const appearances = book.pages.flatMap((v, n) =>
          v.panels.flatMap((p, j) =>
            p.actors.some((a) => a.cast === c.id) ? ['第 ' + (n + 1) + ' 页 ' + (j + 1) + ' 格'] : []
          )
        )
        const count = appearances.length
        const editCard = (patch: Partial<typeof c>) => edit((_p, _page, b) => Object.assign(b.cast[i], patch))
        const editActor = (patch: Partial<NonNullable<typeof actor>>) =>
          edit((p) =>
            Object.assign(
              p.actors.find((a) => a.cast === c.id)!,
              patch
            )
          )
        return (
          <section key={c.id} className="ni-stack ni-tight ni-comic-section">
            <div className="ni-between ni-wrap">
              <b>{c.name || '未命名角色'}</b>
              <Toggle
                label="本格出场"
                value={!!actor}
                onChange={(on) =>
                  edit((p) => {
                    if (on) p.actors.push({ cast: c.id, pose: '', outfit: '', x: 50, y: 50 })
                    else p.actors = p.actors.filter((a) => a.cast !== c.id)
                  })
                }
              />
            </div>
            <details className="ni-fold" open={fresh === c.id}>
              <summary>
                共用设定 · {count} 格<ChevronDown />
              </summary>
              <div className="ni-stack ni-tight">
                {count > 0 && <small>修改共用设定影响 {appearances.join('、')}，当前主图会保留。</small>}
                <TextField label="角色姓名" short value={c.name} set={(name) => editCard({ name })} />
                <TextField
                  label="外观"
                  placeholder="发色、五官、标志物"
                  rows={2}
                  value={c.appearance}
                  set={(appearance) => editCard({ appearance })}
                />
                <TextField label="常服" rows={2} value={c.outfit} set={(outfit) => editCard({ outfit })} />
                <TextField
                  label="角色排除词"
                  rows={2}
                  value={c.negative}
                  set={(negative) => editCard({ negative })}
                />
                <button disabled={count > 0} onClick={() => edit((_p, _page, b) => b.cast.splice(i, 1))}>
                  <Trash2 />
                  {count ? '取消全部出场后可移除' : '移除角色卡'}
                </button>
              </div>
            </details>
            {actor && (
              <>
                <TextField
                  label="本格动作"
                  placeholder="姿态、视线、表情"
                  rows={2}
                  value={actor.pose}
                  set={(pose) => editActor({ pose })}
                />
                <TextField
                  label="本格换装"
                  placeholder="留空沿用常服"
                  rows={2}
                  value={actor.outfit}
                  set={(outfit) => editActor({ outfit })}
                />
                <Range
                  label="角色横向"
                  max={100}
                  step={1}
                  value={actor.x}
                  onChange={(x) => editActor({ x })}
                />
                <Range
                  label="角色纵向"
                  max={100}
                  step={1}
                  value={actor.y}
                  onChange={(y) => editActor({ y })}
                />
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}

export function PageEditor({
  page,
  edit,
  candidates,
  view,
  trial,
  disabled,
  select
}: {
  page: ComicPage
  edit: Edit
  candidates: Candidates
  view: (p: Picture) => void
  trial: () => void
  disabled: boolean
  select: (id: string) => void
}) {
  const update = (patch: Partial<ComicPage>) => edit((_panel, p) => Object.assign(p, patch))
  return (
    <div className="ni-stack">
      <TextField label="本页标题" short value={page.title} set={(title) => update({ title })} />
      <details className="ni-fold">
        <summary>
          分镜一览 · {page.panels.length} 格<ChevronDown />
        </summary>
        <div className="ni-stack ni-tight">
          {page.panels.map((p, i) => (
            <button key={p.id} className="ni-row" onClick={() => select(p.id)}>
              <b>{i + 1}</b>
              <span className="ni-grow ni-ellipsis">{p.title || p.prompt || '未写画面'}</span>
              <small>
                {p.lines.length} 条文字 · {p.selected ? '已选图' : '待选图'}
              </small>
            </button>
          ))}
        </div>
      </details>
      <div className="ni-between ni-wrap">
        <Select
          label="分格模板"
          value={page.layout}
          onChange={(layout) => update({ layout })}
          options={layouts}
        />
        <Select
          label="阅读方向"
          value={page.direction}
          onChange={(direction) => update({ direction })}
          options={directions}
        />
      </div>
      <TextField
        label="本页画风"
        rows={2}
        value={page.style}
        placeholder="每格共用的画风与光影"
        set={(style) => update({ style })}
      />
      <small>
        画风、排除词和采样参数应用到本页全部 {page.panels.length} 格。修改后保留选片，旧候选会标记为旧稿。
      </small>
      <TextField label="本页排除词" rows={2} value={page.negative} set={(negative) => update({ negative })} />
      <Range
        label="采样步数"
        min={1}
        max={50}
        step={1}
        value={page.steps}
        onChange={(steps) => update({ steps })}
      />
      <Range
        label="引导强度"
        min={0}
        max={10}
        step={0.1}
        value={page.guidance}
        onChange={(guidance) => update({ guidance })}
      />
      <div className="ni-stack ni-tight ni-comic-section">
        <b>V5 整页试稿</b>
        <small>
          将本页分镜合成一次请求。返回一张独立的竖版图片，分格和文字由模型绘制。不会替换已选主图。
        </small>
        <Toggle
          label="在试稿中绘制对白"
          value={page.nativeText}
          onChange={(nativeText) => update({ nativeText })}
        />
        <button disabled={disabled} onClick={trial}>
          <ImagePlus />
          预览整页请求
        </button>
        <CandidatesList {...{ candidates, view }} />
      </div>
    </div>
  )
}
