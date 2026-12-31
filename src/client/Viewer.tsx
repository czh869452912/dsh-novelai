import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download, Scan, Maximize, Minimize, Minus, Plus, X, SlidersHorizontal } from 'lucide-react'
import type { Picture, Rpc } from '../core/recipe.js'
import { PictureImg, download } from './ui.js'

type Point = { x: number; y: number }
type View = Point & { scale: number }
function center(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(limit, n))

// A native modal is in the browser's top layer, outside both the DSH sidebar
// clipping region and the studio's scroll containers. Render the full PNG.
export function Viewer({
  picture,
  api,
  close,
  details
}: {
  picture: Picture
  api: Rpc
  close: () => void
  details?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const [fullscreen, setFullscreen] = useState(false)
  const [immersive, setImmersive] = useState(false)
  const [loaded, ready] = useState(false)
  const [size, resize] = useState({ w: 0, h: 0 })
  const [change, set] = useState<View>()
  const { width: w, height: h } = picture
  const fit = size.w && size.h ? Math.min(size.w / w, size.h / h) : 1
  const min = Math.min(fit, 1) * 0.25,
    max = Math.max(8, fit * 3)
  const current = change ?? { x: 0, y: 0, scale: fit }
  const limit = (v: View) => ({
    scale: v.scale,
    x: clamp(v.x, Math.max(0, (w * v.scale - size.w) / 2)),
    y: clamp(v.y, Math.max(0, (h * v.scale - size.h) / 2))
  })
  const view = limit(current)
  function zoom(factor: number, anchor: Point = { x: 0, y: 0 }, next: Point = anchor) {
    set((old) => {
      const v = limit(old ?? { x: 0, y: 0, scale: fit })
      const scale = Math.max(min, Math.min(max, v.scale * factor))
      return limit({
        scale,
        x: next.x + ((v.x - anchor.x) * scale) / v.scale,
        y: next.y + ((v.y - anchor.y) * scale) / v.scale
      })
    })
  }
  function position(e: Point) {
    const r = area.current!.getBoundingClientRect()
    return { x: e.x - r.left - r.width / 2, y: e.y - r.top - r.height / 2 }
  }
  useLayoutEffect(() => {
    const el = dialog.current!,
      panel = area.current!
    el.showModal()
    function measure() {
      resize({ w: panel.clientWidth, h: panel.clientHeight })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(panel)
    const onFull = () => setFullscreen(document.fullscreenElement === frame.current)
    document.addEventListener('fullscreenchange', onFull)
    return () => {
      document.removeEventListener('fullscreenchange', onFull)
      observer.disconnect()
      el.close()
    }
  }, [])
  useEffect(() => {
    const panel = area.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), 200) * 0.0025), position(e))
    }
    panel.addEventListener('wheel', wheel, { passive: false })
    return () => panel.removeEventListener('wheel', wheel)
  }, [size.w, size.h])
  async function toggleFullscreen() {
    if (immersive) {
      setImmersive(false)
      return
    }
    if (document.fullscreenElement === frame.current) {
      await document.exitFullscreen().catch(() => {})
      return
    }
    try {
      await frame.current!.requestFullscreen()
    } catch {
      setImmersive(true)
    }
  }
  function save() {
    const src = area.current?.querySelector('img')?.src
    if (src) download(src, picture.name + '.png')
  }
  const active = fullscreen || immersive
  const fullLabel = active ? '退出全屏' : '全屏查看'
  return (
    <dialog
      ref={dialog}
      aria-label="原图查看器"
      className="ni-viewer"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.altKey || e.ctrlKey || e.metaKey) return
        switch (e.key.toLowerCase()) {
          case 'escape':
            if (immersive) setImmersive(false)
            else close()
            break
          case 'f':
            void toggleFullscreen()
            break
          case '+':
          case '=':
            zoom(1.25)
            break
          case '-':
            zoom(0.8)
            break
          case '0':
            set(undefined)
            break
          case '1':
            set({ x: 0, y: 0, scale: 1 })
            break
          case 'arrowleft':
          case 'arrowright':
          case 'arrowup':
          case 'arrowdown':
            zoom(
              1,
              { x: 0, y: 0 },
              {
                x: e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0,
                y: e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0
              }
            )
            break
          default:
            return
        }
        e.preventDefault()
      }}
    >
      <div ref={frame} className={'ni-view-frame' + (immersive ? ' ni-immersive' : '')}>
        <div className="ni-view-head">
          <div>
            <b>{picture.name}</b>
            <small>
              {w} × {h}
              {picture.seed !== null ? ' · Seed ' + picture.seed : ''}
            </small>
          </div>
          {details && (
            <button
              type="button"
              aria-label="参数详情"
              title="参数详情"
              onClick={() => {
                close()
                details()
              }}
            >
              <SlidersHorizontal />
              <span>参数详情</span>
            </button>
          )}
          <button type="button" aria-label="下载原图" title="下载原图" disabled={!loaded} onClick={save}>
            <Download />
          </button>
          <button
            type="button"
            aria-label={fullLabel}
            title={fullLabel + ' (F)'}
            onClick={() => void toggleFullscreen()}
          >
            {active ? <Minimize /> : <Maximize />}
          </button>
          <button type="button" aria-label="关闭大图" title="关闭大图 (Esc)" onClick={close}>
            <X />
          </button>
        </div>
        <div
          className="ni-view-area"
          ref={area}
          aria-label="拖动平移，滚轮或双指缩放"
          onDoubleClick={(e) => {
            if (change) set(undefined)
            else zoom(fit < 0.95 ? 1 / fit : 2, position(e.nativeEvent))
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            pointers.current.set(e.pointerId, position(e.nativeEvent))
          }}
          onPointerMove={(e) => {
            const live = pointers.current
            if (!live.has(e.pointerId)) return
            const [a, b] = live.values()
            live.set(e.pointerId, position(e.nativeEvent))
            const [c, d] = live.values()
            if (b && d) zoom(distance(c, d) / Math.max(1, distance(a, b)), center(a, b), center(c, d))
            else zoom(1, a, c)
          }}
          onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
          onPointerUp={(e) => pointers.current.delete(e.pointerId)}
          onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
        >
          <PictureImg
            rpc={api}
            id={picture.id}
            name={picture.name}
            draggable={false}
            onLoad={() => ready(true)}
            style={{
              width: w,
              height: h,
              transform:
                'translate(-50%,-50%) translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')'
            }}
          />
        </div>
        <div className="ni-view-foot">
          <button
            type="button"
            aria-label="缩小原图"
            title="缩小 (−)"
            disabled={view.scale <= min}
            onClick={() => zoom(0.8)}
          >
            <Minus />
          </button>
          <output aria-label="缩放比例">{Math.round(view.scale * 100)}%</output>
          <button
            type="button"
            aria-label="放大原图"
            title="放大 (+)"
            disabled={view.scale >= max}
            onClick={() => zoom(1.25)}
          >
            <Plus />
          </button>
          <i />
          <button
            type="button"
            aria-label="实际像素"
            title="实际像素 (1)"
            aria-pressed={view.scale === 1}
            onClick={() => set({ x: 0, y: 0, scale: 1 })}
          >
            1:1
          </button>
          <button
            type="button"
            aria-label="适应窗口"
            title="适应窗口 (0)"
            aria-pressed={!change}
            onClick={() => set(undefined)}
          >
            <Scan />
            适应
          </button>
        </div>
      </div>
    </dialog>
  )
}
