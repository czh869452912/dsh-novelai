import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Brush,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  LayoutTemplate,
  LoaderCircle,
  Maximize2,
  MessageCircle,
  Plus,
  Sparkles,
  Trash2,
  Users,
  WandSparkles
} from 'lucide-react'
import {
  findTarget,
  layouts,
  maxPages,
  maxPanels,
  newPanel,
  pageFrames,
  panelSize,
  selectImage,
  type ComicPage,
  type ComicState
} from '../../core/comic.js'
import type { Picture, Preview } from '../../core/recipe.js'
import { Confirm } from '../Dialogs.js'
import { Gallery } from '../Gallery.js'
import { Viewer } from '../Viewer.js'
import { IconButton, ModalBox, Select, useDesk } from '../ui.js'
import { CastEditor, DialogueEditor, PageEditor, ShotEditor, type Edit } from './Inspector.js'
import { ExportPage, Paper, useArtwork } from './Paper.js'
import { PlanReview, StartPage } from './Start.js'
import { samplePage } from './pages.js'
import { Versions } from './Versions.js'

const tabs = [
  ['shot', '镜头', Brush],
  ['lines', '对白', MessageCircle],
  ['cast', '角色', Users],
  ['page', '页面', LayoutTemplate]
] as const
type Tab = (typeof tabs)[number][0]
type Dialog = 'start' | 'gallery' | 'export' | 'plan' | 'removePage' | 'removePanel' | 'versions'

export function ComicWorkspace({ comic, dirty }: { comic: ComicState; dirty: boolean }) {
  const { session, run, note, modal, state, busy, api } = useDesk()
  const [demo] = useState(samplePage)
  const [pageId, setPage] = useState(session.comicView.page)
  const [panelId, setPanel] = useState(session.comicView.panel)
  const [tab, chooseTab] = useState<Tab>('shot')
  const [dialog, show] = useState<Dialog>()
  const [removal, prepareRemoval] = useState<{ rev: number; page: string; panel: string }>()
  const [large, view] = useState<Picture>()
  const [summary, confirm] = useState<Preview>()
  const [lettered, letters] = useState(true)
  const [preparing, prepare] = useState(false)
  const { book, proposal, candidates } = comic
  const { pages } = book
  const first = !pages.length
  const page = pages.find((p) => p.id === pageId) ?? pages[0] ?? demo
  const pageIndex = pages.indexOf(page)
  const panel = page.panels.find((p) => p.id === panelId) ?? page.panels[0]
  const index = page.panels.indexOf(panel)
  const target = { page: page.id, panel: panel.id }
  const options = candidates.filter((c) => c.page === page.id)
  const mine = options.filter((c) => c.panel === panel.id)
  const { art, failed, reload, loading } = useArtwork(page)
  const { frames } = pageFrames(page)
  const size = panelSize(panel, frames[index])
  const progress = page.panels.filter((p) => p.selected).length
  const next = [...page.panels.slice(index + 1), ...page.panels.slice(0, index + 1)].find((p) => !p.selected)
  const job = state.jobs[0]
  const running = job?.status === 'running'
  const pending = state.jobs.find((j) => j.status === 'unknown' && !j.acknowledged)
  const disabled = !!(running || busy || preparing || state.otherJob)
  const latest = useRef(job?.status === 'running' ? job.id : '')
  const quote = session.host.quote
  useEffect(() => {
    session.comicView.page = first ? '' : page.id
    session.comicView.panel = first ? '' : panel.id
  }, [first, page.id, panel.id, session])
  useEffect(() => {
    if (!job) return
    if (job.status === 'running') latest.current = job.id
    else if (latest.current === job.id) {
      latest.current = ''
      if (!job.images.length) return note(job.message)
      const candidate = candidates.find((c) => c.picture.job === job.id)
      const owner = pages.find((p) => p.id === candidate?.page)
      if (!candidate || !owner) return note('原画格已移除，成图已存入漫画画库')
      const location = (owner.title || '第 ' + (pages.indexOf(owner) + 1) + ' 页') + ' · '
      note(
        location +
          (candidate.panel
            ? '第 ' +
              (owner.panels.findIndex((p) => p.id === candidate.panel) + 1) +
              ' 格已加入候选，原选片保持不变'
            : '整页试稿已存入「页面」')
      )
    }
  }, [job?.id, job?.status])
  function open(page: string, panel = '') {
    setPage(page)
    setPanel(panel)
    chooseTab('shot')
    letters(true)
  }
  function close() {
    show(undefined)
  }
  function versions() {
    run(async () => {
      await session.flush()
      show('versions')
    })
  }
  const edit: Edit = (fn) =>
    session.changeComic((b) => {
      const { page, panel } = findTarget(b, target)
      fn(panel!, page, b)
    })
  function add(p: ComicPage) {
    if (pages.length >= maxPages) return note('每个会话最多 ' + maxPages + ' 页')
    session.changeComic((b) => b.pages.push(p))
    open(p.id)
    close()
  }
  function insert() {
    const item = newPanel()
    edit((current, p) => p.panels.splice(p.panels.indexOf(current) + 1, 0, item))
    setPanel(item.id)
    chooseTab('shot')
  }
  function move(delta: number) {
    setPanel(panel.id)
    edit((current, p) => {
      const i = p.panels.indexOf(current)
      p.panels.splice(i, 1)
      p.panels.splice(i + delta, 0, current)
    })
  }
  // Freeze the destructive target. Polling another window must never retarget
  // a confirmation to the next surviving page or panel.
  function askRemoval(kind: 'removePanel' | 'removePage') {
    run(async () => {
      await session.flush()
      const active = session.snapshot().data?.comic
      if (!active) return
      findTarget(active.book, target)
      prepareRemoval({ ...target, rev: active.rev })
      show(kind)
    })
  }
  const changedTarget =
    dirty || removal?.rev !== comic.rev || removal.page !== page.id || removal.panel !== panel.id
  function remove() {
    if (changedTarget) return
    if (dialog === 'removePanel') {
      edit((current, p) => p.panels.splice(p.panels.indexOf(current), 1))
      setPanel((page.panels[index + 1] ?? page.panels[index - 1]).id)
    } else {
      edit((_, p, b) => b.pages.splice(b.pages.indexOf(p), 1))
      open((pages[pageIndex + 1] ?? pages[pageIndex - 1])?.id ?? '')
    }
    close()
  }
  function preview(whole = false) {
    if (disabled) return
    if (pending) {
      modal('history')
      return
    }
    prepare(true)
    run(async () => {
      try {
        await session.flush()
        const active = session.snapshot().data?.comic
        if (!active) throw Error('漫画模式已关闭')
        const result = await api<Preview>({
          op: 'comicPreview',
          rev: active.rev,
          page: page.id,
          panel: whole ? undefined : panel.id
        })
        confirm(result)
      } finally {
        prepare(false)
      }
    })
  }
  function revise() {
    run(async () => {
      await session.flush()
      const candidate = mine.find((c) => c.picture.id === panel.selected)
      quote?.({
        label: '返修第 ' + (index + 1) + ' 格',
        body: panel.title || panel.prompt || page.title,
        context:
          '漫画返修目标（仅引用，不自动生成） · target=' +
          panel.id +
          (candidate ? ' · 当前主图 image=' + candidate.picture.id : ' · 只读脚本，不分享图片')
      })
      note('已引用本格。请在主对话补充返修要求并发送。')
    })
  }
  const onSelect = (id: string) => {
    setPanel(id)
    if (tab === 'page') chooseTab('shot')
  }
  return (
    <>
      {proposal && (
        <button className="ni-plan-notice ni-soft" onClick={() => show('plan')}>
          <Sparkles />
          <span className="ni-ellipsis">
            {proposal.plan.title} · {proposal.plan.panels.length} 格
          </span>
          <b>审阅提案</b>
          <ChevronRight />
        </button>
      )}
      <div className="ni-comic" data-start={first || undefined}>
        <section className="ni-comic-stage" aria-label="漫画整页">
          <div className="ni-between ni-comic-tools">
            {first ? (
              <b>
                <BookOpen /> 示例 · {page.title}
              </b>
            ) : (
              <div className="ni-row ni-tight">
                <IconButton
                  label="上一漫画页"
                  icon={ChevronLeft}
                  disabled={pageIndex === 0}
                  onClick={() => open(pages[pageIndex - 1].id)}
                />
                <Select
                  label="漫画页"
                  value={page.id}
                  options={Object.fromEntries(
                    pages.map((p, i) => [p.id, '第 ' + (i + 1) + ' 页' + (p.title ? ' · ' + p.title : '')])
                  )}
                  onChange={(id) => open(id)}
                />
                <IconButton
                  label="下一漫画页"
                  icon={ChevronRight}
                  disabled={pageIndex === pages.length - 1}
                  onClick={() => open(pages[pageIndex + 1].id)}
                />
                <IconButton
                  label="添加漫画页"
                  icon={FilePlus2}
                  disabled={pages.length >= maxPages}
                  onClick={() => show('start')}
                />
              </div>
            )}
            <div className="ni-row ni-tight">
              {first && state.jobs.length > 0 && (
                <IconButton label="漫画生成记录" icon={Clock3} onClick={() => modal('history')} />
              )}
              <IconButton
                icon={lettered ? Eye : EyeOff}
                label={lettered ? '隐藏文字层' : '显示文字层'}
                aria-pressed={lettered}
                onClick={() => letters(!lettered)}
              />
              <button
                className={first ? 'ni-plain' : 'ni-soft'}
                disabled={loading || failed}
                onClick={() => show('export')}
              >
                {first ? <Maximize2 /> : <Download />}
                {first ? '预览' : '导出'}
              </button>
            </div>
          </div>
          <div className="ni-viewport ni-comic-viewport">
            <Paper
              page={page}
              art={art}
              lettered={lettered}
              focus={first ? undefined : panel.id}
              onSelect={first ? undefined : onSelect}
              onCrop={
                first
                  ? undefined
                  : (id, crop) =>
                      edit((p) => {
                        const current = p.picks.find((v) => v.image === p.selected)
                        if (p.id === id && current) Object.assign(current, crop)
                      })
              }
            />
            {loading && (
              <span role="status" className="ni-paper-load">
                <LoaderCircle className="ni-spin" />
                加载图片
              </span>
            )}
            {failed && (
              <button className="ni-paper-load" onClick={reload}>
                图片加载失败，重试
              </button>
            )}
          </div>
          <div className="ni-between ni-comic-foot">
            {first ? (
              <small>4 格 · 本地示例</small>
            ) : (
              <>
                <span className="ni-row ni-tight">
                  <Select
                    label="页面布局"
                    value={page.layout}
                    options={layouts}
                    onChange={(layout) =>
                      edit((_, p) => {
                        p.layout = layout
                      })
                    }
                  />
                  <small>
                    {progress} / {page.panels.length} 已选
                  </small>
                </span>
                <span className="ni-row ni-tight">
                  <button className="ni-plain" aria-label="漫画版本" title="查看漫画版本" onClick={versions}>
                    <small role="status">
                      {dirty ? (session.snapshot().error ? '未保存' : '保存中…') : '已保存 · v' + comic.rev}
                    </small>
                  </button>
                  <IconButton icon={Trash2} label="删除本页" onClick={() => askRemoval('removePage')} />
                </span>
              </>
            )}
          </div>
        </section>
        {first ? (
          <div className="ni-comic-start ni-scroll">
            {pending && (
              <button className="ni-alert-link" onClick={() => modal('history')}>
                结果未知，请先核对记录
                <ChevronRight />
              </button>
            )}
            {comic.rev > 0 && (
              <button className="ni-plain" aria-label="漫画版本" onClick={versions}>
                <Clock3 />
                从漫画版本找回页面
              </button>
            )}
            <StartPage first add={add} />
          </div>
        ) : (
          <>
            <section className="ni-editor" aria-label="漫画分镜编辑器">
              <div className="ni-panel-list">
                <nav aria-label="选择分镜">
                  {page.panels.map((p, i) => (
                    <button
                      key={p.id}
                      aria-label={'第 ' + (i + 1) + ' 格'}
                      aria-pressed={p === panel}
                      data-filled={!!p.selected || undefined}
                      onClick={() => onSelect(p.id)}
                    >
                      {i + 1}
                    </button>
                  ))}
                  <IconButton
                    label="在本格后插入"
                    icon={Plus}
                    disabled={page.panels.length >= maxPanels}
                    onClick={insert}
                  />
                </nav>
                <div className="ni-row ni-tight">
                  <IconButton
                    icon={ArrowLeft}
                    label="本格前移"
                    disabled={index === 0}
                    onClick={() => move(-1)}
                  />
                  <IconButton
                    icon={ArrowRight}
                    label="本格后移"
                    disabled={index === page.panels.length - 1}
                    onClick={() => move(1)}
                  />
                  <IconButton
                    icon={Trash2}
                    label="删除本格"
                    disabled={page.panels.length <= 1}
                    onClick={() => askRemoval('removePanel')}
                  />
                </div>
              </div>
              <nav className="ni-tabs" aria-label="漫画设置">
                {tabs.map(([id, label, Icon]) => (
                  <button
                    key={id}
                    aria-pressed={tab === id}
                    onClick={() => {
                      chooseTab(id)
                      if (id === 'lines') letters(true)
                    }}
                  >
                    <Icon />
                    {label}
                  </button>
                ))}
              </nav>
              <div className="ni-scroll ni-panel" key={panel.id + tab}>
                {tab === 'shot' ? (
                  <ShotEditor
                    {...{ panel, edit, view }}
                    gallery={() => show('gallery')}
                    candidates={mine}
                    revise={quote ? revise : undefined}
                  />
                ) : tab === 'cast' ? (
                  <CastEditor {...{ panel, book, edit }} />
                ) : tab === 'lines' ? (
                  <DialogueEditor {...{ panel, edit }} />
                ) : (
                  <PageEditor
                    page={page}
                    candidates={options.filter((c) => !c.panel)}
                    {...{ edit, view, disabled }}
                    select={onSelect}
                    trial={() => preview(true)}
                  />
                )}
              </div>
            </section>
            <footer className="ni-footer">
              {(pending || job?.status === 'failed') && (
                <button className="ni-alert-link" onClick={() => modal('history')}>
                  <span className="ni-ellipsis">{pending ? '结果未知，请先核对记录' : job.message}</span>
                  <ChevronRight />
                </button>
              )}
              <div className="ni-between ni-comic-target">
                <b>
                  第 {index + 1} / {page.panels.length} 格
                </b>
                <small>V5 Full · {size.join(' × ')}</small>
                {next && next !== panel ? (
                  <button className="ni-plain" onClick={() => onSelect(next.id)}>
                    补下一格
                    <ChevronRight />
                  </button>
                ) : (
                  <small>{!next ? '已选齐' : '待选图'}</small>
                )}
              </div>
              <div className="ni-row">
                <IconButton label="漫画生成记录" icon={Clock3} onClick={() => modal('history')} />
                <button className="ni-primary ni-generate" disabled={disabled} onClick={() => preview()}>
                  {running || preparing ? <LoaderCircle className="ni-spin" /> : <WandSparkles />}
                  {running ? '正在生成…' : pending ? '核对生成记录' : '预览并生成本格'}
                  <span>1 张</span>
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
      {dialog === 'start' && (
        <ModalBox title="新建页面" close={close}>
          <StartPage first={false} add={add} />
        </ModalBox>
      )}
      {dialog === 'versions' && <Versions rev={comic.rev} current={page.id} close={close} restored={open} />}
      {dialog === 'export' && (
        <ExportPage
          page={page}
          pageNumber={Math.max(1, pageIndex + 1)}
          art={art}
          close={close}
          jump={
            first
              ? undefined
              : (n, text) => {
                  setPanel(page.panels[n - 1].id)
                  chooseTab(text ? 'lines' : 'shot')
                  if (text) letters(true)
                  close()
                }
          }
        />
      )}
      {dialog === 'plan' && proposal && <PlanReview {...{ comic, close }} adopted={open} />}
      {dialog === 'gallery' && (
        <ModalBox title={'第 ' + (index + 1) + ' 格 · 选择主图'} wide close={close}>
          <Gallery
            pick="view"
            close={close}
            onPick={(p) => run(() => edit((panel) => selectImage(panel, p.id)))}
          />
        </ModalBox>
      )}
      {(dialog === 'removePage' || dialog === 'removePanel') && (
        <ModalBox
          title={dialog === 'removePage' ? '删除本页' : '删除第 ' + (index + 1) + ' 格'}
          close={close}
          footer={
            <>
              <button onClick={close}>取消</button>
              <button onClick={remove} disabled={changedTarget || busy} className="ni-primary">
                确认删除
              </button>
            </>
          }
        >
          {changedTarget ? (
            <p role="alert">分镜已有更新，请关闭后重新选择删除目标。</p>
          ) : (
            <p>这会移除对应分镜、裁切与对白。已保存的内容可从近期漫画版本找回，图片保留在画库。</p>
          )}
        </ModalBox>
      )}
      {summary && (
        <Confirm
          preview={summary}
          close={() => confirm(undefined)}
          confirmed={(id) => {
            latest.current = id
          }}
        />
      )}
      {large && <Viewer picture={large} close={() => view(undefined)} api={api} />}
    </>
  )
}
