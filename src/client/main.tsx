import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronRight,
  Download,
  LoaderCircle,
  MessageSquarePlus,
  Paperclip,
  Sparkles
} from 'lucide-react'
import { remote } from '../dsh/contract.js'
import { modelLabel, type AiReference, type JobStatus, type Picture, type Rpc } from '../core/recipe.js'
import { App, Logo } from './App.js'
import { explain, Session } from './session.js'
import { DirectSwitch, download, loadImage, PictureImg } from './ui.js'
import css from './style.css'
const id = 'dsh-novelai'
export const inject = [
  'sessions',
  'conversation',
  'uiConversation',
  'slots',
  'sidebarRightTabs',
  'sidebarRight',
  'remote'
]
type Dispose = () => void
type Composer = {
  state: { getSnapshot: () => { draft: string; attachmentIds: readonly string[]; phase: string } }
  insertQuote: (
    text: string,
    display: { label: string; title: string; detail: string; body: string }
  ) => boolean
  setDraft: (text: string) => void
  addAttachments?: (ids: readonly string[]) => boolean
  submit: (mode?: undefined, source?: 'click') => void
  focus: () => void
}
type DraftAttachment = { id: string; kind: string }
type Conversation = {
  input: { for: (scope: Scope) => Composer }
  createDrafts?: (sid: string, files: File[], uploadImages: boolean) => readonly DraftAttachment[]
  releaseDraftAttachments?: (drafts: readonly DraftAttachment[]) => void
}
type Scope = { get: (key: 'conversation') => Conversation | undefined }
type HostContext = {
  conversation: Conversation
  uiConversation: { events: { register: (definition: object) => void } }
  remote: {
    $mount: (info: typeof remote) => Promise<Dispose>
    novelaiDesk: {
      dispatch: (s: string) => Promise<{ ok: boolean; value: string; error?: { message: string } }>
    }
  }
  effect: (fn: () => Dispose, description: string) => void
  inject: (keys: string[], fn: (ctx: HostContext) => void) => void
  sessions: { scope: (id: string) => Scope | undefined }
  sidebarRight: {
    openTab: (kind: string) => void
    isFullscreen: () => boolean
    exitFullscreen: () => void
    toggleExpanded: () => void
  }
  sidebarRightTabs: { register: (config: object) => Dispose }
  slots: {
    inject: (name: string, fn: () => unknown) => void
    register: (config: object, view: React.ComponentType<SlotProps>) => Dispose
  }
}
type SessionList = { byId: Record<string, { projectionValues?: { agentPreset?: string } }> }
type SlotProps = {
  turn?: { data: Map<string, Card[]>; end?: { seq: number } }
  seq?: number
  sessionId: string
  useSessions?: (select: (state: SessionList) => string | undefined) => string | undefined
  phase?: string
  block?: { isError?: boolean; content?: { type: string; text?: string }[] }
  inspect?: () => void
}
type Receipt = {
  base: number
  ideas?: { id: string; title: string; reason: string; changed: string[] }[]
  status?: JobStatus
  image?: Picture
  model?: string
  seed?: number
  steps?: number
}
function receipt(block: SlotProps['block']): Receipt | undefined {
  try {
    return JSON.parse(
      block?.content
        ?.filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('') || ''
    )
  } catch {
    return undefined
  }
}
type Card = { id: string; title: string; reason: string; seq: number; image?: Picture; desk?: boolean }
const toolNames = ['nai_read', 'nai_propose', 'nai_generate', 'nai_look']
type Event = {
  type: string
  seq: number
  data: {
    turn: number
    name?: string
    callId?: string
    message?: SlotProps['block'] & { source?: { callId?: string } }
  }
}
type Turn = { turn: number; calls: string[]; cards: Card[] }
const key = 'dsh-novelai/ideas'
// Replaying a DSH transcript must rebuild the same cards without creating new drafts.
const cardEvents = {
  kind: key,
  match(event: Event) {
    const id = String(event.data.turn)
    if (event.type === 'turn/start') return { id, role: 'start' }
    if (
      (event.type === 'tool/call' && toolNames.includes(event.data.name ?? '')) ||
      event.type === 'tool/result'
    )
      return { id, role: 'update' }
    return null
  },
  start(_: unknown, { event }: { event: Event }): Turn {
    return { turn: event.data.turn, calls: [], cards: [] }
  },
  update({ state }: { state: Turn }, { event }: { event: Event }) {
    if (event.type === 'tool/call') {
      const hasResultCard = event.data.name === 'nai_propose' || event.data.name === 'nai_generate'
      return {
        ...state,
        calls: hasResultCard ? [...state.calls, String(event.data.callId)] : state.calls,
        cards: state.cards.length
          ? state.cards
          : [{ id: 'desk', title: '查看画台', reason: 'NovelAI', seq: event.seq, desk: true }]
      }
    }
    const block = event.data.message
    if (!block || block.isError || !state.calls.includes(String(block.source?.callId))) return state
    const result = receipt(block)
    const pic = result?.image
    if (result?.status === 'success' && pic?.id && !state.cards.some((c) => c.id === pic.id)) {
      const card: Card = {
        id: pic.id,
        title: pic.name,
        seq: event.seq,
        image: pic,
        reason: [
          modelLabel(result.model ?? ''),
          pic.width + ' × ' + pic.height,
          result.steps + ' 步',
          'Seed ' + result.seed
        ].join(' · ')
      }
      return { ...state, cards: [...state.cards.filter((c) => !c.desk), card] }
    }
    const ideas = result?.ideas
    if (!ideas?.length) return state
    const fresh = ideas
      .filter((i) => !state.cards.some((c) => c.id === i.id))
      .map((i) => ({ id: i.id, title: i.title, reason: i.reason, seq: event.seq }))
    return fresh.length ? { ...state, cards: [...state.cards.filter((c) => !c.desk), ...fresh] } : state
  },
  buildLocationData({ state }: { state?: Turn }, scope: string, previous?: { value: Card[] }) {
    if (scope !== 'turn' || !state?.cards.length) return null
    return previous?.value === state.cards
      ? previous
      : { kind: 'turn', turn: state.turn, key, value: state.cards }
  }
}
export function composerReference(ctx: HostContext, sid: string, ref: AiReference) {
  const scope = ctx.sessions.scope(sid)
  const input = scope?.get('conversation')?.input.for(scope)
  if (!input) throw Error('对话尚未就绪，请先打开当前会话')
  const current = input.state.getSnapshot()
  if (current.phase !== 'plain') throw Error('当前输入框正在处理消息，请稍后重试')
  // Never send a pre-existing draft, attachment, or unrelated user selection.
  const summary = { label: ref.label, title: ref.label, detail: 'NovelAI 画台', body: ref.body }
  const empty = current.draft === '' && !current.attachmentIds.length
  if (!ref.quoteOnly && empty) {
    input.setDraft(ref.request)
    if (ref.context && !input.insertQuote(ref.context, summary))
      throw Error('无法插入图片引用，请重新打开图片分享')
    input.submit(undefined, 'click')
    return 'sent' as const
  }
  if (ref.prefill && empty) input.setDraft(ref.prefill)
  if (!input.insertQuote([ref.request, ref.context].filter(Boolean).join('\n'), summary))
    throw Error('未能插入引用，请在可编辑时重试')
  if (ctx.sidebarRight.isFullscreen()) {
    ctx.sidebarRight.exitFullscreen()
    if (ctx.sidebarRight.isFullscreen()) ctx.sidebarRight.toggleExpanded()
  }
  input.focus()
  return 'quoted' as const
}

// DSH Web's draft factory is version-dependent. Stage a browser-only image,
// without starting an upload, replacing the draft, or submitting the composer.
async function attachPicture(ctx: HostContext, sid: string, rpc: Rpc, picture: Picture) {
  const encoded = await rpc<string>({ op: 'attachment', id: picture.id })
  const scope = ctx.sessions.scope(sid)
  const conversation = scope?.get('conversation')
  const input = scope && conversation?.input.for(scope)
  if (!conversation?.createDrafts || !conversation.releaseDraftAttachments || !input?.addAttachments)
    throw Error('当前宿主不支持添加图片，请下载后手动添加')
  if (input.state.getSnapshot().phase !== 'plain') throw Error('请在输入框空闲时添加图片')
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  const file = new File([bytes], 'novelai-' + picture.id.slice(0, 8) + '.png', { type: 'image/png' })
  const drafts = conversation.createDrafts(sid, [file], false)
  try {
    if (drafts.length !== 1 || drafts[0].kind !== 'image' || !input.addAttachments([drafts[0].id]))
      throw Error('无法添加图片，请检查当前对话输入框')
  } catch (error) {
    conversation.releaseDraftAttachments(drafts)
    throw error
  }
  if (ctx.sidebarRight.isFullscreen()) ctx.sidebarRight.exitFullscreen()
  input.focus()
}
export async function apply(context: HostContext) {
  const unmount = await context.remote.$mount(remote)
  context.inject(['remote.novelaiDesk'], (ctx) => {
    const sessions = new Map<string, Session>()
    ctx.effect(() => {
      const tag = document.createElement('style')
      tag.textContent = css
      document.head.appendChild(tag)
      return () => {
        tag.remove()
        sessions.clear()
      }
    }, 'NovelAI styles')
    const get = (sid: string) => {
      const existing = sessions.get(sid)
      if (existing) return existing
      const rpc: Rpc = async (action) => {
        const response = await ctx.remote.novelaiDesk.dispatch(JSON.stringify({ session: sid, action }))
        if (!response.ok) throw Error(response.error?.message || '画台服务未连接')
        const result = JSON.parse(response.value)
        if (result.error) throw Error(result.error)
        return result.data
      }
      const value = new Session({
        rpc,
        attach:
          ctx.conversation.createDrafts && ctx.conversation.releaseDraftAttachments
            ? (picture) => attachPicture(ctx, sid, rpc, picture)
            : undefined,
        ask: (ref) => composerReference(ctx, sid, ref)
      })
      sessions.set(sid, value)
      return value
    }
    function Surface(props: SlotProps) {
      return <App key={props.sessionId} session={get(props.sessionId)} />
    }
    function EntryButton({ sid }: { sid: string }) {
      const session = get(sid)
      const { data, busy } = useSyncExternalStore(session.subscribe, session.snapshot)
      const [error, setError] = useState('')
      const count = data?.proposals.length || 0
      return (
        <div className="ni-dock">
          <DirectSwitch
            disabled={!data || busy}
            enabled={data?.direct}
            onClick={() => {
              setError('')
              if (!data?.configured) {
                session.showConnection()
                ctx.sidebarRight.openTab('novelai')
                return
              }
              void session.mutate({ op: 'direct', enabled: !data.direct }).catch((e) => setError(explain(e)))
            }}
          />
          <button
            type="button"
            className="ni-host-entry"
            onClick={() => {
              if (count) session.showIdea(data!.proposals[0].id)
              ctx.sidebarRight.openTab('novelai')
            }}
          >
            <Logo />
            <b>打开画台</b>
            {count > 0 && <span>{count} 个方案</span>}
            {data?.jobs[0]?.status === 'running' && <LoaderCircle className="ni-spin" />}
            <ArrowUpRight />
          </button>
          {error && <small role="alert">{error}</small>}
        </div>
      )
    }
    // A dormant conversation needs neither a draft nor a polling loop.
    function QuickEntry({ sid }: { sid: string }) {
      const session = get(sid)
      const [active, setActive] = useState(!!session.snapshot().data)
      useEffect(() => {
        if (active) return
        let disposed = false
        const unsubscribe = session.onReady(() => setActive(true))
        void session.host
          .rpc<boolean>({ op: 'hasDesk' })
          .then((found) => {
            if (!disposed && found) setActive(true)
          })
          .catch(() => {})
        return () => {
          disposed = true
          unsubscribe()
        }
      }, [active, session])
      if (active) return <EntryButton sid={sid} />
      return (
        <button
          type="button"
          className="ni-host-entry"
          title="打开画台，设置本会话的 Opus 直出"
          onClick={() => {
            setActive(true)
            ctx.sidebarRight.openTab('novelai')
          }}
        >
          <Logo /> NovelAI
        </button>
      )
    }
    function Entry({ sessionId, useSessions }: SlotProps) {
      const preset = useSessions?.((state) => state.byId[sessionId]?.projectionValues?.agentPreset)
      return preset === 'novelai' ? (
        <EntryButton key={sessionId} sid={sessionId} />
      ) : (
        <QuickEntry key={sessionId} sid={sessionId} />
      )
    }
    function Call({ sessionId, phase, block, inspect, tool }: SlotProps & { tool: string }) {
      const done = phase === 'result',
        failed = done && block?.isError
      const result = done && !failed ? receipt(block) : undefined
      const propose = tool === 'nai_propose'
      const generate = tool === 'nai_generate'
      const status = {
        success: '已入库',
        running: '生成中',
        partial: '收到部分图片',
        failed: '未生成',
        unknown: '待核对'
      }
      return (
        <div className="ni-host-call">
          <div>
            {failed || result?.status === 'failed' || result?.status === 'unknown' ? (
              <AlertCircle />
            ) : done ? (
              <Check />
            ) : (
              <LoaderCircle className="ni-spin" />
            )}
            <strong>
              {generate
                ? 'AI 直出'
                : propose
                  ? '构图方案'
                  : tool === 'nai_look'
                    ? '查看分享图片'
                    : '读取画稿'}
            </strong>
            <span>
              {failed
                ? '需调整'
                : !done
                  ? generate
                    ? '正在绘制…'
                    : '处理中…'
                  : generate
                    ? result?.status
                      ? status[result.status]
                      : '查看记录'
                    : propose
                      ? (result?.ideas?.length || 0) + ' 个待选'
                      : tool === 'nai_look'
                        ? '已读取'
                        : 'v' + (result?.base ?? '–')}
            </span>
            <button
              onClick={() => {
                if (generate && result?.image) get(sessionId).showImage(result.image)
                ctx.sidebarRight.openTab('novelai')
              }}
            >
              查看画台
            </button>
            {inspect && <button onClick={inspect}>详情</button>}
          </div>
          {propose &&
            result?.ideas?.map((idea) => (
              <button
                key={idea.id}
                onClick={() => {
                  get(sessionId).showIdea(idea.id)
                  ctx.sidebarRight.openTab('novelai')
                }}
              >
                <Sparkles />
                <span>
                  <b>{idea.title}</b>
                  <small>{idea.reason}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
        </div>
      )
    }
    const slot = (name: string, config: object, view: React.ComponentType<SlotProps>) =>
      ctx.slots.inject(name, () => ctx.slots.register({ name, ...config }, view))
    ctx.effect(
      () =>
        ctx.sidebarRightTabs.register({
          id,
          kind: 'novelai',
          title: () => 'NovelAI 画台',
          guide: [
            {
              id: 'novelai',
              order: 29,
              title: () => 'NovelAI 画台',
              description: () => '对话直出、审阅方案与生成插画'
            }
          ]
        }),
      'NovelAI tab'
    )
    function DrawingCard({ sid, card, picture }: { sid: string; card: Card; picture: Picture }) {
      const session = get(sid)
      const { rpc } = session.host
      const [error, setError] = useState('')
      const [working, setWorking] = useState(false)
      const cover = useRef<HTMLButtonElement>(null)
      const [visible, setVisible] = useState(false)
      useEffect(() => {
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
              setVisible(true)
              observer.disconnect()
            }
          },
          { rootMargin: '240px' }
        )
        if (cover.current) observer.observe(cover.current)
        return () => observer.disconnect()
      }, [])
      async function act(fn: () => unknown) {
        setError('')
        setWorking(true)
        try {
          await fn()
        } catch (e) {
          setError(explain(e))
        } finally {
          setWorking(false)
        }
      }
      return (
        <article className="ni-drawing">
          <button
            className="ni-drawing-cover"
            ref={cover}
            aria-label={'查看成图 ' + picture.name}
            onClick={() =>
              act(async () => {
                const current = await rpc<Picture>({ op: 'picture', id: picture.id })
                session.showImage(current)
                ctx.sidebarRight.openTab('novelai')
              })
            }
          >
            <span
              style={{
                width: 'min(100%, ' + Math.min(picture.width, (420 * picture.width) / picture.height) + 'px)',
                aspectRatio: picture.width + ' / ' + picture.height
              }}
            >
              {visible && <PictureImg rpc={rpc} id={picture.id} name={picture.name} thumb="chat" />}
            </span>
          </button>
          <div className="ni-drawing-caption">
            <b>{card.title}</b>
            <small>{card.reason}</small>
            <div>
              <button
                disabled={working}
                onClick={() =>
                  act(() => {
                    composerReference(ctx, sid, {
                      label: '沿用这张图',
                      body: picture.name,
                      quoteOnly: true,
                      prefill: session.snapshot().data?.direct ? '再画一张，' : undefined,
                      request: '沿用这张图的生成参数和实际种子。',
                      context: 'nai_read image=' + picture.id + '，仅引用参数。'
                    })
                  })
                }
              >
                <MessageSquarePlus /> 继续改
              </button>
              {session.host.attach && (
                <button
                  disabled={working}
                  title="将去除元数据的图片放入输入框，发送后模型可见"
                  onClick={() => act(() => session.host.attach!(picture))}
                >
                  <Paperclip /> 加为附件
                </button>
              )}
              <button
                disabled={working}
                onClick={() =>
                  act(async () => download(await loadImage(rpc, picture.id), picture.name + '.png'))
                }
              >
                <Download /> 下载原图
              </button>
            </div>
            {error && <small role="alert">{error}</small>}
          </div>
        </article>
      )
    }
    function Tail({ turn, sessionId, seq }: SlotProps) {
      const cards = turn?.data.get(key)?.filter((c) => c.seq <= (turn?.end?.seq ?? seq ?? Infinity))
      return cards?.length ? (
        <div className="ni-host-call ni-tail">
          {cards.map((card) =>
            card.image ? (
              <DrawingCard key={card.id} sid={sessionId} card={card} picture={card.image} />
            ) : (
              <button
                key={card.id}
                onClick={() => {
                  if (!card.desk) get(sessionId).showIdea(card.id)
                  ctx.sidebarRight.openTab('novelai')
                }}
              >
                <Sparkles />
                <span>
                  <b>{card.title}</b>
                  <small>{card.reason}</small>
                </span>
                <ChevronRight />
              </button>
            )
          )}
        </div>
      ) : null
    }
    ctx.uiConversation.events.register(cardEvents)
    slot('conversation.chat.turnTail', { id: key, order: 16 }, Tail)
    slot('sidebar.right.pane.tab', { key: id }, Surface)
    slot('conversation.view', { id: 'novelai', order: 21, label: () => '画台' }, Surface)
    slot('conversation.hero.options', { id, order: 16 }, Entry)
    slot('conversation.composer.dock', { id, order: 16 }, Entry)
    for (const tool of toolNames)
      slot('tool.call.toolview', { key: tool }, (props) => <Call {...props} tool={tool} />)
  })
  return unmount
}
