import React, { useSyncExternalStore } from 'react'
import { ArrowUpRight, Check, ChevronRight, LoaderCircle, Sparkles } from 'lucide-react'
import { remote } from '../dsh/contract.js'
import type { AiReference, Rpc } from '../core/recipe.js'
import { App, Logo } from './App.js'
import { Session } from './session.js'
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
  submit: (mode?: undefined, source?: 'click') => void
  focus: () => void
}
type Scope = { get: (key: 'conversation') => { input: { for: (scope: Scope) => Composer } } | undefined }
type HostContext = {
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
type Receipt = { base: number; ideas?: { id: string; title: string; reason: string; changed: string[] }[] }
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
type Card = { id: string; title: string; reason: string; seq: number }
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
const proposalEvents = {
  kind: key,
  match(event: Event) {
    const id = String(event.data.turn)
    if (event.type === 'turn/start') return { id, role: 'start' }
    if ((event.type === 'tool/call' && event.data.name === 'nai_propose') || event.type === 'tool/result')
      return { id, role: 'update' }
    return null
  },
  start(_: unknown, { event }: { event: Event }): Turn {
    return { turn: event.data.turn, calls: [], cards: [] }
  },
  update({ state }: { state: Turn }, { event }: { event: Event }) {
    if (event.type === 'tool/call') return { ...state, calls: [...state.calls, String(event.data.callId)] }
    const block = event.data.message
    if (!block || block.isError || !state.calls.includes(String(block.source?.callId))) return state
    const ideas = receipt(block)?.ideas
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
export function composerReference(ctx: HostContext, sid: string, ref: AiReference) {
  const scope = ctx.sessions.scope(sid)
  const input = scope?.get('conversation')?.input.for(scope)
  if (!input) throw Error('对话尚未就绪，请先打开 NovelAI 画台会话')
  const current = input.state.getSnapshot()
  if (current.phase !== 'plain') throw Error('当前输入框正在处理消息，请稍后重试')
  // Never send a pre-existing draft, attachment, or unrelated user selection.
  const summary = { label: ref.label, title: ref.label, detail: 'NovelAI 画台', body: ref.body }
  if (!ref.quoteOnly && current.draft === '' && !current.attachmentIds.length) {
    input.setDraft(ref.request)
    if (ref.context && !input.insertQuote(ref.context, summary))
      throw Error('无法插入图片引用，请重新打开图片分享')
    input.submit(undefined, 'click')
    return 'sent' as const
  }
  if (!input.insertQuote([ref.request, ref.context].filter(Boolean).join('\n'), summary))
    throw Error('未能插入引用，请在可编辑时重试')
  if (ctx.sidebarRight.isFullscreen()) {
    ctx.sidebarRight.exitFullscreen()
    if (ctx.sidebarRight.isFullscreen()) ctx.sidebarRight.toggleExpanded()
  }
  input.focus()
  return 'quoted' as const
}
export async function apply(context: HostContext) {
  const unmount = await context.remote.$mount(remote)
  context.inject(['remote.novelaiDesk'], (ctx) => {
    const sessions = new Map<string, Session>()
    const presets = new Map<string, string | undefined>()
    ctx.effect(() => {
      const tag = document.createElement('style')
      tag.textContent = css
      document.head.appendChild(tag)
      return () => {
        tag.remove()
        sessions.clear()
        presets.clear()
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
        ask: (ref) => {
          if (presets.get(sid) !== 'novelai') throw Error('请在 DSH 的「NovelAI 画台」预设会话里使用 AI 构图')
          return composerReference(ctx, sid, ref)
        }
      })
      sessions.set(sid, value)
      return value
    }
    function usePreset({ sessionId, useSessions }: SlotProps) {
      const preset = useSessions?.((state) => state.byId[sessionId]?.projectionValues?.agentPreset)
      if (preset !== undefined) presets.set(sessionId, preset)
      return preset
    }
    function Surface(props: SlotProps) {
      usePreset(props)
      return <App key={props.sessionId} session={get(props.sessionId)} />
    }
    function EntryButton({ sid }: { sid: string }) {
      const session = get(sid)
      const { data } = useSyncExternalStore(session.subscribe, session.snapshot)
      const count = data?.proposals.length || 0
      return (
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
      )
    }
    function Entry(props: SlotProps) {
      const preset = usePreset(props)
      if (preset !== 'novelai') return null
      return <EntryButton key={props.sessionId} sid={props.sessionId} />
    }
    function Call({ sessionId, phase, block, inspect, tool }: SlotProps & { tool: string }) {
      const done = phase === 'result',
        failed = done && block?.isError
      const result = done && !failed ? receipt(block) : undefined
      const propose = tool === 'nai_propose'
      return (
        <div className="ni-host-call">
          <div>
            {done ? <Check /> : <LoaderCircle className="ni-spin" />}
            <strong>{propose ? '构图方案' : tool === 'nai_look' ? '查看分享图片' : '读取画稿'}</strong>
            <span>
              {failed
                ? '需调整'
                : !done
                  ? '处理中…'
                  : propose
                    ? (result?.ideas?.length || 0) + ' 个待选'
                    : tool === 'nai_look'
                      ? '已读取'
                      : 'v' + (result?.base ?? '–')}
            </span>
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
              description: () => '构图、审阅方案与生成插画'
            }
          ]
        }),
      'NovelAI tab'
    )
    function Tail({ turn, sessionId, seq }: SlotProps) {
      const cards = turn?.data.get(key)?.filter((c) => c.seq <= (turn?.end?.seq ?? seq ?? Infinity))
      return cards?.length ? (
        <div className="ni-host-call ni-tail">
          {cards.map((card) => (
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
          ))}
        </div>
      ) : null
    }
    ctx.uiConversation.events.register(proposalEvents)
    slot('conversation.chat.turnTail', { id: key, order: 16 }, Tail)
    slot('sidebar.right.pane.tab', { key: id }, Surface)
    slot('conversation.view', { id: 'novelai', order: 21, label: () => '画台' }, Surface)
    slot('conversation.hero.options', { id, order: 16 }, Entry)
    slot('conversation.composer.dock', { id, order: 16 }, Entry)
    for (const tool of ['nai_read', 'nai_propose', 'nai_look'])
      slot('tool.call.toolview', { key: tool }, (props) => <Call {...props} tool={tool} />)
  })
  return unmount
}
