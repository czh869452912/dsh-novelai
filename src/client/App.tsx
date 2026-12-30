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
  type AiReference,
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
import { PromptPanel, type Direction } from './Prompts.js'
import { CharacterPanel, ParamsPanel } from './Parameters.js'
import { Ideas, ImportSettings, Versions } from './Review.js'
import { MaskEditor, RefPanel, filePicker } from './References.js'
import { Gallery, HistoryBox, ImageDetail, type Usage } from './Gallery.js'
import { Stage } from './Stage.js'
import { Confirm, Connection, PromptSummary } from './Dialogs.js'
import { sampleRecipe } from './samples.js'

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
  ['draw', '创作', PenLine],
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
  const [direction, setDirection] = useState<Direction>('compose')
  const [count, setCount] = useState(1)
  const [excerpt, setExcerpt] = useState('')
  const [toast, notify] = useState('')
  const [jobID, follow] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [copied, copyRequest] = useState('')
  const [preparing, prepare] = useState(false)
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const first = useRef(true)
  const seenIdeas = useRef<string>('')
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
    if (!state) return
    const latest = state.jobs[0]
    if (first.current) {
      choosePic(state.jobs.flatMap((j) => j.images)[0])
      if (latest?.status === 'running') follow(latest.id)
      first.current = false
    } else if (latest?.direct && latest.id !== seenJob.current && !modal) {
      follow(latest.id)
    }
    seenJob.current = latest?.id ?? ''
    const job = jobID ? state.jobs.find((v) => v.id === jobID) : undefined
    if (job && job.status !== 'running') {
      follow('')
      if (job.images[0] && !modal) {
        choosePic(job.images[0])
        note(job.message || (job.direct ? 'AI 成图已入库，画稿未改动' : '图片已保存到画库'))
      } else if (job.message) note(job.message)
    }
    const next = state.proposals[0]?.id ?? ''
    if (waiting && next && next !== seenIdeas.current) {
      goto('ideas')
      setWaiting(false)
    }
    seenIdeas.current = next
  }, [state?.stamp, jobID])
  useEffect(() => {
    if (!focus || !state) return
    expand(false)
    if (focus.kind === 'image') view(focus.picture)
    if (focus.kind === 'connection') open('connection')
    if (focus.kind === 'idea') {
      open(null)
      navigate('ideas')
    }
  }, [focus, !!state])
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setWaiting(false), 90000)
    return () => clearTimeout(timer)
  }, [waiting])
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
  function ask(ref: AiReference) {
    run(async () => {
      await session.flush()
      const latest = session.snapshot().data!
      if (ref.direct && !latest.direct) throw Error('请先开启 Opus 直出')
      const request =
        (ref.direct ? '直接出图 · 1 张 · ' : '') +
        '画稿 v' +
        latest.rev +
        ' · ' +
        ref.label +
        '\n' +
        ref.request
      if (!session.host.ask) {
        const text = [
          ref.request,
          '请按这份独立画稿的条件构图。',
          JSON.stringify({ ...latest.draft, source: null, mask: null, references: [] }),
          '锁定项 ' + (latest.locks.join('、') || '无')
        ].join('\n')
        try {
          await navigator.clipboard.writeText(text)
          note('已复制文字和参数，可粘贴到 DSH 的 NovelAI 画台对话，不含图片')
        } catch {
          copyRequest(text)
        }
        return
      }
      const result = session.host.ask({ ...ref, request })
      if (result === 'sent' && ref.direct) {
        setWaiting(false)
        goto('draw')
        note('已交给 AI，成图会显示在对话和画库')
      } else if (result === 'sent') {
        setWaiting(true)
        note('已交给 DSH，方案会出现在「方案」中')
      } else note('已插入对话，确认内容后发送')
    })
  }
  const invalid = issues(d)[0]
  const running = state.jobs.find((j) => j.status === 'running')
  const needsCheck = state.jobs.find((j) => j.status === 'unknown' && !j.acknowledged)
  const lastFailed = ['failed', 'partial'].includes(state.jobs[0]?.status)
  function preview(upscale?: string) {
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
    ask,
    preview,
    choose,
    setSource,
    addRef
  }
  const hasOverlay = !!(modal || summary || select || imported || copied || excerpt)
  return (
    <Context.Provider value={context}>
      <div
        className="nai"
        data-mode={mode}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && expanded && !hasOverlay) expand(false)
        }}
      >
        <div className="ni-desk" data-expanded={expanded || undefined}>
          <header className="ni-bar">
            <div className="ni-brand">
              <Logo />
              <h1>
                NovelAI <span>画台</span>
              </h1>
            </div>
            <nav className="ni-nav" aria-label="画台导航">
              {nav.map(([key, title, Icon]) => (
                <button key={key} aria-pressed={page === key} onClick={() => goto(key)}>
                  <Icon />
                  {title}
                  {key === 'ideas' && !!state.proposals.length && (
                    <span className="ni-count">{state.proposals.length}</span>
                  )}
                  {key === 'ideas' && waiting && <LoaderCircle className="ni-spin" />}
                </button>
              ))}
            </nav>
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
              <button onClick={() => downloadText(JSON.stringify(d, null, 2), '画稿备份.json')}>
                备份当前稿
              </button>
              {dirty && <button onClick={() => run(() => session.flush())}>重试保存</button>}
              <button onClick={() => run(() => session.refresh(true))}>放弃本地修改并重载</button>
            </div>
          )}
          {page === 'draw' ? (
            <div className="ni-work">
              <Stage
                {...{ sample, pickSample, picture, expanded, loadSample }}
                select={choosePic}
                expand={() => expand(!expanded)}
                excerpt={(content) => {
                  if (content.length > 4000) return note('选段超出 4,000 字，请缩短后再拖入')
                  setExcerpt(content)
                }}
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
                    <PromptPanel key={direction} {...{ direction, setDirection, count, setCount }} />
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
                    disabled={preparing || busy || !!running}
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
        {modal === 'connection' && <Connection close={close} />}
        {modal === 'versions' && <Versions close={close} />}
        {modal === 'history' && <HistoryBox close={close} />}
        {modal === 'image' && picture && <ImageDetail p={picture} close={close} />}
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
                      setWaiting(false)
                      choosePic(undefined)
                      setDirection('compose')
                      setCount(1)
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
        {modal === 'info' && (
          <ModalBox title="使用 NovelAI 画台" close={close}>
            <div className="ni-stack">
              <h3>从一个瞬间开始</h3>
              <p>
                连接 NovelAI 后，在输入框旁开启「Opus 直出」，发送“画一张雨中的灯塔”。AI
                会直接生成一张并保存到画库，不覆盖当前画稿。说“再画一张，把雨换成雪”即可接着画。
              </p>
              <p>
                直出只在本会话有效，切换凭据或重启宿主后关闭。每条明确指令最多一张，限 28 步、1,048,576
                像素内的文生图。会检查 Opus 额度，费用以 NovelAI 实际结算为准。
              </p>
              <p>
                在标准模式直接对话，或选择「NovelAI 画台」专注插画。在「AI
                构图」中写下想法。点小锁可保留角色、种子等条件，收到方案后勾选想采纳的修改。
              </p>
              <p>
                可以把小说或对话选段拖到画布上，再用「选段配图」提取一个瞬间。用「单项对照」比较光线、机位等单一条件的影响。
              </p>
              <p>
                也可以手动写提示词、载入示例、向画布拖入图片。预览后由你确认一次生成。关闭确认页不会发起请求。
              </p>
              <h3>图片与隐私</h3>
              <p>
                画稿和图片按会话保存在宿主本机。AI 默认只读取文字与生成参数。主动使用「AI
                看图」时，指定图片的缩略副本可作为 DSH
                附件发给对话模型。「加为附件」会把原尺寸图片副本放入输入框，发送后对话模型可以看到图片。对话直出、确认生成、放大、查标签或验证令牌与余额时会向
                NovelAI 发送相应数据。
              </p>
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
              独立预览使用预写的观星台方案，演示对比与采纳。不会调用 AI 或生成图片。实际构图请在 DSH
              的「NovelAI 画台」预设中进行。
            </p>
          </ModalBox>
        )}
        {excerpt && (
          <ModalBox
            title="用选段配图"
            close={() => setExcerpt('')}
            footer={
              <>
                <button onClick={() => setExcerpt('')}>取消</button>
                <button
                  className="ni-primary"
                  onClick={() =>
                    run(async () => {
                      await session.flush()
                      change({ brief: excerpt }, '选段配图')
                      setDirection('excerpt')
                      switchTab('prompt')
                      setExcerpt('')
                      note('选段已放入构想，确认后可让 AI 构图')
                    })
                  }
                >
                  {d.brief ? '替换当前构想' : '放入创作构想'}
                </button>
              </>
            }
          >
            <p>只修改创作构想。其他提示词、角色和设置保持原样。点击构图后才会交给对话模型。</p>
            <div className="ni-pre">{excerpt}</div>
          </ModalBox>
        )}
        {copied && (
          <ModalBox title="复制到 DSH 对话" close={() => copyRequest('')}>
            <textarea readOnly value={copied} onFocus={(e) => e.target.select()} rows={8} />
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
