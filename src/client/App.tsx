import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertCircle,
  Brush,
  ChevronDown,
  ChevronRight,
  Clock3,
  FilePlus2,
  GalleryHorizontalEnd,
  History,
  Info,
  Layers,
  LoaderCircle,
  Moon,
  PenLine,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Users,
  WandSparkles,
  X
} from 'lucide-react'
import {
  action,
  actionLabel,
  diff,
  emptyRecipe,
  issues,
  MAX_PIXELS,
  medium,
  modelLabel,
  type Field,
  type Picture,
  type Preview,
  type Recipe
} from '../core/recipe.js'
import { readMetadata, pngText } from '../core/metadata.js'
import { explain, type Session } from './session.js'
import {
  Context,
  IconButton,
  ModalBox,
  downloadText,
  type DeskContext,
  type Modal,
  type Page,
  type Tab
} from './ui.js'
import { PromptPanel } from './Prompts.js'
import { CharacterPanel, ParamsPanel } from './Parameters.js'
import { Ideas, ImportSettings, Versions } from './Review.js'
import { MaskEditor, RefPanel, filePicker } from './References.js'
import { Gallery, HistoryBox, ImageDetail, type Usage } from './Gallery.js'
import { Stage } from './Stage.js'
import { Confirm, Connection, PromptSummary } from './Dialogs.js'
import { sampleRecipe } from './samples.js'
import { ComicWorkspace } from './comic/Workspace.js'

function preferred() {
  try {
    const saved =
      localStorage.getItem('dsh-novelai:theme') ?? localStorage.getItem('dsh-world-engine:appearance')
    if (saved === 'night' || saved === 'paper') return saved
  } catch {}
  return matchMedia('(prefers-color-scheme:dark)').matches ? 'night' : 'paper'
}
export function Logo() {
  return (
    <svg aria-hidden="true" className="ni-logo" width="26" height="26" viewBox="0 0 32 32" fill="none">
      <path d="M2 10V4H9M23 4H30V10M30 22V28H23M9 28H2V22" stroke="currentColor" strokeWidth="2" />
      <circle cx="21" cy="12" r="4.5" fill="currentColor" />
      <path d="M4 24L13 12L19 20L22 16L28 24Z" className="ni-mountain" />
    </svg>
  )
}
const nav = [
  ['draw', '画稿', PenLine],
  ['ideas', '方案', Sparkles],
  ['gallery', '画库', GalleryHorizontalEnd]
] as const
const tabs = [
  ['prompt', '画面', Brush],
  ['characters', '角色', Users],
  ['refs', '参考图', Layers],
  ['settings', '参数', SlidersHorizontal]
] as const
const issueTab = (key: Field): Tab =>
  key === 'prompt'
    ? 'prompt'
    : key === 'characters'
      ? 'characters'
      : ['source', 'references', 'mask'].includes(key)
        ? 'refs'
        : 'settings'
type ImportData = { fields: Partial<Recipe>; notices: string[]; label: string }

export function App({ session }: { session: Session }) {
  const snapshot = useSyncExternalStore(session.subscribe, session.snapshot)
  const { data: state, dirty, error, busy, focus } = snapshot
  const [mode, theme] = useState(preferred)
  const [page, navigate] = useState<Page>('draw')
  const [tab, openTab] = useState<Tab>('prompt')
  const [modal, open] = useState<Modal | null>(null)
  const [select, picker] = useState<Usage>()
  const [summary, showPreview] = useState<Preview>()
  const [imported, applyFields] = useState<ImportData>()
  const [picture, choosePic] = useState<Picture>()
  const [sample, pickSample] = useState(0)
  const [expanded, expand] = useState(false)
  const [toast, notify] = useState('')
  const [jobID, follow] = useState('')
  const [preparing, prepare] = useState(false)
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const first = useRef(true)
  const seenJob = useRef<string>('')
  const api = session.host.rpc
  function note(message: string) {
    clearTimeout(pending.current)
    notify(message)
    pending.current = setTimeout(() => notify(''), 4300)
  }
  function run(work: () => unknown) {
    try {
      Promise.resolve(work()).catch((e) => note(explain(e)))
    } catch (e) {
      note(explain(e))
    }
  }
  function goto(next: Page) {
    session.clearFocus()
    navigate(next)
    expand(false)
  }
  function switchTab(tab: Tab) {
    goto('draw')
    openTab(tab)
  }
  function close() {
    if (focus?.kind === 'image' || focus?.kind === 'connection') session.clearFocus()
    open(null)
  }
  function view(p: Picture) {
    choosePic(p)
    navigate('draw')
    open('image')
  }
  useEffect(() => () => clearTimeout(pending.current), [])
  useEffect(() => {
    if (!state || state.comic) return
    const latest = state.jobs[0]
    if (first.current) {
      choosePic(state.jobs.flatMap((j) => j.images)[0])
      if (latest?.status === 'running') follow(latest.id)
      first.current = false
    } else if (latest?.direct && latest.id !== seenJob.current) {
      follow(latest.id)
    }
    seenJob.current = latest?.id ?? ''
    const job = jobID ? state.jobs.find((v) => v.id === jobID) : undefined
    if (job && job.status !== 'running' && !modal) {
      follow('')
      if (job.images[0]) {
        choosePic(job.images[0])
        note(
          job.message ||
            (!job.direct
              ? '图片已保存到画库'
              : job.draftRev === state.rev && !dirty
                ? '成图和提示词已同步，可继续编辑'
                : '成图已保存，保留了你刚刚编辑的画稿')
        )
      } else if (job.message) note(job.message)
    }
  }, [state?.stamp, jobID, modal])
  useEffect(() => {
    if (!focus || !state) return
    if (state.comic && focus.kind !== 'connection') {
      session.clearFocus()
      note('当前在漫画模式，请切回通用查看原画稿')
      return
    }
    expand(false)
    if (focus.kind === 'image') view(focus.picture)
    if (focus.kind === 'connection') open('connection')
    if (focus.kind === 'idea') {
      open(null)
      navigate('ideas')
    }
  }, [focus, !!state])
  const wasComic = useRef<boolean | undefined>(undefined)
  useEffect(() => {
    if (!state) return
    const prev = wasComic.current
    wasComic.current = !!state.comic
    if (prev === undefined || prev === wasComic.current) return
    open(null)
    showPreview(undefined)
    picker(undefined)
    applyFields(undefined)
    expand(false)
  }, [!!state, !!state?.comic])
  if (!state)
    return (
      <div className="nai" data-mode={mode}>
        <div className="ni-empty ni-stack">
          {error ? (
            <>
              <p>{error}</p>
              <button onClick={() => run(() => session.refresh())}>重新连接画台</button>
            </>
          ) : (
            <>
              <LoaderCircle className="ni-spin" />
              打开画台…
            </>
          )}
        </div>
      </div>
    )

  const d = state.draft
  const comic = state.comic
  function changeWorkspace() {
    run(async () => {
      await session.mutate({ op: 'workspace', mode: comic ? 'general' : 'comic' })
      session.clearFocus()
      notify('')
    })
  }
  const change: DeskContext['change'] = (patch, label) => session.change(patch, undefined, label)
  function setSource(p: Picture) {
    if (d.source !== p.id) {
      change({ source: p.id, mask: null }, '选择底图')
      if (d.mask) note('已更换底图并解除旧蒙版，可从版本中恢复')
    }
    choosePic(p)
    switchTab('refs')
  }
  function addRef(p: Picture) {
    if (d.references.length >= 8) return note('最多添加 8 张参考图')
    if (d.references.some((r) => r.image === p.id)) return note('这张图片已在参考列表中')
    change(
      { references: [...d.references, { image: p.id, type: 'character', sameOutfit: true, strength: 1 }] },
      '添加精确参考'
    )
    switchTab('refs')
  }
  function choose(where: Usage) {
    if (where === 'metadata') {
      run(async () => {
        const file = await filePicker('image/png')
        if (!file) return
        if (file.size > 25 * 1024 * 1024) throw Error('文件超过 25 MB')
        const read = readMetadata(await pngText(new Uint8Array(await file.arrayBuffer())))
        applyFields({
          fields: read.fields,
          label: '读取图片参数',
          notices: [
            ...read.notices,
            '仅恢复识别出的参数，不会将原图上传或设为底图。内嵌提示词已含标签，默认停用重复的预设。'
          ]
        })
      })
    } else picker(where)
  }
  function loadSample() {
    const next = sampleRecipe(sample)
    if (diff(emptyRecipe(), d).length)
      applyFields({
        fields: next,
        notices: ['示例来自 H3 测试素材。请勾选希望带入的参数。'],
        label: '载入示例'
      })
    else {
      change(next, '载入示例')
      switchTab('prompt')
      note('已载入示例，可调整后再生成')
    }
  }
  const reuse = (p: Picture, recipe: Recipe) => {
    // Explicitly restoring an older picture still offers a field-by-field merge.
    const fields = { ...recipe, brief: d.brief, seed: p.seed ?? recipe.seed, samples: 1 }
    close()
    if (!diff(fields, d).length) {
      switchTab('prompt')
      note('画稿已使用这张图的参数')
    } else if (state.locks.length || diff(emptyRecipe(), d).length) {
      applyFields({
        fields,
        label: '复用这张图的设置',
        notices: [
          '仅勾选需要带入画稿的修改。' +
            (p.seed !== null ? '使用这张图的实际种子。' : '未收到单图种子，将沿用本次请求的起始种子。')
        ]
      })
    } else {
      change(fields, '复用成图参数')
      switchTab('prompt')
      note('已载入成图参数，可手动调整后再生成')
    }
  }
  const invalid = issues(d)[0]
  const running = state.jobs.find((j) => j.status === 'running')
  const needsCheck = state.jobs.find((j) => j.status === 'unknown' && !j.acknowledged)
  const lastFailed = ['failed', 'partial'].includes(state.jobs[0]?.status)
  function preview(upscale?: string) {
    if (state?.otherJob) return note('请先在漫画模式中核对未完成的请求')
    if (!upscale && invalid) {
      switchTab(issueTab(invalid.key))
      note(invalid.message)
      return
    }
    if (needsCheck || running) {
      open('history')
      return
    }
    if (preparing) return
    prepare(true)
    run(async () => {
      try {
        await session.flush()
        const rev = session.snapshot().data!.rev
        const result = await api<Preview>({ op: 'preview', rev, upscale })
        showPreview(result)
      } finally {
        prepare(false)
      }
    })
  }
  const context: DeskContext = {
    session,
    state,
    d,
    api,
    busy,
    change,
    run,
    note,
    page: goto,
    tab: switchTab,
    modal: (m) => {
      if (m === 'mask' && d.width * d.height > MAX_PIXELS) return note('请先将画幅调整到像素上限以内')
      open(m)
    },
    view,
    reuse,
    preview,
    choose,
    setSource,
    addRef
  }
  const hasOverlay = !!(modal || summary || select || imported)
  return (
    <Context.Provider value={context}>
      <div
        className="nai"
        data-mode={mode}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) void session.flush().catch(() => {})
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && expanded && !hasOverlay) expand(false)
        }}
      >
        <div className="ni-desk" inert={snapshot.switching} data-expanded={expanded || undefined}>
          <header className="ni-bar">
            <div className="ni-brand">
              <Logo />
              <h1>
                NovelAI <span>画台</span>
              </h1>
              <div role="group" aria-label="创作模式" className="ni-seg ni-modes">
                <button
                  aria-label="通用模式"
                  aria-pressed={!comic}
                  disabled={busy}
                  onClick={() => comic && changeWorkspace()}
                >
                  通用
                </button>
                <button
                  aria-label="漫画模式"
                  aria-pressed={!!comic}
                  disabled={busy}
                  onClick={() => !comic && changeWorkspace()}
                >
                  漫画
                </button>
              </div>
            </div>
            {!comic && (
              <nav className="ni-nav" aria-label="画台导航">
                {nav
                  .filter(
                    ([key]) =>
                      key !== 'ideas' || state.proposals.length || page === 'ideas' || session.host.demo
                  )
                  .map(([key, title, Icon]) => (
                    <button key={key} aria-pressed={page === key} onClick={() => goto(key)}>
                      <Icon />
                      {title}
                      {key === 'ideas' && !!state.proposals.length && (
                        <span className="ni-count">{state.proposals.length}</span>
                      )}
                    </button>
                  ))}
              </nav>
            )}
            <div className="ni-row ni-tight ni-top-actions">
              <button
                className="ni-connection"
                aria-label={state.configured ? '连接设置' : '连接 NovelAI'}
                title="NovelAI 连接设置"
                onClick={() => open('connection')}
              >
                <i data-on={state.configured || undefined} />
                {state.configured ? '已设置' : '连接'}
                <ChevronDown />
              </button>
              <IconButton
                icon={mode === 'night' ? Sun : Moon}
                label={mode === 'night' ? '切换纸色' : '切换夜间'}
                onClick={() => {
                  const next = mode === 'night' ? 'paper' : 'night'
                  theme(next)
                  try {
                    localStorage.setItem('dsh-novelai:theme', next)
                  } catch {}
                }}
              />
              <IconButton icon={Info} label="使用说明" onClick={() => open('info')} />
            </div>
          </header>
          {error && (
            <div className="ni-error ni-row ni-wrap" role="alert">
              <AlertCircle />
              <span className="ni-grow">{error}</span>
              <button
                onClick={() =>
                  downloadText(
                    JSON.stringify(comic?.book ?? d, null, 2),
                    comic ? '漫画备份.json' : '画稿备份.json'
                  )
                }
              >
                备份当前稿
              </button>
              {dirty && <button onClick={() => run(() => session.flush())}>重试保存</button>}
              <button onClick={() => run(() => session.refresh(true))}>放弃本地修改并重载</button>
            </div>
          )}
          {state.otherJob && (
            <div role="status" className="ni-warning">
              {comic ? '通用' : '漫画'}模式
              {state.otherJob === 'running'
                ? '有请求正在生成，请稍后再提交'
                : '有待核对的请求，请切回该模式检查生成记录'}
            </div>
          )}
          {comic ? (
            <ComicWorkspace comic={comic} dirty={dirty} />
          ) : page === 'draw' ? (
            <div className="ni-work">
              <Stage
                {...{ sample, pickSample, picture, expanded, loadSample }}
                select={choosePic}
                expand={() => expand(!expanded)}
              />
              <section className="ni-editor" aria-label="编辑画稿">
                <div className="ni-title ni-row">
                  <input
                    maxLength={100}
                    aria-label="画稿标题"
                    placeholder="未命名画稿"
                    value={d.title}
                    onChange={(e) => change({ title: e.target.value })}
                  />
                  <button
                    className="ni-plain ni-version"
                    title="画稿版本"
                    onClick={() =>
                      run(async () => {
                        await session.flush()
                        open('versions')
                      })
                    }
                  >
                    <History />
                    {dirty ? '编辑中' : 'v' + state.rev}
                  </button>
                  <IconButton icon={FilePlus2} label="新画稿" onClick={() => open('reset')} />
                </div>
                <nav className="ni-tabs" aria-label="画稿设置">
                  {tabs.map(([id, label, Icon]) => {
                    const n =
                      id === 'characters'
                        ? d.characters.length
                        : id === 'refs'
                          ? d.references.length + Number(!!d.source)
                          : 0
                    return (
                      <button key={id} aria-pressed={tab === id} onClick={() => openTab(id)}>
                        <Icon />
                        {label}
                        {!!n && <span className="ni-count">{n}</span>}
                      </button>
                    )
                  })}
                </nav>
                <div className="ni-scroll ni-panel" key={tab}>
                  {tab === 'prompt' ? (
                    <PromptPanel />
                  ) : tab === 'characters' ? (
                    <CharacterPanel />
                  ) : tab === 'refs' ? (
                    <RefPanel />
                  ) : (
                    <ParamsPanel />
                  )}
                </div>
              </section>
              <footer className="ni-footer">
                {(needsCheck || lastFailed || (invalid && invalid.key !== 'prompt')) && (
                  <button
                    className="ni-alert-link"
                    onClick={() =>
                      needsCheck || lastFailed ? open('history') : invalid && switchTab(issueTab(invalid.key))
                    }
                  >
                    <AlertCircle />
                    <span className="ni-ellipsis">
                      {needsCheck
                        ? '结果未知，请先核对记录'
                        : lastFailed
                          ? state.jobs[0].message
                          : invalid?.message}
                    </span>
                    <ChevronRight />
                  </button>
                )}
                <div className="ni-row ni-quick">
                  <button className="ni-plain" onClick={() => openTab('settings')}>
                    {modelLabel(d.model)}
                    {medium(d) ? ' · Medium' : ''}
                    <ChevronDown />
                  </button>
                  <button className="ni-plain ni-mono" onClick={() => openTab('settings')}>
                    {d.width} × {d.height}
                  </button>
                  <span className="ni-spacer" />
                  <button className="ni-plain" onClick={() => openTab(d.source ? 'refs' : 'prompt')}>
                    {actionLabel[action(d)]}
                  </button>
                </div>
                <div className="ni-row">
                  <IconButton
                    className="ni-history"
                    label="生成记录"
                    icon={Clock3}
                    onClick={() => open('history')}
                  />
                  <button
                    className="ni-primary ni-generate"
                    disabled={preparing || busy || !!running || !!state.otherJob}
                    onClick={() => preview()}
                  >
                    {running || preparing ? <LoaderCircle className="ni-spin" /> : <WandSparkles />}
                    {running ? '正在生成…' : needsCheck ? '核对生成记录' : '预览并生成'}
                    {!running && !needsCheck && <span>{d.samples} 张</span>}
                  </button>
                </div>
              </footer>
            </div>
          ) : page === 'ideas' ? (
            <Ideas focus={focus?.kind === 'idea' ? focus : undefined} />
          ) : (
            <Gallery />
          )}
        </div>
        {select && (
          <ModalBox
            title={select === 'source' ? '选择底图' : select === 'ref' ? '添加精确参考' : '导入或选择图片'}
            wide
            close={() => picker(undefined)}
          >
            {select === 'source' && d.mask && (
              <div className="ni-warning">换用其他底图时会解除当前蒙版，旧版本可从画稿版本恢复。</div>
            )}
            <Gallery pick={select} close={() => picker(undefined)} />
          </ModalBox>
        )}
        {imported && <ImportSettings {...imported} close={() => applyFields(undefined)} />}
        {modal === 'connection' && <Connection close={close} enableDirect={focus?.kind === 'connection'} />}
        {modal === 'versions' && <Versions close={close} />}
        {modal === 'history' && <HistoryBox close={close} />}
        {modal === 'image' && picture && <ImageDetail key={picture.id} p={picture} close={close} />}
        {modal === 'prompt' && (
          <ModalBox title="提示词预览" close={close}>
            <PromptSummary d={d} />
          </ModalBox>
        )}
        {modal === 'mask' && d.source && <MaskEditor close={close} />}
        {modal === 'reset' && (
          <ModalBox
            title="新建画稿"
            close={close}
            footer={
              <>
                <button onClick={close}>取消</button>
                <button
                  className="ni-primary"
                  onClick={() =>
                    run(async () => {
                      await session.mutate({ op: 'reset' })
                      choosePic(undefined)
                      switchTab('prompt')
                      close()
                    })
                  }
                >
                  新建画稿
                </button>
              </>
            }
          >
            <p>
              当前画稿会保留在版本中，原有图片和提示词片段仍可使用。新建后会清空编辑内容、锁定项和
              {state.proposals.length ? ' ' + state.proposals.length + ' 份' : ''}待选方案。
            </p>
          </ModalBox>
        )}
        {modal === 'info' && comic && (
          <ModalBox title="使用漫画模式" close={close}>
            <div className="ni-stack">
              <h3>分镜和选片</h3>
              <p>
                逐行起稿或在 DSH
                主对话要求拆分镜。每格可单独生成，也能从本机导入或选用通用画库图片。点击候选设为主图，调整裁切和对白后导出
                PNG。
              </p>
              <h3>手动确认，独立保存</h3>
              <p>
                漫画模式暂停对话直出。生成本格和整页试稿均需逐次确认，可能消耗额度。切回通用模式后恢复原稿与原直出设置。两种模式使用本会话同一个连接。
              </p>
              <h3>图片与对话</h3>
              <p>
                漫画脚本与角色卡可由本会话的模型读取。漫画文生图可按图片编号回看。本机导入的图片不会自动提供给模型。排版、选图和导出由浏览器在本地完成。
              </p>
            </div>
          </ModalBox>
        )}
        {modal === 'info' && !comic && (
          <ModalBox title="使用 NovelAI 画台" close={close}>
            <div className="ni-stack">
              {session.host.quote && (
                <>
                  <h3>在主对话里画</h3>
                  <p>
                    输入框旁开启「Opus
                    直出」，直接说“雨夜的灯塔，横幅”。再说“把雨换成雪”，视觉模型会先看成图，再按当前画稿续改。每轮至多一张，不再确认。只想讨论或比较时说“先别画，给两份方案”。
                  </p>
                  <p>
                    直出仅限本会话的常规单张文生图，最多 28 步、1,048,576 像素。每次检查 Opus 额度，费用以
                    NovelAI 实际结算为准。更换凭据或重启宿主后自动关闭。
                  </p>
                </>
              )}
              <h3>在画台里精修</h3>
              <p>
                对话成图和提示词自动同步到画稿，生成期间的手动修改会保留。点成图打开大图，滚轮或双指缩放，拖动平移。按
                1 查看实际像素，0 适应窗口，F 全屏，Esc 返回。点「参数详情」可恢复旧图设置。
              </p>
              <p>
                输入标签时用 ↑↓ 选词、Tab 插入、Esc 收起。默认只查本地词库。V5
                可以用短标签固定主体和视角，再用自然语言描述动作、布局和光线。
              </p>
              <p>
                手动填写提示词、载入示例或拖入图片。点「预览并生成」核对参数，确认后才提交。画库可以对比图片、收藏和下载原图。
              </p>
              <h3>图片与隐私</h3>
              <p>
                画稿和图片按会话保存在本机。出图、超分、联网查标签和验证余额会向 NovelAI
                发送相应数据。联网补全发送光标处的短标签与模型名。
              </p>
              {session.host.quote && (
                <p>
                  视觉模型会收到去掉元数据的文生图预览，图片可能随对话保存。上传图和使用底图或参考图的结果需要你主动分享。可在主对话要求将选定成图保存到工作区，导出的
                  PNG 保留原始元数据。
                </p>
              )}
              <p>
                三张示例来自 H3 项目的 NovelAI 测试素材，不计入本会话生成记录。相同设置不保证重现相同画面。
              </p>
              <a href="https://image.novelai.net/docs/" rel="noreferrer" target="_blank">
                NovelAI 图片 API 文档 ↗
              </a>
            </div>
          </ModalBox>
        )}
        {modal === 'demo' && (
          <ModalBox
            title="体验方案审阅"
            close={close}
            footer={
              <button
                className="ni-primary"
                onClick={() =>
                  run(async () => {
                    await session.flush()
                    await session.mutate({ op: 'example', rev: session.snapshot().data!.rev })
                    navigate('ideas')
                    close()
                  })
                }
              >
                载入两份示例方案
              </button>
            }
          >
            <p>
              独立预览使用预写的观星台方案，演示对比与采纳。不会调用 AI 或生成图片。需要 AI 构图时请在 DSH
              主对话中描述要求。
            </p>
          </ModalBox>
        )}
        {summary && (
          <Confirm
            preview={summary}
            close={() => showPreview(undefined)}
            confirmed={(id) => {
              follow(id)
              navigate('draw')
            }}
          />
        )}
        {toast && (
          <div className="ni-toast" role="status">
            <span>{toast}</span>
            <IconButton icon={X} label="关闭提示" onClick={() => notify('')} />
          </div>
        )}
      </div>
    </Context.Provider>
  )
}
