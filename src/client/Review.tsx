import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronLeft,
  GitCompare,
  MessageSquarePlus,
  RotateCcw,
  Sparkles,
  Trash2,
  WandSparkles
} from 'lucide-react'
import {
  diff,
  fieldNames,
  lockedKeys,
  medium,
  mediaIds,
  modelLabel,
  refTypes,
  samplers,
  type Candidate,
  type Field,
  type Recipe
} from '../core/recipe.js'
import { qualityNames, undesiredNames } from '../core/protocol.js'
import { ModalBox, PictureImg, Select, time, useDesk } from './ui.js'

function describe(d: Recipe, k: Field): React.ReactNode {
  const val = d[k]
  if (val === null) return k === 'seed' ? '随机' : k === 'extraNoiseSeed' ? '跟随主种子' : '未设置'
  if (typeof val === 'boolean') return val ? '开启' : '关闭'
  if (k === 'source' || k === 'mask')
    return <PictureImg thumb className="ni-square" id={String(val)} name={fieldNames[k]} />
  if (k === 'characters')
    return d.characters.length
      ? d.characters.map((c, i) => (
          <div key={i} className="ni-diff-person">
            <b>
              {c.name || '角色 ' + (i + 1)}
              {c.enabled ? '' : ' · 已暂停'} · {c.x}, {c.y}
            </b>{' '}
            {c.prompt} {c.negative && <small>排除 {c.negative}</small>}
          </div>
        ))
      : '无角色'
  if (k === 'references')
    return d.references.length
      ? d.references.map((r, i) => (
          <div key={i} className="ni-row ni-wrap">
            <PictureImg thumb className="ni-square" id={r.image} />
            {refTypes[r.type]} · {r.strength} {r.type.includes('character') && r.sameOutfit ? '保持服装' : ''}
          </div>
        ))
      : '未使用'
  if (k === 'sampler') return samplers[d.sampler]
  if (k === 'model') return modelLabel(d.model)
  if (k === 'quality') return qualityNames[d.quality]
  if (k === 'undesired') return undesiredNames[d.undesired]
  if (k === 'mode') return { anime: '动漫', furry: '兽人', background: '背景' }[d.mode]
  return String(val) || '空白'
}
export function Diff({
  before,
  after,
  keys,
  disabled = {},
  toggle,
  labels = ['当前', '修改后']
}: {
  before: Recipe
  after: Recipe
  keys?: Field[]
  disabled?: Partial<Record<Field, string>>
  toggle?: (k: Field) => void
  labels?: [string, string]
}) {
  const changes = diff(before, after)
  return (
    <div className="ni-diff">
      {!changes.length && <small>各项设置相同。</small>}
      {changes.map((k) => (
        <section key={k} data-off={!!disabled[k] || undefined}>
          <label className="ni-row ni-wrap">
            {toggle && (
              <input
                type="checkbox"
                checked={keys?.includes(k) ?? false}
                disabled={!!disabled[k]}
                onChange={() => toggle(k)}
              />
            )}
            <b>{fieldNames[k]}</b>
            {disabled[k] && <small className="ni-danger">{disabled[k]}</small>}
          </label>
          <div className="ni-diff-pair">
            <div>
              <small>{labels[0]}</small>
              <div>{describe(before, k)}</div>
            </div>
            <ArrowRight />
            <div>
              <small>{labels[1]}</small>
              <div>{describe(after, k)}</div>
            </div>
          </div>
        </section>
      ))}
    </div>
  )
}
function chooseKeys(list: Field[], key: Field) {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key]
}
function Idea({ idea }: { idea: Candidate }) {
  const { d, state, session, run, page, ask, note, busy } = useDesk()
  const locks = lockedKeys(state.locks)
  const edited = diff(idea.before, d)
  const changed = diff(idea.before, idea.after)
  const blocked: Partial<Record<Field, string>> = {}
  for (const key of changed) {
    if (locks.has(key)) blocked[key] = '已锁定'
    else if (edited.includes(key)) blocked[key] = '提案后有修改'
  }
  const [choices, set] = useState(changed)
  const keys = choices.filter((k) => !blocked[k])
  const direct =
    session.host.ask &&
    state.direct &&
    state.rev === idea.base &&
    !edited.length &&
    !mediaIds(idea.after).length &&
    !mediaIds(d).length &&
    idea.after.samples === 1 &&
    idea.after.width * idea.after.height <= 1024 * 1024 &&
    (medium(idea.after) || idea.after.steps <= 28)
  const displayed = { ...d }
  for (const k of changed) Object.assign(displayed, { [k]: idea.after[k] })
  const [remove, confirm] = useState(false)
  const alternatives = state.proposals.filter((v) => v.base === idea.base && v.id !== idea.id)
  const [target, compare] = useState('')
  const other = alternatives.find((v) => v.id === target)
  function review(keys: Field[] | null) {
    run(async () => {
      await session.mutate({ op: 'review', id: idea.id, keys })
      if (keys) {
        page('draw')
        note('已采纳 ' + keys.length + ' 项修改，尚未生成图片')
      } else note('方案已移除')
    })
  }
  return (
    <article className="ni-proposal">
      <div className="ni-stack">
        <div className="ni-between ni-wrap">
          <small className="ni-mono">
            基于 v{idea.base} · {time(idea.created)}
          </small>
          {alternatives.length > 0 && (
            <button className="ni-plain" onClick={() => compare(alternatives[0].id)}>
              <GitCompare />
              对比方案
            </button>
          )}
        </div>
        <h2>{idea.title}</h2>
        <p>{idea.reason}</p>
        {!!Object.keys(blocked).length && (
          <div className="ni-warning">
            部分字段已修改或锁定。可只采纳其他项。{session.host.ask && '点「继续改」可以请 AI 按新稿修订。'}
            {idea.base > 0 &&
              state.rev > idea.base &&
              state.rev - idea.base < 80 &&
              '要切换到同组另一方案，可先从画稿版本恢复 v' + idea.base + '。'}
          </div>
        )}
        <Diff
          before={d}
          after={displayed}
          keys={keys}
          disabled={blocked}
          toggle={(k) => set(chooseKeys(choices, k))}
        />
        <div className="ni-row ni-wrap">
          <button
            className={remove ? 'ni-danger' : ''}
            onClick={() => (remove ? review(null) : confirm(true))}
          >
            <Trash2 />
            {remove ? '确认移除' : '移除'}
          </button>
          {session.host.ask && (
            <button
              onClick={() =>
                ask({
                  label: '修订方案',
                  quoteOnly: true,
                  body: idea.title,
                  request: '请修订这份待选方案，保留已锁定或手动修改的内容。',
                  context: 'nai_read idea=' + idea.id
                })
              }
            >
              <MessageSquarePlus />
              继续改
            </button>
          )}
          <span className="ni-spacer" />
          {direct && (
            <button
              className="ni-soft"
              disabled={
                busy || keys.length !== changed.length || state.jobs.some((j) => j.status === 'running')
              }
              title="使用完整方案生成一张，不改动当前草稿"
              onClick={() =>
                ask({
                  label: '使用方案',
                  direct: true,
                  body: idea.title,
                  request: '使用这份完整方案直接画一张，不要另改参数。nai_generate idea=' + idea.id
                })
              }
            >
              <WandSparkles /> 用这份出图
            </button>
          )}
          <button className="ni-primary" disabled={!keys.length || busy} onClick={() => review(keys)}>
            <Check />
            采纳 {keys.length} 项
          </button>
        </div>
      </div>
      {other && (
        <ModalBox
          title="对比方案"
          wide
          close={() => compare('')}
          footer={<button onClick={() => compare('')}>返回审阅</button>}
        >
          <div className="ni-stack">
            <small>只比较基于 v{idea.base} 的两份原始方案，勾选项和当前稿保持不变。</small>
            <section className="ni-stack ni-tight">
              <b>A · {idea.title}</b>
              <p>{idea.reason}</p>
            </section>
            <section className="ni-stack ni-tight">
              <div className="ni-row">
                <b>B</b>
                <Select
                  label="选择对照方案"
                  options={Object.fromEntries(alternatives.map((v) => [v.id, v.title]))}
                  value={other.id}
                  onChange={compare}
                />
              </div>
              <p>{other.reason}</p>
            </section>
            <Diff before={idea.after} after={other.after} labels={['A', 'B']} />
          </div>
        </ModalBox>
      )}
    </article>
  )
}

export function Ideas({ focus }: { focus?: { id: string; n: number } }) {
  const { state, page, session, modal } = useDesk()
  const [id, select] = useState(focus?.id ?? '')
  useEffect(() => {
    if (focus) select(focus.id)
  }, [focus?.n])
  const ideas = state.proposals
  const active = id ? ideas.find((v) => v.id === id) : ideas[0]
  if (!active && id)
    return (
      <div className="ni-empty ni-stack">
        <GitCompare size={34} />
        <h2>这份方案已不在待选列表</h2>
        <p>方案可能已经采纳或移除。已采纳的修改可以在画稿版本中查看。</p>
        {!!ideas.length && (
          <button className="ni-soft" onClick={() => select('')}>
            查看其他待选方案
          </button>
        )}
        <button onClick={() => page('draw')}>回到画稿</button>
      </div>
    )
  if (!active)
    return (
      <div className="ni-empty ni-stack">
        <GitCompare size={34} />
        <h2>在这里比较 AI 的方案</h2>
        <p>告诉 AI 想保留什么、想改变什么。你可以逐项对比提示词、角色和参数，再选择要采纳的修改。</p>
        {session.host.demo && (
          <button className="ni-soft" onClick={() => modal('demo')}>
            <Sparkles />
            体验方案审阅
          </button>
        )}
        <button onClick={() => page('draw')}>回到画稿</button>
      </div>
    )
  return (
    <div className="ni-ideas">
      <aside className="ni-idea-list">
        {ideas.map((item, i) => (
          <button key={item.id} aria-pressed={active.id === item.id} onClick={() => select(item.id)}>
            <span className="ni-mono">{String(i + 1).padStart(2, '0')}</span>
            <span className="ni-ellipsis">{item.title}</span>
          </button>
        ))}
      </aside>
      <div className="ni-scroll" key={active.id}>
        <Idea idea={active} />
      </div>
    </div>
  )
}
type Version = { rev: number; title: string; created: number; label: string }
export function Versions({ close }: { close: () => void }) {
  const { state, d, api, run, note, change } = useDesk()
  const [versions, set] = useState<Version[]>([])
  const [version, view] = useState<{ item: Version; draft: Recipe }>()
  useEffect(() => {
    run(async () => set(await api<Version[]>({ op: 'versions' })))
  }, [])
  return (
    <ModalBox
      title={version ? '恢复画稿 · v' + version.item.rev : '画稿版本'}
      close={close}
      footer={
        version && (
          <>
            <button onClick={() => view(undefined)}>
              <ChevronLeft />
              返回
            </button>
            <button
              className="ni-primary"
              onClick={() => {
                change(version.draft, '恢复 v' + version.item.rev)
                close()
                note('已恢复为新版本')
              }}
            >
              <RotateCcw />
              恢复此版
            </button>
          </>
        )
      }
    >
      {version ? (
        <Diff before={d} after={version.draft} />
      ) : (
        <div className="ni-stack ni-tight">
          <small>自动保留最近 80 个画稿版本。恢复会新增一版，保留当前锁定设置。</small>
          {!versions.length && <p>开始编辑后，画稿会自动保存。</p>}
          {versions.map((v) => (
            <button
              className="ni-list-item ni-between"
              key={v.rev}
              disabled={v.rev === state.rev}
              onClick={() =>
                run(async () => view({ item: v, draft: await api<Recipe>({ op: 'version', rev: v.rev }) }))
              }
            >
              <b className="ni-mono">v{v.rev}</b>
              <span className="ni-ellipsis ni-grow">
                {v.label}
                {v.title ? ' · ' + v.title : ''}
              </span>
              <small>{v.rev === state.rev ? '当前' : time(v.created)}</small>
            </button>
          ))}
        </div>
      )}
    </ModalBox>
  )
}
export function ImportSettings({
  fields,
  notices,
  close,
  label = '导入图片参数'
}: {
  fields: Partial<Recipe>
  notices: string[]
  close: () => void
  label?: string
}) {
  const { d, change, note, page } = useDesk()
  const target = { ...d, ...fields }
  const [keys, set] = useState(diff(d, target))
  return (
    <ModalBox
      title={label}
      close={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button
            className="ni-primary"
            disabled={!keys.length}
            onClick={() => {
              change(Object.fromEntries(keys.map((k) => [k, target[k]])), label)
              close()
              page('draw')
              note('已应用 ' + keys.length + ' 项参数')
            }}
          >
            <Check />
            应用 {keys.length} 项
          </button>
        </>
      }
    >
      {notices.map((line) => (
        <p className="ni-muted" key={line}>
          {line}
        </p>
      ))}
      <Diff before={d} after={target} keys={keys} toggle={(k) => set(chooseKeys(keys, k))} />
    </ModalBox>
  )
}
