import { Viewer } from './Viewer.js'
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertCircle,
  Check,
  ChevronRight,
  Download,
  LoaderCircle,
  MessageSquarePlus,
  Paperclip,
  Sparkles
} from 'lucide-react'
import { remote } from '../dsh/contract.js'
import { modelLabel, type ChatReference, type JobStatus, type Picture, type Rpc } from '../core/recipe.js'
import { App, Logo } from './App.js'
import { explain, Session } from './session.js'
import { DirectSwitch, download, loadImage, PictureImg } from './ui.js'
import css from './style.css'
import comicCss from './comic/comic.css'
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
  state: { getSnapshot: () => { phase: string } }
  insertQuote: (
    text: string,
    display: { label: string; title: string; detail: string; body: string }
  ) => boolean
  addAttachments?: (ids: readonly string[]) => boolean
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
type SlotProps = {
  turn?: { data: Map<string, Card[]>; end?: { seq: number } }
  seq?: number
  sessionId: string
  phase?: string
  block?: { isError?: boolean; content?: { type: string; text?: string }[] }
  inspect?: () => void
}
type Receipt = {
  mode?: 'comic'
  count?: number
  base: number
  ideas?: { id: string; title: string; reason: string; changed: string[] }[]
  path?: string
  review?: { vision: string }[]
  matches?: unknown[]
  status?: JobStatus
  image?: Picture
  model?: string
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
type Card = { id: string; title: string; reason: string; seq: number; image?: Picture }
const toolNames = [
  'nai_read',
  'nai_propose',
  'nai_edit',
  'nai_generate',
  'nai_look',
  'nai_tags',
  'nai_save',
  'nai_storyboard'
]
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
      (event.type === 'tool/call' &&
        (event.data.name === 'nai_propose' || event.data.name === 'nai_generate')) ||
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
      return { ...state, calls: [...state.calls, String(event.data.callId)] }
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
        reason: [modelLabel(result.model ?? ''), pic.width + ' × ' + pic.height].filter(Boolean).join(' · ')
      }
      return { ...state, cards: [...state.cards, card] }
    }
    const ideas = result?.ideas
    if (!ideas?.length) return state
    const fresh = ideas
      .filter((i) => !state.cards.some((c) => c.id === i.id))
      .map((i) => ({ id: i.id, title: i.title, reason: i.reason, seq: event.seq }))
    return fresh.length ? { ...state, cards: [...state.cards, ...fresh] } : state
  },
  buildLocationData({ state }: { state?: Turn }, scope: string, previous?: { value: Card[] }) {
    if (scope !== 'turn' || !state?.cards.length) return null
    return previous?.value === state.cards
      ? previous
      : { kind: 'turn', turn: state.turn, key, value: state.cards }
  }
}
export function composerReference(ctx: HostContext, sid: string, ref: ChatReference) {
  const scope = ctx.sessions.scope(sid)
  const input = scope?.get('conversation')?.input.for(scope)
  if (!input) throw Error('对话尚未就绪，请先打开当前会话')
  const current = input.state.getSnapshot()
  if (current.phase !== 'plain') throw Error('当前输入框正在处理消息，请稍后重试')
  // Reference only. The composer owns all message text and every submit.
  const summary = { label: ref.label, title: ref.label, detail: 'NovelAI 画台', body: ref.body }
  if (!input.insertQuote(ref.context, summary)) throw Error('未能插入引用，请在可编辑时重试')
  if (ctx.sidebarRight.isFullscreen()) {
    ctx.sidebarRight.exitFullscreen()
    if (ctx.sidebarRight.isFullscreen()) ctx.sidebarRight.toggleExpanded()
  }
  input.focus()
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
      tag.textContent = css + comicCss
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
        quote: (ref) => composerReference(ctx, sid, ref)
      })
      sessions.set(sid, value)
      return value
    }
    function Surface(props: SlotProps) {
      return <App key={props.sessionId} session={get(props.sessionId)} />
    }
    function Controls({ sid }: { sid: string }) {
      const session = get(sid)
      const { data, busy } = useSyncExternalStore(session.subscribeDock, session.snapshot)
      const [error, setError] = useState('')
      const [pending, setPending] = useState(false)
      async function toggle() {
        setError('')
        setPending(true)
        try {
          if (!data) await session.refresh()
          const state = session.snapshot()
          if (!state.data) throw Error(state.error || '请稍后重试')
          if (!state.data.configured) {
            session.showConnection()
            ctx.sidebarRight.openTab('novelai')
          } else if (!data && state.data.direct) {
            // A second window already enabled this session while it was dormant.
            return
          } else {
            await session.mutate({ op: 'direct', enabled: !data?.direct })
          }
        } catch (e) {
          setError(explain(e))
        } finally {
          setPending(false)
        }
      }
      return (
        <div className="ni-dock">
          <div className="ni-controls" role="group" aria-label="NovelAI">
            <button
              type="button"
              className="ni-host-entry"
              title="打开画台，编辑提示词、查看画库和手动生成"
              onClick={async () => {
                await session.syncForOpen()
                ctx.sidebarRight.openTab('novelai')
              }}
            >
              <Logo />
              {data?.comic ? 'NovelAI 漫画' : 'NovelAI 画台'}
              {data?.jobs[0]?.status === 'running' && <LoaderCircle className="ni-spin" />}
            </button>
            {data?.comic ? (
              <button
                className="ni-host-entry"
                title="漫画模式暂停 Opus 直出，请在画台逐次确认"
                onClick={() => ctx.sidebarRight.openTab('novelai')}
              >
                {data.comic.proposal ? '分镜待采纳' : '手动出图'}
              </button>
            ) : (
              <DirectSwitch disabled={busy || pending} enabled={data?.direct} onClick={toggle} />
            )}
          </div>
          {error && <small role="alert">{error}</small>}
        </div>
      )
    }
    function Entry({ sessionId }: SlotProps) {
      return <Controls key={sessionId} sid={sessionId} />
    }
    function Call({ phase, block, inspect, tool }: SlotProps & { tool: string }) {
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
              {tool === 'nai_storyboard'
                ? '漫画分镜'
                : generate
                  ? 'NovelAI 绘图'
                  : propose
                    ? '构图方案'
                    : tool === 'nai_look'
                      ? '查看图片'
                      : tool === 'nai_edit'
                        ? '修改提示词'
                        : tool === 'nai_save'
                          ? '保存成图'
                          : tool === 'nai_tags'
                            ? '查询标签'
                            : result?.mode === 'comic'
                              ? '读取漫画分镜'
                              : Array.isArray(result?.review) &&
                                  result.review.some((v) => v.vision === 'attached')
                                ? '查看成图与画稿'
                                : '读取画稿'}
            </strong>
            <span>
              {failed
                ? '需调整'
                : !done
                  ? generate
                    ? '正在绘制…'
                    : '处理中…'
                  : tool === 'nai_storyboard'
                    ? (result?.count ?? 0) + ' 格待审'
                    : generate
                      ? result?.status
                        ? status[result.status]
                        : '查看记录'
                      : propose
                        ? (result?.ideas?.length || 0) + ' 个待选'
                        : tool === 'nai_look'
                          ? '已读取'
                          : tool === 'nai_save'
                            ? (result?.path ?? '已保存')
                            : tool === 'nai_tags'
                              ? (result?.matches?.length ?? 0) + ' 个候选'
                              : 'v' + (result?.base ?? '–')}
            </span>
            {inspect && <button onClick={inspect}>详情</button>}
          </div>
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
              description: () => '手动编辑提示词与参数、查看成图和画库'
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
      const [large, openLarge] = useState(false)
      const details = () =>
        void act(async () => {
          const current = await rpc<Picture>({ op: 'picture', id: picture.id })
          session.showImage(current)
          ctx.sidebarRight.openTab('novelai')
        })
      const cover = useRef<HTMLButtonElement>(null)
      const [visible, setVisible] = useState(false)
      useEffect(() => {
        // Update an already-open desk immediately when a new result appears.
        // Older replayed cards do not move the canvas or trigger another save.
        const latest = session.snapshot().data?.jobs[0]
        if (
          !latest ||
          latest.created < picture.created ||
          (latest.id === picture.job && latest.status === 'running')
        )
          void session.refresh()
      }, [session, picture.id])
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
          {large && <Viewer picture={picture} api={rpc} close={() => openLarge(false)} details={details} />}
          <button
            className="ni-drawing-cover"
            ref={cover}
            aria-label={'查看成图 ' + picture.name}
            title="放大查看原图"
            onClick={() => openLarge(true)}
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
                      context: 'nai_read image=' + picture.id + '，仅引用参数。'
                    })
                  })
                }
              >
                <MessageSquarePlus /> 继续改
              </button>
              <button disabled={working} onClick={details}>
                参数详情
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
                  get(sessionId).showIdea(card.id)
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
