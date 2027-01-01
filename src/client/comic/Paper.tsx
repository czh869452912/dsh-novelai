import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download, LoaderCircle, ImagePlus } from 'lucide-react'
import { pageFrames, selectedImage, type ComicPage, type PickedImage } from '../../core/comic.js'
import { ModalBox, Toggle, useDesk } from '../ui.js'
import { compose, exportPng, imageFor, scaledImage, type Art } from './render.js'

export function useArtwork(page: ComicPage) {
  const { api } = useDesk()
  const [art, set] = useState<Art>(() => new Map())
  const [retry, again] = useState(0)
  const [failed, fail] = useState(false)
  const keys = JSON.stringify(
    [...new Set(page.panels.flatMap((p) => (p.selected ? [p.selected] : [])))].sort()
  )
  useEffect(() => {
    let active = true
    const ids = JSON.parse(keys) as string[]
    fail(false)
    void Promise.allSettled(
      ids.map(async (id) => [id, art.get(id) ?? (await imageFor(api, id))] as const)
    ).then((result) => {
      if (!active) return
      set(new Map(result.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))))
      fail(result.some((r) => r.status === 'rejected'))
    })
    return () => {
      active = false
    }
  }, [keys, api, retry])
  return {
    art,
    failed,
    reload: () => again((n) => n + 1),
    loading: !failed && page.panels.some((p) => p.selected && !art.has(p.selected))
  }
}
type CanvasProps = { page: ComicPage; art: Art; lettered: boolean }
type Checks = ReturnType<typeof compose>

export function Paper({
  page,
  art,
  lettered,
  focus,
  onSelect,
  onCrop,
  inspect
}: CanvasProps & {
  focus?: string
  onSelect?: (id: string) => void
  onCrop?: (id: string, patch: Partial<PickedImage>) => void
  inspect?: (checks: Checks) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<
    { id: string; left: number; top: number; x: number; y: number; dx: number; dy: number } | undefined
  >(undefined)
  const { width, height, frames } = pageFrames(page)
  useLayoutEffect(() => {
    const result = compose(canvas.current!, page, art, lettered)
    inspect?.(result)
  }, [art, lettered, page, inspect])
  return (
    <div
      className="ni-paper"
      style={{ '--ni-ar': width / height, aspectRatio: width + '/' + height } as React.CSSProperties}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label={
          (page.title || '漫画页') + ' · ' + frames.length + ' 格' + (lettered ? ' · 有字' : ' · 无字')
        }
      />
      {onSelect &&
        frames.map((box, i) => {
          const panel = page.panels[i]
          const pick = selectedImage(panel),
            img = pick && art.get(pick.image)
          const focused = focus === panel.id
          return (
            <button
              key={panel.id}
              aria-pressed={focused}
              aria-label={'编辑第 ' + (i + 1) + ' 格' + (panel.title ? ' · ' + panel.title : '')}
              className="ni-frame"
              data-pan={!!(focused && img && onCrop) || undefined}
              style={{
                left: (box.x / width) * 100 + '%',
                top: (box.y / height) * 100 + '%',
                width: (box.width / width) * 100 + '%',
                height: (box.height / height) * 100 + '%'
              }}
              onClick={() => onSelect(panel.id)}
              onPointerDown={(e) => {
                if (!img || !pick || !focused || !onCrop || e.button !== 0) return
                const rect = e.currentTarget.getBoundingClientRect()
                const inner = { ...box, width: box.width - 6, height: box.height - 6 }
                const scaled = scaledImage(img, inner, pick)
                drag.current = {
                  id: panel.id,
                  x: pick.x,
                  y: pick.y,
                  left: e.clientX,
                  top: e.clientY,
                  dx: ((inner.width - scaled.width) * rect.width) / box.width,
                  dy: ((inner.height - scaled.height) * rect.height) / box.height
                }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                const start = drag.current
                if (!onCrop || start?.id !== panel.id || !e.currentTarget.hasPointerCapture(e.pointerId))
                  return
                const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)))
                onCrop(panel.id, {
                  x:
                    Math.abs(start.dx) < 1
                      ? start.x
                      : clamp(start.x + ((e.clientX - start.left) * 100) / start.dx),
                  y:
                    Math.abs(start.dy) < 1
                      ? start.y
                      : clamp(start.y + ((e.clientY - start.top) * 100) / start.dy)
                })
              }}
              onLostPointerCapture={() => {
                drag.current = undefined
              }}
            >
              <span className="ni-frame-id">{String(i + 1).padStart(2, '0')}</span>
              {!pick && (
                <span className="ni-frame-empty">
                  <ImagePlus />
                  <span className="ni-ellipsis">{panel.title || panel.prompt || '待选图'}</span>
                </span>
              )}
            </button>
          )
        })}
    </div>
  )
}

export function ExportPage({
  page,
  art,
  close,
  pageNumber,
  jump
}: {
  page: ComicPage
  art: Art
  close: () => void
  pageNumber: number
  jump?: (n: number, text: boolean) => void
}) {
  const [lettered, set] = useState(true)
  const [checks, inspect] = useState<Checks>()
  const [saving, mark] = useState<'plain' | 'text'>()
  const busy = !!saving
  const [message, feedback] = useState('')
  const { run } = useDesk()
  const { width, height } = pageFrames(page)
  function save(withText: boolean) {
    if (busy) return
    mark(withText ? 'text' : 'plain')
    feedback('正在合成 PNG…')
    run(async () => {
      try {
        await exportPng(
          page,
          art,
          withText,
          'P' + String(pageNumber).padStart(2, '0') + '-' + (page.title || '漫画')
        )
        feedback((withText ? '有字版' : '无字版') + '已合成，请查看浏览器下载记录')
      } catch (e) {
        feedback('合成失败，请重试')
        throw e
      } finally {
        mark(undefined)
      }
    })
  }
  return (
    <ModalBox
      title="预览与导出"
      close={close}
      wide
      footer={
        <>
          <button disabled={busy || !checks || !!checks.missing.length} onClick={() => save(false)}>
            {saving === 'plain' ? <LoaderCircle className="ni-spin" /> : <Download />}下载无字版
          </button>
          <button
            disabled={busy || !checks || !!checks.missing.length || !!checks.overflow.length}
            className="ni-primary"
            onClick={() => save(true)}
          >
            {saving === 'text' ? <LoaderCircle className="ni-spin" /> : <Download />}下载有字版
          </button>
        </>
      }
    >
      <div className="ni-stack ni-tight">
        <div className="ni-between ni-wrap">
          <Toggle label="显示文字层" value={lettered} onChange={set} />
          <small>
            PNG · {width} × {height} · 本地合成
          </small>
        </div>
        {!!checks?.missing.length && (
          <p role="alert" className="ni-warning">
            请先为第 {checks.missing.join('、')} 格选主图。
          </p>
        )}
        {!!checks?.overflow.length && (
          <p role="alert" className="ni-warning">
            第 {checks.overflow.join('、')} 格文字超框，请减小字号或精简对白。
          </p>
        )}
        {!!checks?.overlaps.length && (
          <p role="alert" className="ni-warning">
            第 {checks.overlaps.join('、')} 格文字有重叠，请核对位置。
          </p>
        )}
        {jump &&
          checks &&
          (!!checks.missing.length || !!checks.overlaps.length || !!checks.overflow.length) && (
            <div className="ni-row ni-wrap">
              {checks.missing.map((n) => (
                <button key={n} onClick={() => jump(n, false)}>
                  去第 {n} 格选图
                </button>
              ))}
              {[...new Set([...checks.overflow, ...checks.overlaps])].map((n) => (
                <button key={'text' + n} onClick={() => jump(n, true)}>
                  调整第 {n} 格文字
                </button>
              ))}
            </div>
          )}
        {message && <small role="status">{message}</small>}
        <div className="ni-export-paper">
          <Paper page={page} art={art} lettered={lettered} inspect={inspect} />
        </div>
      </div>
    </ModalBox>
  )
}
