import React, { useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileInput,
  GitCompare,
  History,
  ImagePlus,
  Layers,
  MessageSquarePlus,
  Paperclip,
  Search,
  Sparkles,
  Star,
  Upload,
  X,
  ZoomIn
} from 'lucide-react'
import { actionLabel, canUpscale, modelLabel, type Job, type Picture, type Recipe } from '../core/recipe.js'
import { filePicker, upload } from './References.js'
import { Diff, ImportSettings } from './Review.js'
import { IconButton, ModalBox, PictureImg, download, loadImage, time, useDesk } from './ui.js'

export type Usage = 'source' | 'ref' | 'view' | 'metadata'
export function Gallery({ pick, close }: { pick?: Usage; close?: () => void }) {
  const { api, state, view, setSource, addRef, run, modal, note, ask, session } = useDesk()
  const [filter, filterBy] = useState('all')
  const [search, set] = useState('')
  const [offset, go] = useState(0)
  const [pictures, list] = useState<Picture[]>([])
  const [ready, loaded] = useState(false)
  const [a, pin] = useState<Picture>()
  const [b, compare] = useState<Picture>()
  const [split, move] = useState(50)
  const [comparison, setComparison] = useState<{ a?: Recipe; b?: Recipe }>()
  useEffect(() => {
    let active = true
    const timer = setTimeout(
      () =>
        run(async () => {
          const next = await api<Picture[]>({ op: 'gallery', filter, search, offset })
          if (active) {
            list(next)
            loaded(true)
          }
        }),
      search ? 180 : 0
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [state.stamp, filter, search, offset])
  function use(p: Picture) {
    if (!pick && a) {
      if (a.id === p.id) {
        pin(undefined)
        return
      }
      compare(p)
      return
    }
    if (pick === 'source') setSource(p)
    else if (pick === 'ref') addRef(p)
    else view(p)
    close?.()
  }
  function uploadFile() {
    run(async () => {
      const file = await filePicker()
      if (!file) return
      const p = await upload(api, file)
      use(p)
      if (!pick) note('已导入画库')
    })
  }
  if (a && b) {
    const parameters = async (p: Picture) => {
      if (!p.job || p.kind === 'upscale') return undefined
      const job = (await api<Job[]>({ op: 'history', id: p.job }))[0]
      return job && { ...job.recipe, seed: p.seed ?? job.recipe.seed }
    }
    return (
      <div className="ni-comparison">
        <div className="ni-row ni-wrap">
          <button
            onClick={() => {
              pin(undefined)
              compare(undefined)
            }}
          >
            <ChevronLeft />
            画库
          </button>
          <b>画面对比</b>
          <span className="ni-spacer" />
          <button
            onClick={() => {
              const first = a
              pin(b)
              compare(first)
            }}
          >
            <ArrowLeftRight />
            交换
          </button>
          <button
            onClick={() => run(async () => setComparison({ a: await parameters(a), b: await parameters(b) }))}
          >
            <GitCompare />
            对比参数
          </button>
        </div>
        <div className="ni-compare-stage">
          <PictureImg id={a.id} name={'A ' + a.name} />
          <div className="ni-split" style={{ clipPath: 'inset(0 0 0 ' + split + '%)' }}>
            <PictureImg id={b.id} name={'B ' + b.name} />
          </div>
          <i style={{ left: split + '%' }} />
          <input type="range" aria-label="对比位置" value={split} onChange={(e) => move(+e.target.value)} />
        </div>
        <div className="ni-between">
          {[a, b].map((p, i) => (
            <button key={p.id} className="ni-grow ni-ellipsis" onClick={() => view(p)}>
              {i ? 'B' : 'A'} · {p.name}
            </button>
          ))}
        </div>
        {comparison && (
          <ModalBox
            title="生成参数对比"
            wide
            close={() => setComparison(undefined)}
            footer={
              session.host.ask &&
              comparison.a &&
              comparison.b && (
                <button
                  onClick={() => {
                    setComparison(undefined)
                    ask({
                      label: '对比画面',
                      quoteOnly: true,
                      body: a.name + ' / ' + b.name,
                      request: '请比较两张图的生成参数，解释可能造成差异的因素。',
                      context: 'nai_read image=' + a.id + ' compare=' + b.id + '。仅引用参数，不提供像素。'
                    })
                  }}
                >
                  <MessageSquarePlus />
                  引用到对话
                </button>
              )
            }
          >
            <div className="ni-stack">
              {[a, b].map((p, i) => (
                <div className="ni-row" key={p.id}>
                  <PictureImg id={p.id} thumb className="ni-square" name={p.name} />
                  <div className="ni-stack ni-tight">
                    <b>
                      {i ? 'B' : 'A'} · {p.name}
                    </b>
                    <small>
                      {p.width} × {p.height} · {p.seed === null ? '无单图种子' : 'Seed ' + p.seed}
                    </small>
                  </div>
                </div>
              ))}
              {comparison.a && comparison.b ? (
                <Diff before={comparison.a} after={comparison.b} labels={['A', 'B']} />
              ) : (
                <p className="ni-muted">
                  导入图和超分图不含原画稿。选择两张在本画台生成的图片可查看逐项差异。
                </p>
              )}
            </div>
          </ModalBox>
        )}
      </div>
    )
  }
  return (
    <div className={'ni-gallery' + (pick ? ' ni-picker' : '')}>
      <div className="ni-row ni-wrap">
        <div className="ni-search ni-grow">
          <Search />
          <input
            value={search}
            placeholder="搜索画名或文件名"
            aria-label="搜索画库"
            onChange={(e) => {
              go(0)
              set(e.target.value)
            }}
          />
        </div>
        {!pick && (
          <button onClick={() => modal('history')}>
            <History />
            生成记录
          </button>
        )}
        <button onClick={uploadFile} className={pick ? 'ni-primary' : ''}>
          <Upload />
          从本机导入
        </button>
      </div>
      <div className="ni-between ni-wrap">
        <div className="ni-seg">
          {Object.entries({ all: '全部', result: '生成', upload: '导入', star: '收藏' }).map(([k, v]) => (
            <button
              key={k}
              aria-pressed={filter === k}
              onClick={() => {
                go(0)
                filterBy(k)
              }}
            >
              {v}
            </button>
          ))}
        </div>
        {a && (
          <button className="ni-soft" onClick={() => pin(undefined)}>
            再选一张对比
            <X />
          </button>
        )}
        {(offset > 0 || pictures.length === 48) && (
          <div className="ni-row ni-tight">
            <IconButton
              label="上一页"
              icon={ChevronLeft}
              disabled={!offset}
              onClick={() => go(offset - 48)}
            />
            <small>{offset / 48 + 1}</small>
            <IconButton
              label="下一页"
              icon={ChevronRight}
              disabled={pictures.length < 48}
              onClick={() => go(offset + 48)}
            />
          </div>
        )}
      </div>
      {ready && pictures.length === 0 ? (
        <div className="ni-empty ni-stack">
          <ImagePlus size={32} />
          <b>{search || filter !== 'all' || offset ? '这里还没有匹配的图片' : '画库还没有图片'}</b>
          <p>
            {pick ? '从本机选择一张图片，或在生成后从这里选用。' : '生成结果和导入的原图会按会话保存在本机。'}
          </p>
        </div>
      ) : (
        <div className="ni-grid">
          {pictures.map((p) => (
            <div className="ni-thumb" key={p.id} data-picked={p.id === a?.id || undefined}>
              <button className="ni-plain ni-block" onClick={() => use(p)}>
                <PictureImg id={p.id} name={p.name} thumb />
                <b className="ni-ellipsis">{p.name}</b>
                <small>
                  {p.width} × {p.height} ·{' '}
                  {p.kind === 'upload' ? '导入' : p.kind === 'upscale' ? '超分' : '生成'}
                </small>
              </button>
              {!pick && (
                <div className="ni-row ni-tight ni-float">
                  <IconButton
                    icon={Star}
                    label={p.star ? '取消收藏' : '收藏'}
                    aria-pressed={p.star}
                    onClick={() => run(() => session.mutate({ op: 'star', id: p.id, star: !p.star }))}
                  />
                  <IconButton
                    icon={GitCompare}
                    label="加入对比"
                    aria-pressed={a?.id === p.id}
                    onClick={() => (a ? use(p) : pin(p))}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
export function HistoryBox({ close }: { close: () => void }) {
  const { state, api, run, session, note, view } = useDesk()
  const [offset, go] = useState(0)
  const [older, set] = useState<Job[]>([])
  const [inspect, select] = useState<Job>()
  const jobs = offset ? older : state.jobs
  useEffect(() => {
    if (offset) run(async () => set(await api<Job[]>({ op: 'history', offset })))
  }, [offset, state.stamp])
  const status = {
    running: '生成中',
    success: '已完成',
    partial: '部分返回',
    unknown: '结果未知',
    failed: '未成功'
  }
  if (inspect)
    return (
      <ImportSettings
        fields={inspect.recipe}
        label="复用生成设置"
        notices={['将使用这次请求确认时的画稿。勾选需要恢复的项目。']}
        close={close}
      />
    )
  return (
    <ModalBox
      close={close}
      title="生成记录"
      footer={
        (offset > 0 || jobs.length === 16) && (
          <>
            <button onClick={() => go(offset - 16)} disabled={!offset}>
              上一页
            </button>
            <button onClick={() => go(offset + 16)} disabled={jobs.length < 16}>
              下一页
            </button>
          </>
        )
      }
    >
      <div className="ni-stack">
        {!jobs.length && <p>暂无生成记录。</p>}
        {jobs.map((j) => (
          <section className="ni-sheet ni-stack ni-tight" key={j.id}>
            <div className="ni-between ni-wrap">
              <b>
                {j.direct && 'AI 直出 · '}
                {actionLabel[j.action]} · {status[j.status]}
              </b>
              <small>{time(j.created)}</small>
            </div>
            <span>{j.recipe.title || j.recipe.prompt.slice(0, 100) || '新画稿'}</span>
            <small>
              {modelLabel(j.recipe.model)} · {j.recipe.width} × {j.recipe.height} · {j.images.length} /{' '}
              {j.recipe.samples} 张
            </small>
            {j.images.length > 0 && (
              <div className="ni-row ni-wrap">
                {j.images.map((p) => (
                  <button key={p.id} className="ni-image-btn" onClick={() => view(p)}>
                    <PictureImg thumb id={p.id} className="ni-square" name={p.name} />
                  </button>
                ))}
              </div>
            )}
            {j.message && <div className="ni-warning">{j.message}</div>}
            <div className="ni-row ni-wrap">
              {j.recoverable && (
                <button
                  onClick={() =>
                    run(async () => {
                      await session.mutate({ op: 'recover', id: j.id })
                      note('已从本地回执恢复')
                    })
                  }
                >
                  从本地恢复
                </button>
              )}
              {j.status === 'unknown' && !j.acknowledged && (
                <button onClick={() => run(() => session.mutate({ op: 'acknowledge', id: j.id }))}>
                  已核对账户，解除限制
                </button>
              )}
              {j.action !== 'upscale' && <button onClick={() => select(j)}>复用设置</button>}
            </div>
          </section>
        ))}
      </div>
    </ModalBox>
  )
}

export function ImageDetail({ p, close }: { p: Picture; close: () => void }) {
  const { api, d, run, setSource, addRef, ask, session, preview } = useDesk()
  const [job, set] = useState<Job>()
  const [importing, edit] = useState(false)
  const [sharing, share] = useState(false)
  const [question, write] = useState('指出构图和光线最值得改的一处，保留主体，给出修改方案。')
  const [pending, wait] = useState(false)
  const [star, favorite] = useState(p.star)
  useEffect(() => {
    if (p.job) run(async () => set((await api<Job[]>({ op: 'history', id: p.job }))[0]))
  }, [p.id])
  const original =
    job && job.action !== 'upscale'
      ? { ...job.recipe, seed: p.seed ?? job.recipe.seed, samples: 1 }
      : undefined
  if (sharing)
    return (
      <ModalBox
        title="让 AI 看图改稿"
        close={close}
        footer={
          <>
            <button onClick={() => share(false)}>返回</button>
            <button
              className="ni-primary"
              disabled={pending || !question.trim()}
              onClick={() =>
                run(async () => {
                  wait(true)
                  try {
                    const { grant } = await api<{ grant: string }>({ op: 'shareForVision', id: p.id })
                    ask({
                      label: 'AI 看图',
                      body: p.name,
                      request: question.trim(),
                      context:
                        '本轮分享图片，使用 nai_look grant=' +
                        grant +
                        ' 和 nai_read image=' +
                        p.id +
                        '。如果看图失败，请说明原因。'
                    })
                    close()
                  } finally {
                    wait(false)
                  }
                })
              }
            >
              <Sparkles />
              分享给当前模型
            </button>
          </>
        }
      >
        <div className="ni-stack">
          <div className="ni-row">
            <PictureImg thumb id={p.id} className="ni-square" name={p.name} />
            <b>{p.name}</b>
          </div>
          <label>
            希望 AI 关注什么
            <textarea
              aria-label="看图要求"
              rows={4}
              maxLength={1000}
              value={question}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <div className="ni-chips">
            {[
              '只调整光线，保留人物特征。',
              '提取画面中的构图与画风，整理为提示词。',
              '找出画面问题，做两个单变量对照方案。'
            ].map((q) => (
              <button key={q} onClick={() => write(q)}>
                {q}
              </button>
            ))}
          </div>
          <p className="ni-warning">
            确认后会请求当前 DSH 对话模型查看这张图。图片副本最长边 768
            像素，去掉元数据后存入对话附件，可随聊天记录保留和再次发送给模型。使用支持图片的模型可能产生费用。
          </p>
          <small>
            本次取图权限仅有效一次，10 分钟后失效。新分享会替换尚未使用的权限。不会调用 NovelAI 生成接口。
          </small>
        </div>
      </ModalBox>
    )
  if (original && importing)
    return (
      <ImportSettings
        fields={original}
        label="复用这张图的设置"
        notices={[
          '将张数设为 1。' +
            (p.seed !== null ? '已使用这张图的实际种子。' : '未收到单图种子，将沿用本次请求的起始种子。')
        ]}
        close={close}
      />
    )
  return (
    <ModalBox
      title={p.name}
      wide
      close={close}
      footer={
        <>
          <button onClick={() => run(async () => download(await loadImage(api, p.id), p.name + '.png'))}>
            <Download />
            下载 PNG
          </button>
          <button
            onClick={() => {
              close()
              setSource(p)
            }}
          >
            <ImagePlus />
            用作底图
          </button>
          {original && (
            <button className="ni-primary" onClick={() => edit(true)}>
              <FileInput />
              复用参数
            </button>
          )}
        </>
      }
    >
      <div className="ni-stack">
        <div className="ni-detail-img">
          <PictureImg id={p.id} name={p.name} />
        </div>
        <div className="ni-between ni-wrap">
          <small>
            {p.width} × {p.height} · {time(p.created)}
            {p.seed !== null ? ' · Seed ' + p.seed : ''}
          </small>
          <IconButton
            icon={Star}
            label={star ? '取消收藏' : '收藏'}
            aria-pressed={star}
            onClick={() =>
              run(async () => {
                await session.mutate({ op: 'star', id: p.id, star: !star })
                favorite(!star)
              })
            }
          />
        </div>
        <div className="ni-row ni-wrap">
          {session.host.ask && (
            <button className="ni-soft" onClick={() => share(true)}>
              <Sparkles />
              AI 看图
            </button>
          )}
          {session.host.attach && (
            <button
              disabled={pending}
              title="将去除元数据的图片放入输入框，发送后模型可见"
              onClick={() =>
                run(async () => {
                  wait(true)
                  try {
                    await session.host.attach!(p)
                    close()
                  } finally {
                    wait(false)
                  }
                })
              }
            >
              <Paperclip /> 加为附件
            </button>
          )}
          <button
            onClick={() => {
              close()
              addRef(p)
            }}
          >
            <Layers />
            精确参考
          </button>
          <button
            disabled={!canUpscale(p)}
            title={canUpscale(p) ? undefined : '超分原图每边至少 32 像素，最多 3,145,728 像素'}
            onClick={() => {
              close()
              preview(p.id)
            }}
          >
            <ZoomIn />
            超分 2×
          </button>
          {session.host.ask && (
            <button
              onClick={() => {
                close()
                ask({
                  label: '沿用这张图',
                  quoteOnly: true,
                  body: p.name,
                  request: original
                    ? '沿用这张图的实际种子和生成参数，按我的要求做一个变体方案。'
                    : '按我的要求使用这张图，可将它作为底图。',
                  context: 'nai_read image=' + p.id + '，不包含像素。'
                })
              }}
            >
              <MessageSquarePlus />
              引用到对话
            </button>
          )}
        </div>
        {original && (
          <details>
            <summary>生成条件与当前画稿的差异</summary>
            <Diff before={d} after={original} />
          </details>
        )}
      </div>
    </ModalBox>
  )
}
