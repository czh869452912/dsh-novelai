import React, { useRef, useState } from 'react'
import { Check, Copy, Eye, Library, LoaderCircle, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { isV5, medium, type Fragment, type Group } from '../core/recipe.js'
import { qualityNames, undesiredNames } from '../core/protocol.js'
import { TagArea, CompletionMode } from './TagArea.js'
import { GroupTitle, IconButton, ModalBox, Select, useDesk } from './ui.js'

const starter = [
  'cinematic lighting',
  'soft shadows',
  'wide shot',
  'backlighting',
  'from below',
  'depth of field',
  'watercolor',
  'film grain'
]
function Fragments({
  insert,
  close,
  selected
}: {
  insert: (s: string) => void
  close: () => void
  selected: string
}) {
  const { state, session, run, note } = useDesk()
  const [edit, setEdit] = useState<Fragment | null>(null)
  const [q, setQ] = useState('')
  const [deleting, confirm] = useState('')
  const list = state.snippets.filter((s) => (s.name + ' ' + s.text).toLowerCase().includes(q.toLowerCase()))
  const use = (text: string) => {
    close()
    insert(text)
  }
  if (edit)
    return (
      <ModalBox
        title={edit.id ? '修改片段' : '保存为片段'}
        close={() => setEdit(null)}
        footer={
          <>
            <button onClick={() => setEdit(null)}>返回</button>
            <button
              className="ni-primary"
              disabled={!edit.name.trim() || !edit.text.trim()}
              onClick={() =>
                run(async () => {
                  await session.mutate({
                    op: 'snippet',
                    id: edit.id || undefined,
                    name: edit.name,
                    text: edit.text
                  })
                  setEdit(null)
                  setQ('')
                  note('片段已保存')
                })
              }
            >
              <Check />
              保存片段
            </button>
          </>
        }
      >
        <div className="ni-stack">
          <label>
            片段名称
            <input
              value={edit.name}
              maxLength={50}
              placeholder="例如，柔和逆光"
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
          </label>
          <label>
            提示词
            <TagArea
              aria-label="片段提示词"
              rows={6}
              maxLength={3000}
              value={edit.text}
              onChange={(text) => setEdit({ ...edit, text })}
            />
          </label>
        </div>
      </ModalBox>
    )
  return (
    <ModalBox
      title="提示词片段"
      close={close}
      footer={
        <button
          className="ni-primary"
          onClick={() => setEdit({ id: '', name: '', text: selected.slice(0, 3000) })}
        >
          <Plus />
          新建片段
        </button>
      }
    >
      <div className="ni-stack">
        <div className="ni-search">
          <Search />
          <input
            value={q}
            placeholder="搜索当前会话的片段"
            aria-label="搜索片段"
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="ni-stack ni-tight">
          {list.map((v) => (
            <div className="ni-between ni-sheet" key={v.id}>
              <button className="ni-block ni-plain" onClick={() => use(v.text)}>
                <b>{v.name}</b>
                <small>{v.text}</small>
              </button>
              <IconButton icon={Pencil} label={'编辑 ' + v.name} onClick={() => setEdit(v)} />
              {deleting === v.id ? (
                <button
                  className="ni-danger"
                  onClick={() => run(() => session.mutate({ op: 'removeSnippet', id: v.id }))}
                >
                  确认删除
                </button>
              ) : (
                <IconButton icon={Trash2} label={'删除 ' + v.name} onClick={() => confirm(v.id)} />
              )}
            </div>
          ))}
          {!list.length && (
            <p className="ni-muted">
              {q ? '没有匹配的片段' : '选中提示词后打开这里，可以保存常用的画风、镜头或角色设定。'}
            </p>
          )}
        </div>
        <GroupTitle>常用标签</GroupTitle>
        <div className="ni-chips">
          {starter.map((v) => (
            <button key={v} onClick={() => use(v)}>
              {v}
            </button>
          ))}
        </div>
      </div>
    </ModalBox>
  )
}

export function PromptBox({
  label,
  value,
  placeholder,
  onChange,
  group,
  negative = false,
  small = false,
  disabled = false,
  extra
}: {
  label: string
  value: string
  placeholder: string
  onChange: (s: string) => void
  group?: Group
  negative?: boolean
  small?: boolean
  disabled?: boolean
  extra?: React.ReactNode
}) {
  const { api, d, run, note } = useDesk()
  const ref = useRef<HTMLTextAreaElement>(null)
  const [library, setLibrary] = useState(false)
  const [tagging, setTagging] = useState(false)
  const [q, setQ] = useState('')
  const [results, setResults] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)
  const selection = useRef([0, 0])
  function capture(suggest = false) {
    const node = ref.current
    if (!node) return
    let a = node.selectionStart,
      b = node.selectionEnd
    if (suggest && a === b) {
      const head = value.slice(0, a)
      a = Math.max(head.lastIndexOf(','), head.lastIndexOf('，'), head.lastIndexOf('\n')) + 1
      while (a < b && /\s/.test(value[a])) a++
      if (a === b && b === 0) a = b = value.length
    }
    selection.current = [a, b]
    if (suggest) setQ(value.slice(a, b).trim().slice(0, 100))
  }
  function insert(text: string) {
    const [a, b] = selection.current
    const head = value.slice(0, a),
      tail = value.slice(b)
    const start = head + (head && !/[,，\s]$/.test(head) ? ', ' : '') + text
    const next = start + (tail && !/^[,，\s]/.test(tail) ? ', ' : '') + tail
    if (next.length > 10000) return note('插入后超过 10,000 字符')
    onChange(next)
    setTagging(false)
    requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.setSelectionRange(start.length, start.length)
    })
  }
  function query() {
    run(async () => {
      setLoading(true)
      try {
        setResults(await api<string[]>({ op: 'suggest', model: d.model, prompt: q }))
        setSearched(true)
      } finally {
        setLoading(false)
      }
    })
  }
  return (
    <div className={'ni-field' + (disabled ? ' ni-disabled' : '')}>
      <GroupTitle group={group} aside={<span className="ni-spacer" />}>
        {label}
      </GroupTitle>
      <div className="ni-textwrap">
        <TagArea
          editor={ref}
          value={value}
          rows={small ? 2 : negative ? 3 : 5}
          disabled={disabled}
          maxLength={10000}
          spellCheck={false}
          aria-label={label}
          placeholder={placeholder}
          onChange={onChange}
        />
        <div className="ni-tools ni-row">
          <button
            className="ni-plain"
            disabled={disabled}
            onClick={() => {
              capture()
              setLibrary(true)
            }}
          >
            <Library />
            片段
          </button>
          <button
            className="ni-plain"
            disabled={disabled}
            aria-expanded={tagging}
            onClick={() => {
              capture(true)
              setResults([])
              setSearched(false)
              setTagging(!tagging)
            }}
          >
            <Search />
            查标签
          </button>
          <CompletionMode />
          <span className="ni-spacer" />
          <small>{value.length}</small>
          {value && (
            <IconButton
              icon={Copy}
              label={'复制' + label}
              onClick={() =>
                run(async () => {
                  await navigator.clipboard.writeText(value)
                  note('已复制')
                })
              }
            />
          )}
        </div>
      </div>
      {extra}
      {tagging && (
        <div className="ni-inline ni-stack ni-tight">
          <div className="ni-row">
            <input
              autoFocus
              aria-label="查询标签"
              maxLength={100}
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setSearched(false)
                setResults([])
              }}
              placeholder="输入英文标签，如 sunset"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && q.trim() && !loading) {
                  e.preventDefault()
                  query()
                }
              }}
            />
            <button disabled={!q.trim() || loading} onClick={query}>
              {loading ? <LoaderCircle className="ni-spin" /> : '查询'}
            </button>
            <IconButton icon={X} label="收起标签" onClick={() => setTagging(false)} />
          </div>
          {results.length > 0 ? (
            <div className="ni-chips">
              {results.map((v, i) => (
                <button key={i} onClick={() => insert(v)}>
                  {v}
                </button>
              ))}
            </div>
          ) : (
            <small>{searched ? '没有匹配的标签' : '查询时仅将上方片段和模型名发给 NovelAI。'}</small>
          )}
        </div>
      )}
      {library && (
        <Fragments
          insert={insert}
          close={() => setLibrary(false)}
          selected={value.slice(...(selection.current as [number, number])) || value}
        />
      )}
    </div>
  )
}

export function PromptPanel() {
  const { d, change, modal } = useDesk()
  return (
    <div className="ni-stack">
      <PromptBox
        label="画面描述"
        group="prompt"
        value={d.prompt}
        placeholder="用英文标签或自然语言描述主体、环境和光线…"
        onChange={(prompt) => change({ prompt })}
        extra={
          <div className="ni-between ni-after">
            <span>质量标签</span>
            <Select
              label="质量标签"
              options={qualityNames}
              value={d.quality}
              onChange={(quality) => change({ quality })}
            />
          </div>
        }
      />
      <PromptBox
        label="排除内容"
        group="negative"
        negative
        value={d.negative}
        disabled={medium(d)}
        placeholder={
          medium(d)
            ? 'Medium 使用重度预设，保留自定义内容但本次不发送'
            : '不想出现的元素，如 watermark, blurry'
        }
        onChange={(negative) => change({ negative })}
        extra={
          <div className="ni-between ni-after">
            <span>排除预设</span>
            <Select
              label="排除预设"
              options={undesiredNames}
              value={medium(d) ? 'heavy' : d.undesired}
              disabled={medium(d)}
              onChange={(undesired) => change({ undesired })}
            />
          </div>
        }
      />
      {isV5(d) &&
        (medium(d) || d.undesired === 'heavy' || d.undesired === 'humanFocus') &&
        /multiple[ _]views|(?:reference|character) sheet|turnaround|三视图|多视角/iu.test(d.prompt) && (
          <small className="ni-warning">
            当前排除预设包含 multiple views。绘制多视图时，建议用 High 和轻度排除预设。
          </small>
        )}
      <div className="ni-row ni-wrap">
        <button onClick={() => modal('prompt')}>
          <Eye />
          查看实际提示词
        </button>
      </div>
      {d.brief && (
        <details>
          <summary>旧版画稿的构想</summary>
          <div className="ni-pre">{d.brief}</div>
        </details>
      )}
    </div>
  )
}
