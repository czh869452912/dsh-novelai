import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { tagAt, replaceTag, type TagResults, type Token } from '../core/tags.js'
import { useDesk } from './ui.js'

export function CompletionMode() {
  const { session } = useDesk()
  const mode = session.snapshot().completion ?? 'local'
  return (
    <select
      aria-label="标签补全"
      className="ni-completion-mode"
      title="默认只查询本地词表。开启联网后会向 NovelAI 查询当前短标签和模型名，仅本次会话有效。"
      value={mode}
      onChange={(e) => session.setCompletion(e.target.value as typeof mode)}
    >
      <option value="local">本地补全</option>
      <option value="online">联网补全</option>
      <option value="off">补全关</option>
    </select>
  )
}

// Mirror wrapping to anchor the top-layer list to the caret, even when a
// long prompt is scrolled inside a narrow side pane.
function position(editor: HTMLTextAreaElement, list: HTMLDivElement) {
  const style = getComputedStyle(editor)
  const mirror = document.createElement('div')
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    top: 0,
    left: 0,
    boxSizing: 'border-box',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    width: editor.clientWidth + 'px',
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    padding: style.padding
  })
  const caret = document.createElement('span')
  mirror.append(editor.value.slice(0, editor.selectionStart), caret)
  caret.textContent = editor.value.slice(editor.selectionStart) || '.'
  document.body.append(mirror)
  const rect = editor.getBoundingClientRect()
  const x = rect.x + caret.offsetLeft - editor.scrollLeft
  const y = rect.y + caret.offsetTop - editor.scrollTop
  mirror.remove()
  const width = Math.min(302, innerWidth - 16, Math.max(230, rect.width))
  const below = y + (parseFloat(style.lineHeight) || 22) + 5
  const above = innerHeight - below < 185 && y > innerHeight - below
  Object.assign(list.style, {
    width: width + 'px',
    left: Math.max(8, Math.min(innerWidth - width - 8, x, rect.right - width)) + 'px',
    maxHeight: Math.min(274, Math.max(68, (above ? y : innerHeight - below) - 12)) + 'px',
    top: above ? 'auto' : below + 'px',
    bottom: above ? innerHeight - y + 5 + 'px' : 'auto'
  })
}

type Props = Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  value: string
  onChange: (value: string) => void
  editor?: React.RefObject<HTMLTextAreaElement | null>
}
export function TagArea({ editor, value, onChange, ...props }: Props) {
  const { api, d, session, note } = useDesk()
  const mode = session.snapshot().completion ?? 'local'
  const inner = useRef<HTMLTextAreaElement>(null)
  const ref = editor ?? inner
  const menu = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const id = useId()
  const [token, setToken] = useState<Token & { value: string }>()
  const [result, setResult] = useState<TagResults>()
  const [active, select] = useState(0)
  const open = !!(token && result?.matches.length && token.value === value && mode !== 'off')
  function close() {
    setToken(undefined)
    setResult(undefined)
  }
  function update(node: HTMLTextAreaElement) {
    const next =
      !composing.current && mode !== 'off' && tagAt(node.value, node.selectionStart, node.selectionEnd)
    setResult(undefined)
    select(0)
    setToken(next ? { ...next, value: node.value } : undefined)
  }
  useEffect(() => {
    if (!token || token.value !== value || mode === 'off' || props.disabled) return
    let current = true,
      official = false
    const request = async (online: boolean) => {
      try {
        const res = await api<TagResults>({ op: 'tags', model: d.model, query: token.query, online })
        if (!current || document.activeElement !== ref.current || (official && !online)) return
        official = online
        setResult(res)
        select((i) => Math.min(i, Math.max(0, res.matches.length - 1)))
      } catch {
        /* Completion must not interrupt manual editing. */
      }
    }
    const local = setTimeout(() => void request(false), 120)
    const remote = mode === 'online' ? setTimeout(() => void request(true), 450) : undefined
    return () => {
      current = false
      clearTimeout(local)
      clearTimeout(remote)
    }
  }, [token, value, mode, d.model, api, props.disabled])
  useLayoutEffect(() => {
    const list = menu.current,
      node = ref.current
    if (!open || !list || !node) return
    list.showPopover?.()
    position(node, list)
    const scrolled = (e: Event) => {
      if (!(e.target instanceof Node) || !list.contains(e.target)) close()
    }
    window.addEventListener('resize', close)
    window.addEventListener('scroll', scrolled, true)
    return () => {
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', scrolled, true)
      list.hidePopover?.()
    }
  }, [open, ref])
  useEffect(() => {
    const row = menu.current?.querySelector<HTMLElement>('[aria-selected=true]')
    const parent = menu.current
    if (!row || !parent) return
    const visible =
      parent.clientHeight - (parent.querySelector<HTMLElement>('.ni-tag-hint')?.offsetHeight ?? 0)
    if (row.offsetTop < parent.scrollTop) parent.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > parent.scrollTop + visible)
      parent.scrollTop = row.offsetTop + row.offsetHeight - visible
  }, [active, open])
  function pick(i: number) {
    const node = ref.current,
      tag = result?.matches[i]?.tag
    if (
      !token ||
      !node ||
      !tag ||
      value !== token.value ||
      node.selectionStart !== token.end ||
      node.selectionEnd !== token.end
    )
      return close()
    const next = replaceTag(value, token, tag)
    close()
    if (next.text.length > (props.maxLength ?? 10000)) return note('插入后超过输入长度限制')
    onChange(next.text)
    requestAnimationFrame(() => {
      if (ref.current === node && document.activeElement === node && node.value === next.text) {
        node.setSelectionRange(next.caret, next.caret)
      }
    })
  }
  return (
    <>
      <textarea
        {...props}
        ref={ref}
        value={value}
        aria-autocomplete="list"
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? id + '-' + active : undefined}
        onChange={(e) => {
          onChange(e.target.value)
          update(e.target)
        }}
        onCompositionStart={() => {
          composing.current = true
          close()
        }}
        onCompositionEnd={(e) => {
          composing.current = false
          update(e.currentTarget)
        }}
        onBlur={close}
        onSelect={(e) => {
          if (
            token &&
            (e.currentTarget.selectionStart !== token.end || e.currentTarget.selectionEnd !== token.end)
          )
            close()
        }}
        onKeyDown={(e) => {
          if (
            !open ||
            !result ||
            e.nativeEvent.isComposing ||
            composing.current ||
            e.ctrlKey ||
            e.metaKey ||
            e.altKey ||
            e.shiftKey
          )
            return
          if (!['ArrowDown', 'ArrowUp', 'Escape', 'Tab', 'Enter'].includes(e.key)) return
          e.preventDefault()
          e.stopPropagation()
          const n = result.matches.length
          if (e.key === 'Escape') close()
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
            select((i) => (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n)
          else pick(active)
        }}
      />
      {open && result && (
        <div id={id} ref={menu} popover="manual" className="ni-tag-pop" role="listbox" aria-label="标签候选">
          {result.matches.map((row, i) => (
            <button
              type="button"
              key={row.tag}
              id={id + '-' + i}
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              <span>{row.tag}</span>
              <small>
                {row.zh?.split(' ')[0] ?? (row.source !== 'local' ? 'NovelAI' : row.count?.toLocaleString())}
              </small>
            </button>
          ))}
          <small className="ni-tag-hint">
            {result.online === 'ok'
              ? '本地 + NovelAI'
              : result.online === 'unavailable'
                ? '联网失败 · 本地'
                : '本地'}{' '}
            · ↑↓ 选择 · Tab 插入
          </small>
        </div>
      )}
    </>
  )
}
