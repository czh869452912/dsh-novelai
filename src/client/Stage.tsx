import React, { useEffect, useState } from 'react'
import {
  Download,
  SlidersHorizontal,
  FileInput,
  ImagePlus,
  Maximize,
  Minimize,
  Star,
  Upload,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { modelLabel, type Picture } from '../core/recipe.js'
import { download, IconButton, loadImage, PictureImg, useDesk } from './ui.js'
import { Viewer } from './Viewer.js'
import { examples } from './samples.js'
import { upload } from './References.js'

export function Stage({
  picture,
  select,
  sample,
  pickSample,
  loadSample,
  expand,
  expanded
}: {
  picture?: Picture
  select: (v?: Picture) => void
  sample: number
  pickSample: (v: number) => void
  loadSample: () => void
  expand: () => void
  expanded: boolean
}) {
  const { d, api, state, session, run, choose, view, reuse, setSource, note } = useDesk()
  const [inspecting, inspect] = useState<Picture>()
  const [zoom, setZoom] = useState(1)
  const [over, hover] = useState('')
  const v = examples[sample]
  const images = state.jobs.flatMap((j) => j.images).slice(0, 10)
  const job = state.jobs.find((job) => job.id === picture?.job)
  useEffect(() => setZoom(1), [picture?.id, sample])
  const [star, favorite] = useState(false)
  const savedStar = [...images, ...state.uploads].find((v) => v.id === picture?.id)?.star ?? picture?.star
  useEffect(() => favorite(savedStar ?? false), [picture?.id, savedStar])
  const usingSample = !picture
  return (
    <section className={'ni-stage' + (expanded ? ' ni-expanded' : '')} aria-label="画面预览">
      {inspecting && (
        <Viewer
          picture={inspecting}
          api={api}
          close={() => inspect(undefined)}
          details={() => view(inspecting)}
        />
      )}
      <div className="ni-stage-bar ni-between">
        <div className="ni-row ni-tight">
          <b>
            {usingSample
              ? '示例预览'
              : picture.kind === 'upload'
                ? '导入原图'
                : job?.direct
                  ? '对话成图'
                  : '生成结果'}
          </b>
          <small className="ni-mono">
            {picture?.width ?? 832} × {picture?.height ?? 1216}
          </small>
        </div>
        <div className="ni-row ni-tight">
          {picture && (
            <IconButton
              icon={Download}
              label="下载原图"
              onClick={() =>
                run(async () => download(await loadImage(api, picture.id), picture.name + '.png'))
              }
            />
          )}
          <IconButton icon={Upload} label="从本机导入图片" onClick={() => choose('view')} />
          <span className="ni-div" />
          <IconButton icon={ZoomOut} label="缩小" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)} />
          <button className="ni-plain ni-mono ni-zoom" onClick={() => setZoom(1)} title="恢复适应大小">
            {zoom === 1 ? '适应' : zoom * 100 + '%'}
          </button>
          <IconButton icon={ZoomIn} label="放大" onClick={() => setZoom(zoom + 0.5)} disabled={zoom >= 4} />
          <IconButton
            icon={expanded ? Minimize : Maximize}
            label={expanded ? '收起画布' : picture ? '全窗口查看' : '展开画布'}
            onClick={() => (picture && !expanded ? inspect(picture) : expand())}
          />
        </div>
      </div>
      <div
        className={'ni-viewport' + (over ? ' ni-over' : '')}
        aria-label="拖入图片"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          hover('松开以导入图片')
        }}
        onDragLeave={() => hover('')}
        onDrop={(e) => {
          e.preventDefault()
          hover('')
          const file = e.dataTransfer.files[0]
          if (file)
            run(async () => {
              const pic = await upload(api, file)
              select(pic)
              note('已导入画库，可选作底图或参考图')
            })
        }}
      >
        <div className="ni-stage-inner" style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
          <div
            className="ni-mat"
            style={{ '--ni-ar': (picture?.width ?? 832) / (picture?.height ?? 1216) } as React.CSSProperties}
          >
            <button
              className="ni-image-btn"
              aria-label={usingSample ? '展开示例图' : '放大查看成图'}
              onClick={() => (picture ? inspect(picture) : expand())}
            >
              {picture ? (
                <PictureImg id={picture.id} name={picture.name} />
              ) : (
                <img alt={'NovelAI 样图 · ' + v.name} src={v.image} />
              )}
            </button>
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
        {over && <div className="ni-drop">{over}</div>}
      </div>
      <div className="ni-stage-info ni-between">
        <div className="ni-stack ni-tight ni-grow">
          <b className="ni-ellipsis">{picture?.name ?? v.name}</b>
          <small className="ni-mono ni-picture-meta">
            {picture ? (
              <>
                <span>{(job && modelLabel(job.recipe.model)) || 'PNG'}</span>
                {picture.seed !== null && (
                  <button
                    type="button"
                    className="ni-plain ni-mono ni-seed"
                    title="复制种子"
                    onClick={() =>
                      run(async () => {
                        await navigator.clipboard.writeText(String(picture.seed))
                        note('种子已复制')
                      })
                    }
                  >
                    Seed {picture.seed}
                  </button>
                )}
                {picture.id === d.source && <span>当前底图</span>}
              </>
            ) : (
              modelLabel(v.model) + (v.fast ? ' · Medium' : '')
            )}
          </small>
        </div>
        {picture ? (
          <>
            <IconButton
              icon={Star}
              aria-pressed={star}
              label={star ? '取消收藏' : '收藏'}
              onClick={() =>
                run(async () => {
                  await session.mutate({ op: 'star', id: picture.id, star: !star })
                  favorite(!star)
                })
              }
            />
            {job?.direct && job.draftRev !== state.rev ? (
              <button className="ni-soft" onClick={() => reuse(picture, job.recipe)}>
                <FileInput /> 复用参数
              </button>
            ) : (
              <button onClick={() => setSource(picture)}>
                <ImagePlus /> 用作底图
              </button>
            )}
            <IconButton icon={SlidersHorizontal} label="查看详情" onClick={() => view(picture)} />
          </>
        ) : (
          <button className="ni-sample-action" onClick={loadSample}>
            <FileInput />
            载入示例
          </button>
        )}
      </div>
      <div className="ni-strip">
        {images.map((p) => (
          <button
            key={p.id}
            title={p.name}
            className="ni-strip-item"
            aria-pressed={picture?.id === p.id}
            onClick={() => select(p)}
          >
            <PictureImg thumb id={p.id} name={p.name} />
          </button>
        ))}
        {state.uploads.slice(0, 5).map((p) => (
          <button
            key={p.id}
            title={p.name}
            className="ni-strip-item"
            aria-pressed={picture?.id === p.id}
            onClick={() => select(p)}
          >
            <PictureImg thumb id={p.id} name={p.name} />
          </button>
        ))}
        {(images.length > 0 || state.uploads.length > 0) && <i className="ni-div" />}
        <span className="ni-strip-label">示例</span>
        {examples.map((s, i) => (
          <button
            key={s.name}
            className="ni-strip-item"
            title={'预览示例 · ' + s.name}
            aria-pressed={!picture && sample === i}
            onClick={() => {
              select()
              pickSample(i)
            }}
          >
            <img src={s.image} alt={s.name} />
          </button>
        ))}
        <IconButton
          label="从画库选择"
          icon={ImagePlus}
          className="ni-strip-more"
          onClick={() => choose('view')}
        />
      </div>
    </section>
  )
}
