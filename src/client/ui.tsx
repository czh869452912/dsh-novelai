import React, { useEffect, useId, useRef, useState, createContext, useContext } from 'react'
import { Check, ChevronDown, Lock, LockOpen, X, Zap, type LucideIcon } from 'lucide-react'
import {
  groups,
  type AiReference,
  type Group,
  type Picture,
  type Recipe,
  type Rpc,
  type StudioState
} from '../core/recipe.js'
import type { Session } from './session.js'

export type Page = 'draw' | 'ideas' | 'gallery'
export type Tab = 'prompt' | 'characters' | 'refs' | 'settings'
export type Modal =
  'connection' | 'versions' | 'image' | 'prompt' | 'mask' | 'history' | 'reset' | 'metadata' | 'info' | 'demo'
export type DeskContext = {
  session: Session
  state: StudioState
  d: Recipe
  api: Rpc
  busy: boolean
  change: (patch: Partial<Recipe>, label?: string) => void
  run: (fn: () => Promise<unknown> | unknown) => void
  note: (msg: string) => void
  page: (page: Page) => void
  tab: (tab: Tab) => void
  modal: (m: Modal | null) => void
  view: (p: Picture) => void
  ask: (ref: AiReference) => void
  preview: (upscale?: string) => void
  choose: (where: 'source' | 'ref' | 'view' | 'metadata') => void
  setSource: (picture: Picture) => void
  addRef: (picture: Picture) => void
}
export const Context = createContext<DeskContext | null>(null)
export function useDesk() {
  return useContext(Context)!
}
export function DirectSwitch({
  enabled,
  disabled,
  onClick
}: {
  enabled?: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="ni-host-entry ni-opus"
      role="switch"
      aria-checked={!!enabled}
      aria-label="Opus 直出"
      disabled={disabled}
      title={
        enabled
          ? '发“画一张…”即可出图，每次一张。点击关闭本会话直出'
          : '允许本会话按明确指令直接生成一张文生图。检查 Opus 额度，实际费用以 NovelAI 为准'
      }
      onClick={onClick}
    >
      <Zap /> Opus 直出 <i aria-hidden="true" />
    </button>
  )
}
export const time = (date: number) =>
  new Date(date).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
export function IconButton({
  icon: Icon,
  label,
  children,
  ...props
}: { icon: LucideIcon; label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={'ni-icon ' + (props.className || '')}
    >
      <Icon size={16} />
      {children}
    </button>
  )
}
export function LockButton({ group }: { group: Group }) {
  const { state, session } = useDesk()
  const locked = state.locks.includes(group)
  const label = groups[group].name
  return (
    <IconButton
      label={locked ? '允许 AI 修改' + label : '对 AI 锁定' + label}
      aria-pressed={locked}
      icon={locked ? Lock : LockOpen}
      onClick={() =>
        session.change(
          {},
          locked ? state.locks.filter((g) => g !== group) : [...state.locks, group],
          '锁定设置'
        )
      }
    />
  )
}
export function GroupTitle({
  children,
  group,
  aside
}: {
  children: React.ReactNode
  group?: Group
  aside?: React.ReactNode
}) {
  return (
    <div className="ni-row ni-label">
      <strong>{children}</strong>
      {aside}
      {group && <LockButton group={group} />}
    </div>
  )
}
export function ModalBox({
  title,
  children,
  close,
  wide,
  footer
}: {
  title: string
  children: React.ReactNode
  close: () => void
  wide?: boolean
  footer?: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  useEffect(() => {
    const before = document.activeElement
    ref.current?.focus({ preventScroll: true })
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div
      className="ni-overlay"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
          return
        }
        if (e.key === 'Tab') {
          const nodes = [
            ...ref.current!.querySelectorAll<HTMLElement>(
              'a[href],button:enabled,input:enabled,select:enabled,textarea:enabled,[tabindex="0"]'
            )
          ].filter((n) => n.getClientRects().length)
          const first = nodes[0],
            last = nodes.at(-1)
          if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
            e.preventDefault()
            last?.focus()
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault()
            first?.focus()
          }
        }
      }}
    >
      <div
        className={'ni-modal' + (wide ? ' ni-wide' : '')}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        ref={ref}
        aria-labelledby={id}
      >
        <div className="ni-modal-head ni-between">
          <h3 id={id}>{title}</h3>
          <IconButton icon={X} label="关闭" onClick={close} />
        </div>
        <div className="ni-modal-body">{children}</div>
        {footer && <div className="ni-modal-foot">{footer}</div>}
      </div>
    </div>
  )
}
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false
}: {
  label: string
  value: T
  options: Record<T, string>
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <span className="ni-select">
      <select
        disabled={disabled}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {(Object.keys(options) as T[]).map((k) => (
          <option value={k} key={k}>
            {options[k]}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </span>
  )
}
export function NumberBox({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled = false,
  placeholder
}: {
  label: string
  value: number | null
  min: number
  max: number
  step?: number
  onChange: (n: number) => void
  disabled?: boolean
  placeholder?: string
}) {
  const [text, set] = useState(value === null ? '' : String(value))
  useEffect(() => set(value === null ? '' : String(value)), [value])
  return (
    <input
      className="ni-num"
      aria-label={label}
      type="number"
      disabled={disabled}
      value={text}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      onBlur={() => set(value === null ? '' : String(value))}
      onChange={(e) => {
        const v = e.target.value
        set(v)
        if (v !== '' && Number.isFinite(+v) && +v >= min && +v <= max && (step < 1 || Number.isInteger(+v)))
          onChange(+v)
      }}
    />
  )
}
export function Range({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onChange,
  disabled = false
}: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (value: number) => void
  disabled?: boolean
}) {
  return (
    <div className="ni-range">
      <span>{label}</span>
      <input
        aria-label={label + '滑杆'}
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
      />
      <NumberBox {...{ label, value, min, max, step, onChange, disabled }} />
    </div>
  )
}
export function Toggle({
  label,
  value,
  onChange,
  disabled = false
}: {
  label: string
  value: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      className="ni-toggle"
      aria-checked={value}
      disabled={disabled}
      onClick={() => onChange(!value)}
    >
      <span className="ni-tick">{value && <Check size={12} />}</span>
      {label}
    </button>
  )
}
export async function loadImage(api: Rpc, id: string, thumb: boolean | 'chat' = false) {
  return 'data:image/png;base64,' + (await api<string>({ op: 'image', id, thumb }))
}
export function PictureImg({
  id,
  thumb = false,
  name = '',
  ...props
}: {
  id: string
  thumb?: boolean | 'chat'
  name?: string
  rpc?: Rpc
} & React.ImgHTMLAttributes<HTMLImageElement>) {
  const context = useContext(Context)
  const { rpc, ...attributes } = props
  const api = rpc ?? context!.api
  const [url, set] = useState('')
  useEffect(() => {
    let active = true
    set('')
    loadImage(api, id, thumb).then(
      (v) => {
        if (active) set(v)
      },
      () => {
        if (active) set('error')
      }
    )
    return () => {
      active = false
    }
  }, [id, thumb, api])
  return url === 'error' ? (
    <span className="ni-danger">无法读取图片</span>
  ) : url ? (
    <img alt={name} {...attributes} src={url} />
  ) : (
    <span className="ni-loading" aria-label="读取图片" />
  )
}
export function download(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
  link.click()
}
export function downloadText(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  download(url, name)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
