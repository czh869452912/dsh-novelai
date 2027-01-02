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
  Eye,
  Star,
  Upload,
  X,
  ZoomIn
} from 'lucide-react'
import { actionLabel, canUpscale, modelLabel, type Job, type Picture, type Recipe } from '../core/recipe.js'
import { filePicker, upload } from './References.js'
import { Viewer } from './Viewer.js'
import { Diff, ImportSettings } from './Review.js'
import { GenerationSpecs, PromptSummary } from './Dialogs.js'
import { IconButton, ModalBox, PictureImg, download, loadImage, time, useDesk } from './ui.js'

export type Usage = 'source' | 'ref' | 'view' | 'metadata'
export function Gallery({
  pick,
  close,
  onPick
}: {
  pick?: Usage
  close?: () => void
  onPick?: (p: Picture) => void
}) {
  const { api, state, view, setSource, addRef, run, modal, note, session } = useDesk()
  const [filter, filterBy] = useState('all')
  const [search, set] = useState('')
  const [offset, go] = useState(0)
  const [pictures, list] = useState<Picture[]>([])
  const [ready, loaded] = useState(false)
  const [comic, comicOnly] = useState(!!onPick)
  const [a, pin] = useState<Picture>()
  const [b, compare] = useState<Picture>()
  const [split, move] = useState(50)
  const [comparison, setComparison] = useState<{ a?: Recipe; b?: Recipe }>()
  useEffect(() => {
    let active = true
    const timer = setTimeout(
      () =>
        run(async () => {
          const next = await api<Picture[]>({ op: 'gallery', filter, search, offset, comic })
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
  }, [state.stamp, filter, search, offset, comic])
  function use(p: Picture) {
    if (!pick && a) {
      if (a.id === p.id) {
        pin(undefined)
        return
      }
      compare(p)
      return
    }
    if (onPick) onPick(p)
    else if (pick === 'source') setSource(p)
    else if (pick === 'ref') addRef(p)
    else view(p)
    close?.()
  }
  function uploadFile() {
    run(async () => {
      const file = await filePicker()
      if (!file) return
      const p = await upload(api, file, false, !!onPick)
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
              session.host.quote &&
              comparison.a &&
              comparison.b && (
                <button
                  onClick={() => {
                    setComparison(undefined)
                    run(() =>
                      session.host.quote!({
                        label: '对比参数',
                        body: a.name + ' / ' + b.name,
                        context: 'NovelAI 参数 · nai_read image=' + a.id + ' compare=' + b.id + '，不含图片。'
                      })
                    )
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
      {onPick && (
        <div className="ni-seg">
          {[true, false].map((v) => (
            <button
              key={String(v)}
              aria-pressed={comic === v}
              onClick={() => {
                if (comic !== v) {
                  list([])
                  loaded(false)
                  go(0)
                  comicOnly(v)
                }
              }}
            >
              {v ? '漫画画库' : '通用画库'}
            </button>
          ))}
        </div>
      )}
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
          {onPick ? '导入漫画画库' : '从本机导入'}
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
  const [large, show] = useState<Picture>()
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
  if (inspect && state.comic)
    return (
      <ModalBox title="漫画生成参数" close={() => select(undefined)}>
        <GenerationSpecs d={inspect.recipe} />
        <PromptSummary d={inspect.recipe} />
      </ModalBox>
    )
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
        {large && <Viewer picture={large} api={api} close={() => show(undefined)} />}
        {!jobs.length && <p>暂无生成记录。</p>}
        {jobs.map((j) => (
          <section className="ni-sheet ni-stack ni-tight" key={j.id}>
            <div className="ni-between ni-wrap">
              <b>
                {j.direct && '对话成图 · '}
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
                  <button
                    key={p.id}
                    className="ni-image-btn"
                    onClick={() => (state.comic ? show(p) : view(p))}
                  >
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
              {j.action !== 'upscale' && (
                <button onClick={() => select(j)}>{state.comic ? '查看参数' : '复用设置'}</button>
              )}
            </div>
          </section>
        ))}
      </div>
    </ModalBox>
  )
}

export function ImageDetail({ p, close }: { p: Picture; close: () => void }) {
  const { api, d, run, setSource, addRef, session, preview, reuse } = useDesk()
  const [job, set] = useState<Job>()
  const [large, openLarge] = useState(false)
  const [sharing, share] = useState(false)
  const [pending, wait] = useState(false)
  const [star, favorite] = useState(p.star)
  useEffect(() => {
    if (p.job) run(async () => set((await api<Job[]>({ op: 'history', id: p.job }))[0]))
  }, [p.id])
  const original =
    job && job.action !== 'upscale' ? { ...job.recipe, seed: p.seed ?? job.recipe.seed } : undefined
  if (sharing)
    return (
      <ModalBox
        title="分享预览到主对话"
        close={close}
        footer={
          <>
            <button onClick={() => share(false)}>返回</button>
            <button
              className="ni-primary"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  wait(true)
                  try {
                    const { grant } = await api<{ grant: string }>({ op: 'shareForVision', id: p.id })
                    session.host.quote!({
                      label: '图片预览',
                      body: p.name,
                      context:
                        '本轮分享 NovelAI 预览 · nai_look grant=' + grant + '，参数见 nai_read image=' + p.id
                    })
                    close()
                  } finally {
                    wait(false)
                  }
                })
              }
            >
              <Eye />
              插入对话
            </button>
          </>
        }
      >
        <div className="ni-stack">
          <div className="ni-row">
            <PictureImg thumb id={p.id} className="ni-square" name={p.name} />
            <b>{p.name}</b>
          </div>
          <p>
            把预览引用放入主对话，补充想问的内容再发送。支持视觉的模型可读取一次最长边 768
            像素的副本。已去除原图元数据，图片可能随聊天记录保存。
          </p>
          <small>引用在 10 分钟内有效。新的分享会替换上次未使用的授权。</small>
        </div>
      </ModalBox>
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
            <button className="ni-primary" onClick={() => reuse(p, original)}>
              <FileInput />
              复用参数
            </button>
          )}
        </>
      }
    >
      <div className="ni-stack">
        <div className={original ? 'ni-result-overview' : 'ni-stack'}>
          <button
            className="ni-detail-img ni-image-btn"
            aria-label="放大查看原图"
            onClick={() => openLarge(true)}
          >
            <PictureImg id={p.id} name={p.name} />
            <span>
              <ZoomIn />
              查看大图
            </span>
          </button>
          {large && <Viewer picture={p} api={api} close={() => openLarge(false)} />}
          <div className="ni-stack">
            <div className="ni-between ni-wrap">
              <small>
                {time(p.created)}
                {!original && ' · ' + p.width + ' × ' + p.height}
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

            {original && <GenerationSpecs d={original} />}
            <div className="ni-row ni-wrap">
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
            </div>
          </div>
        </div>
        {original && (
          <>
            <PromptSummary d={original} />
            <details>
              <summary>与当前画稿的差异</summary>
              <Diff before={d} after={original} />
            </details>
          </>
        )}
        {(session.host.quote || session.host.attach) && (
          <details className="ni-share">
            <summary>在主对话中引用</summary>
            <div className="ni-row ni-wrap">
              {session.host.quote && (
                <button
                  onClick={() => {
                    close()
                    run(() =>
                      session.host.quote!({
                        label: original ? '沿用这张图' : '图片记录',
                        body: p.name,
                        context: 'NovelAI 图片记录 · nai_read image=' + p.id + '，不含图片。'
                      })
                    )
                  }}
                >
                  <MessageSquarePlus />
                  {original ? '引用参数' : '引用记录'}
                </button>
              )}

              {session.host.quote && (
                <button onClick={() => share(true)}>
                  <Eye />
                  分享预览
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
            </div>
            <small>只放入对话草稿，发送时再交给模型。引用记录和参数不含图片。</small>
          </details>
        )}
      </div>
    </ModalBox>
  )
}
