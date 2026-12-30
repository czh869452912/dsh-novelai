import React, { useRef, useState } from 'react'
import {
  ArrowUpRight,
  BookMarked,
  Check,
  ChevronRight,
  Copy,
  Eye,
  Library,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  WandSparkles,
  X
} from 'lucide-react'
import { medium, type Fragment, type Group } from '../core/recipe.js'
import { qualityNames, undesiredNames } from '../core/protocol.js'
import { DirectSwitch, GroupTitle, IconButton, ModalBox, Select, useDesk } from './ui.js'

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
            <textarea
              rows={6}
              maxLength={3000}
              value={edit.text}
              onChange={(e) => setEdit({ ...edit, text: e.target.value })}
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
        <textarea
          ref={ref}
          value={value}
          rows={small ? 2 : negative ? 3 : 5}
          disabled={disabled}
          maxLength={10000}
          spellCheck={false}
          aria-label={label}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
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

export const directions = { compose: '自由构图', excerpt: '选段配图', compare: '单项对照' }
export type Direction = keyof typeof directions
export function PromptPanel({
  direction,
  setDirection,
  count,
  setCount
}: {
  direction: Direction
  setDirection: (v: Direction) => void
  count: number
  setCount: (v: number) => void
}) {
  const { d, change, ask, modal, session, state, run, busy, note } = useDesk()
  const [open, setOpen] = useState(true)
  const compare = direction === 'compare'
  const effectiveCount = compare ? Math.max(2, count) : count
  const help = {
    compose: '用中文描述想画的瞬间，或说说这次想改哪里…',
    excerpt: '粘贴一段小说或对话，也可以把选中的文字拖到画布上…',
    compare: '只改一项，例如同一场景分别尝试清晨和黄昏光线…'
  }
  const missing = !d.brief.trim() && (direction === 'excerpt' || (!d.prompt.trim() && !d.characters.length))
  const media = !!(d.source || d.mask || d.references.length)
  const request = (direct = false) => {
    const brief = d.brief.trim(),
      number = ['', '一', '两', '三'][effectiveCount]
    let request = brief ? '构想为「' + brief + '」。' : '请根据已有画面优化灯光、构图和动作。'
    if (direction === 'excerpt')
      request =
        '请为以下选段配图，抓住最有表现力的一个瞬间。分清场景和角色，保留原文的衣着、动作、位置和光线。不要把旁白或对白直接写进画面。\n【选段开始】\n' +
        brief +
        '\n【选段结束】\n'
    if (compare) {
      request =
        '请基于当前画稿做' +
        number +
        '份单变量对照方案。只改变一项视觉条件，其他场景、角色和采样条件保持一致。' +
        (brief ? '本次要求是「' + brief + '」。' : '对比不同光线方向。')
      if (d.seed === null)
        request += state.locks.includes('seed')
          ? '保留随机种子，注明画面可能还会有随机差异。'
          : '为每份方案建议同一个固定种子 ' + crypto.getRandomValues(new Uint32Array(1))[0] + '。'
    } else if (direct) {
      request += '请保留锁定条件，完成构图后直接生成一张文生图。'
    } else
      request +=
        '请基于当前画稿提交' + number + '份' + (effectiveCount > 1 ? '视角或光线不同的' : '') + '构图方案。'
    ask({
      label: directions[direction],
      body: brief.slice(0, 120) || d.title || d.prompt.slice(0, 120) || '当前画稿',
      direct,
      request: direct ? request : request + '保留锁定条件。'
    })
  }
  return (
    <div className="ni-stack">
      <section className="ni-brief">
        <div className="ni-between">
          <button className="ni-plain ni-b" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Sparkles />
            AI 构图
            <ChevronRight className={open ? 'ni-rotate' : ''} />
          </button>
          {open && (
            <div className="ni-row ni-tight">
              <small>方案数</small>
              <div className="ni-seg">
                {[1, 2, 3].map((n) => (
                  <button
                    disabled={compare && n === 1}
                    aria-label={n + ' 个方案'}
                    onClick={() => setCount(n)}
                    key={n}
                    aria-pressed={n === effectiveCount}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {open && (
          <>
            <textarea
              aria-label="创作构想"
              value={d.brief}
              maxLength={4000}
              onChange={(e) => change({ brief: e.target.value })}
              placeholder={help[direction]}
              rows={3}
            />
            <div className="ni-between ni-wrap">
              <Select label="构图方式" options={directions} value={direction} onChange={setDirection} />
              <button className="ni-soft" disabled={missing} onClick={() => request()}>
                {session.host.ask ? '让 AI 构图' : '复制构图请求'}
                <ArrowUpRight />
              </button>
            </div>
            {session.host.ask && !compare && (
              <div className="ni-direct-panel">
                <div className="ni-between ni-wrap">
                  <DirectSwitch
                    enabled={state.direct}
                    disabled={busy}
                    onClick={() => {
                      if (!state.configured) return modal('connection')
                      run(async () => {
                        await session.mutate({ op: 'direct', enabled: !state.direct })
                        note(state.direct ? '已关闭对话直出' : '直出已开启，可说“画一张雨夜灯塔”')
                      })
                    }}
                  />
                  {state.direct ? (
                    <button
                      className="ni-primary"
                      disabled={missing || busy || media || state.jobs.some((j) => j.status === 'running')}
                      onClick={() => request(true)}
                    >
                      <WandSparkles /> 直接画 1 张
                    </button>
                  ) : (
                    <small>对话出图</small>
                  )}
                </div>
                {state.direct && (
                  <small>
                    {media
                      ? '带图的画稿请用下方「预览并生成」'
                      : '本会话 · 文生图 ≤ 28 步 · 结算以 NovelAI 为准'}
                  </small>
                )}
              </div>
            )}
          </>
        )}
      </section>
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
      <div className="ni-row ni-wrap">
        <button onClick={() => modal('prompt')}>
          <Eye />
          查看实际提示词
        </button>
        <button
          disabled={!d.prompt.trim()}
          onClick={() =>
            ask({
              label: '优化提示词',
              body: d.title || d.prompt.slice(0, 80),
              request: '精简当前画稿的冲突和重复标签，保留主体与风格，只对提示词和排除词提出修改。'
            })
          }
        >
          <WandSparkles />
          AI 润色
        </button>
        {session.host.demo && (
          <button className="ni-plain" onClick={() => modal('demo')}>
            <BookMarked />
            体验方案审阅
          </button>
        )}
      </div>
    </div>
  )
}
