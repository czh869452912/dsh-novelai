import type { ChatReference, Group, Picture, Recipe, Rpc, StudioState } from '../core/recipe.js'
import { diff } from '../core/recipe.js'
import type { ComicBook } from '../core/comic.js'
export type Host = {
  rpc: Rpc
  quote?: (ref: ChatReference) => void
  attach?: (picture: Picture) => Promise<void>
  demo?: boolean
}
type Snapshot = {
  completion?: 'local' | 'online' | 'off'
  data?: StudioState
  dirty: boolean
  error: string
  busy: boolean
  switching?: boolean
  focus?:
    { id: string; n: number; kind: 'idea' } | { kind: 'connection' } | { kind: 'image'; picture: Picture }
}
export const explain = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请重试')

// Both the conversation view and side pane can display the same session.
// Serialize writes here, keeping any keystrokes entered after a save started.
export class Session {
  private ready = new Set<() => void>()
  // Render the same controls in every preset without creating a draft or
  // polling until the user opens the desk, enables Opus, or has existing data.
  readonly subscribeDock = (listener: () => void) => {
    if (this.state.data) return this.subscribe(listener)
    let unsubscribe: (() => void) | undefined
    const activate = () => {
      if (!this.ready.delete(activate)) return
      unsubscribe = this.subscribe(listener)
    }
    this.ready.add(activate)
    void this.host
      .rpc<boolean>({ op: 'hasDesk' })
      .then((found) => {
        if (found) activate()
      })
      .catch(() => {})
    return () => {
      this.ready.delete(activate)
      unsubscribe?.()
    }
  }
  private listeners = new Set<() => void>()
  private state: Snapshot = { dirty: false, error: '', busy: false }
  private saveTimer?: ReturnType<typeof setTimeout>
  private interval?: ReturnType<typeof setInterval>
  private focusSeq = 0
  private changes = 0
  private label = '手动编辑'
  private saving?: Promise<void>
  // View state stays local. Selecting another panel or drafting an outline
  // should never invalidate a pending proposal or write into the other mode.
  readonly comicView = { page: '', panel: '', outline: '' }
  private writing?: Promise<StudioState>
  private refreshId = 0
  private refreshing?: Promise<void>
  constructor(readonly host: Host) {}
  setCompletion(completion: NonNullable<Snapshot['completion']>) {
    this.set({ completion })
  }
  readonly snapshot = () => this.state
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) {
      void this.refresh()
      this.interval = setInterval(() => {
        if (!document.hidden) void this.refresh()
      }, 1800)
      document.addEventListener('visibilitychange', this.visibility)
      window.addEventListener('beforeunload', this.beforeUnload)
    }
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) {
        clearInterval(this.interval)
        document.removeEventListener('visibilitychange', this.visibility)
        window.removeEventListener('beforeunload', this.beforeUnload)
        void this.flush().catch(() => {})
      }
    }
  }
  private beforeUnload = (e: BeforeUnloadEvent) => {
    if (this.state.dirty) {
      e.preventDefault()
      e.returnValue = true
    }
  }
  private visibility = () => {
    if (document.hidden) void this.flush().catch(() => {})
    else void this.refresh()
  }
  private set(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch }
    if (this.state.data && this.ready.size) {
      for (const fn of this.ready) fn()
      this.ready.clear()
    }
    for (const fn of this.listeners) fn()
  }
  // The dock may still have the snapshot from before the last tool result.
  // Wait for a fresh read before exposing its picture and reuse action.
  async syncForOpen() {
    if (this.refreshing) await this.refreshing
    await this.refresh()
  }
  showIdea(id: string) {
    this.set({ focus: { kind: 'idea', id, n: ++this.focusSeq } })
    void this.syncForOpen()
  }
  showImage(picture: Picture) {
    this.set({ focus: { kind: 'image', picture } })
    void this.syncForOpen()
  }
  showConnection() {
    this.set({ focus: { kind: 'connection' } })
  }
  clearFocus() {
    if (this.state.focus) this.set({ focus: undefined })
  }
  async refresh(discard = false) {
    if (this.state.busy || (!discard && this.state.dirty) || this.saving) return
    // A first click on the switch may coincide with the dock's initial read.
    if (!discard && this.refreshing) return this.refreshing
    if (discard) clearTimeout(this.saveTimer)
    const pending = this.loadState(discard)
    this.refreshing = pending
    try {
      await pending
    } finally {
      if (this.refreshing === pending) this.refreshing = undefined
    }
  }
  private async loadState(discard: boolean) {
    const seq = ++this.refreshId
    try {
      const result = await this.host.rpc<
        StudioState | ({ unchanged: true } & Pick<StudioState, 'configured' | 'connection' | 'direct'>)
      >({
        op: 'state',
        known: discard ? undefined : this.state.data?.stamp
      })
      if (seq !== this.refreshId) return
      if ('unchanged' in result) {
        const data = this.state.data
        if (data && (data.connection !== result.connection || data.direct !== result.direct))
          this.set({
            data: {
              ...data,
              connection: result.connection,
              configured: result.configured,
              direct: result.direct
            }
          })
        if (this.state.error && !this.state.dirty) this.set({ error: '' })
      } else this.set({ data: result, dirty: false, error: '' })
    } catch (e) {
      if (seq === this.refreshId) this.set({ error: explain(e) })
    }
  }
  private edit(data: StudioState, label: string) {
    this.refreshId++
    this.changes++
    this.label = label
    this.set({ data, dirty: true })
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => void this.flush().catch(() => {}), 500)
  }
  change(patch: Partial<Recipe>, locks?: Group[], label = '手动编辑') {
    const data = this.state.data
    if (!data || data.comic || this.state.switching) return
    this.edit({ ...data, draft: { ...data.draft, ...patch }, locks: locks ?? data.locks }, label)
  }
  changeComic(update: (book: ComicBook) => void) {
    const data = this.state.data
    if (!data?.comic || this.state.switching) return
    const book = structuredClone(data.comic.book)
    update(book)
    this.edit({ ...data, comic: { ...data.comic, book } }, '漫画编辑')
  }
  async flush(): Promise<void> {
    clearTimeout(this.saveTimer)
    if (this.writing) {
      await this.writing.catch(() => {})
      return this.flush()
    }
    if (this.saving) return this.saving
    if (!this.state.dirty) return
    const persist = async () => {
      while (this.state.dirty && this.state.data) {
        const { draft, locks, rev, comic } = this.state.data,
          seq = this.changes
        try {
          const saved = await this.host.rpc(
            comic
              ? { op: 'comicSave', book: comic.book, rev: comic.rev }
              : { op: 'save', draft, locks, rev, label: this.label }
          )
          if (this.changes === seq) this.set({ data: saved, dirty: false, error: '' })
          else if (comic) {
            if (!saved.comic || !this.state.data.comic) throw Error('漫画模式已切换，请先备份并重新载入')
            this.set({ data: { ...saved, comic: { ...saved.comic, book: this.state.data.comic.book } } })
          } else {
            // Preserve subsequent keystrokes without losing fields synchronized
            // from a just-completed generation by the server.
            const local = this.state.data
            const patch = Object.fromEntries(diff(draft, local.draft).map((k) => [k, local.draft[k]]))
            this.set({ data: { ...saved, draft: { ...saved.draft, ...patch }, locks: local.locks } })
          }
        } catch (e) {
          this.set({ error: explain(e) })
          throw e
        }
      }
    }
    this.saving = persist().finally(() => {
      this.saving = undefined
    })
    return this.saving
  }
  // Only a UI event may invoke a mutation. Do not replay ambiguous operations.
  async mutate(action: { op: string; [k: string]: unknown }) {
    if (this.state.busy) throw Error('请等待当前操作完成')
    this.refreshId++
    this.set({
      busy: true,
      switching: action.op === 'workspace' || action.op === 'comicReview' || action.op === 'comicRestore'
    })
    try {
      // Revocation must still work when the draft cannot be saved (e.g. a revision conflict).
      if (action.op === 'direct' && action.enabled === false) {
        const result = await this.host.rpc(action)
        if (this.saving) await this.saving.catch(() => {})
        if (this.state.data) this.set({ data: { ...this.state.data, direct: false } })
        return result
      }
      await this.flush()
      const before = this.state.data!
      const replacesDraft = action.op === 'review' || action.op === 'reset'
      this.writing = this.host.rpc({
        ...action,
        ...(replacesDraft ? { rev: before.rev } : {}),
        ...(action.op === 'comicReview' ? { rev: before.comic?.rev } : {})
      })
      const result = await this.writing
      if (this.state.dirty) {
        const local = this.state.data!
        if (local.comic && result.comic && before.comic?.rev === result.comic.rev) {
          this.set({ data: { ...result, comic: { ...result.comic, book: local.comic.book } }, error: '' })
          return result
        }
        if (result.comic || local.comic || (!replacesDraft && result.rev !== before.rev)) {
          this.set({ error: '草稿已在另一处更新，请先备份并重新载入' })
          return result
        }
        const patch = Object.fromEntries(diff(before.draft, local.draft).map((k) => [k, local.draft[k]]))
        this.set({
          data: {
            ...result,
            draft: { ...result.draft, ...patch },
            locks: local.locks === before.locks ? result.locks : local.locks
          },
          error: ''
        })
      } else this.set({ data: result, error: '' })
      return result
    } finally {
      this.writing = undefined
      this.set({ busy: false, switching: false })
    }
  }
}
