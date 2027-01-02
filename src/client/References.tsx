import React, { useEffect, useRef, useState } from 'react'
import {
  Brush,
  Check,
  Eraser,
  FileImage,
  ImagePlus,
  Layers,
  Redo2,
  Trash2,
  Undo2,
  Upload,
  X
} from 'lucide-react'
import {
  canUpscale,
  MAX_PIXELS,
  MAX_SEED,
  refTypes,
  type Picture,
  type Recipe,
  type Rpc
} from '../core/recipe.js'
import {
  GroupTitle,
  IconButton,
  ModalBox,
  NumberBox,
  PictureImg,
  Range,
  Select,
  Toggle,
  loadImage,
  useDesk
} from './ui.js'

export function filePicker(types = 'image/png,image/jpeg,image/webp') {
  return new Promise<File | null>((resolve) => {
    const field = document.createElement('input')
    field.type = 'file'
    field.accept = types
    field.onchange = () => resolve(field.files?.[0] ?? null)
    field.oncancel = () => resolve(null)
    field.click()
  })
}
export async function upload(api: Rpc, file: File, mask = false, comic = false) {
  if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type) || file.size > 25 * 1024 * 1024)
    throw Error('请选择 25 MB 以内的 PNG、JPG 或 WebP')
  const source = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw Error('无法打开图片，请检查原文件')
  })
  const canvas = document.createElement('canvas')
  try {
    if (source.width * source.height > MAX_PIXELS * 4 || Math.max(source.width, source.height) > 16384)
      throw Error('原图超过 12,582,912 像素，请先缩小图片')
    canvas.width = source.width
    canvas.height = source.height
    canvas.getContext('2d')!.drawImage(source, 0, 0)
    const data = canvas.toDataURL('image/png').split(',')[1]
    if (!data || data.length > Math.ceil((16 * 1024 * 1024) / 3) * 4)
      throw Error('转换后的 PNG 超过 16 MB，请先缩小图片')
    return await api<Picture>({
      op: 'upload',
      mask,
      comic,
      name: file.name.slice(0, 160) || '导入图片',
      data
    })
  } finally {
    source.close()
    canvas.width = canvas.height = 1
  }
}

function RefItem({ index }: { index: number }) {
  const { d, change } = useDesk()
  const ref = d.references[index]
  const patch = (changes: Partial<Recipe['references'][number]>) =>
    change({ references: d.references.map((r, i) => (i === index ? { ...r, ...changes } : r)) })
  return (
    <div className="ni-sheet ni-stack ni-tight">
      <div className="ni-row">
        <PictureImg id={ref.image} thumb className="ni-square" name={'参考图 ' + (index + 1)} />
        <div className="ni-grow ni-stack ni-tight">
          <div className="ni-between">
            <Select
              label={'参考用途 ' + (index + 1)}
              value={ref.type}
              options={refTypes}
              onChange={(type) => patch({ type })}
            />
            <IconButton
              icon={Trash2}
              label={'移除参考图 ' + (index + 1)}
              onClick={() => change({ references: d.references.filter((_, i) => i !== index) })}
            />
          </div>
          {ref.type.includes('character') && (
            <Toggle
              label="保持服装"
              value={ref.sameOutfit}
              onChange={(sameOutfit) => patch({ sameOutfit })}
            />
          )}
        </div>
      </div>
      <Range
        label="参考强度"
        min={0}
        max={5}
        step={0.05}
        value={ref.strength}
        onChange={(strength) => patch({ strength })}
      />
    </div>
  )
}
export function RefPanel() {
  const { d, change, choose, modal, run, api, view, preview, note } = useDesk()
  const [base, set] = useState<Picture | null>(null)
  useEffect(() => {
    let alive = true
    set(null)
    if (d.source)
      api<Picture>({ op: 'picture', id: d.source }).then(
        (p) => {
          if (alive) set(p)
        },
        () => {
          if (alive) note('底图无法读取')
        }
      )
    return () => {
      alive = false
    }
  }, [d.source, api])
  return (
    <div className="ni-stack">
      <GroupTitle group="media">底图与重绘</GroupTitle>
      {d.source ? (
        <div className="ni-stack">
          <div className="ni-row">
            <button className="ni-image-btn" onClick={() => base && view(base)} aria-label="查看底图">
              <PictureImg thumb id={d.source} className="ni-square" name="底图" />
            </button>
            <div className="ni-stack ni-grow ni-tight">
              <b className="ni-ellipsis">{base?.name || '当前底图'}</b>
              {base && (
                <small>
                  {base.width} × {base.height}{' '}
                  {base.width * d.height !== base.height * d.width ? ' · 将拉伸至画幅比例' : ''}
                </small>
              )}
              <div className="ni-row ni-wrap ni-tight">
                <button onClick={() => choose('source')}>更换</button>
                <button
                  aria-label="移除底图"
                  onClick={() => {
                    change({ source: null, mask: null }, '移除底图与蒙版')
                    note('已改为文生图，可从版本中恢复')
                  }}
                >
                  移除
                </button>
                {base && canUpscale(base) && <button onClick={() => preview(base.id)}>放大 2×</button>}
              </div>
            </div>
          </div>
          <Range label="变化强度" value={d.strength} onChange={(strength) => change({ strength })} />
          <Range label="噪声" value={d.noise} onChange={(noise) => change({ noise })} />
          <div className="ni-between">
            <span>噪声种子</span>
            <NumberBox
              label="噪声种子"
              min={-1}
              max={MAX_SEED}
              value={d.extraNoiseSeed}
              placeholder="主种子 − 1"
              onChange={(extraNoiseSeed) => change({ extraNoiseSeed })}
            />
            <button onClick={() => change({ extraNoiseSeed: null })}>跟随</button>
          </div>
          <div className="ni-row ni-wrap">
            {d.mask && <PictureImg thumb id={d.mask} name="蒙版" className="ni-square" />}
            <button className="ni-soft" onClick={() => modal('mask')}>
              <Brush />
              {d.mask ? '修改蒙版' : '绘制蒙版'}
            </button>
            {d.mask ? (
              <button aria-label="移除蒙版" onClick={() => change({ mask: null })}>
                <X />
                移除
              </button>
            ) : (
              <button
                onClick={() =>
                  run(async () => {
                    const file = await filePicker()
                    if (file) {
                      const p = await upload(api, file, true)
                      change({ mask: p.id }, '导入蒙版')
                    }
                  })
                }
              >
                <Upload />
                导入蒙版
              </button>
            )}
          </div>
          {d.mask && (
            <>
              <Toggle label="合成回原图" value={d.overlay} onChange={(overlay) => change({ overlay })} />
              <Range
                label="未遮罩区"
                value={d.inpaintStrength}
                onChange={(inpaintStrength) => change({ inpaintStrength })}
              />
            </>
          )}
        </div>
      ) : (
        <>
          <button className="ni-dashed ni-choose" aria-label="选择底图" onClick={() => choose('source')}>
            <ImagePlus />
            <b>选择底图</b>
            <small>用已有图片生成变体，或涂抹局部重绘</small>
          </button>
        </>
      )}
      <section className="ni-stack ni-rule">
        <GroupTitle aside={<small>{d.references.length} / 8</small>}>精确参考</GroupTitle>
        <p className="ni-muted">
          V5 可分别参考角色、服装与画风。参考图会按原比例居中裁剪，可能额外消耗 Anlas。
        </p>
        {d.references.map((ref, i) => (
          <RefItem key={ref.image + i} index={i} />
        ))}
        <button className="ni-dashed" disabled={d.references.length >= 8} onClick={() => choose('ref')}>
          <Layers />
          添加参考图
        </button>
      </section>
      <section className="ni-rule ni-stack ni-tight">
        <GroupTitle>从图片恢复设置</GroupTitle>
        <button onClick={() => choose('metadata')}>
          <FileImage />
          读取 NovelAI PNG 参数
        </button>
      </section>
    </div>
  )
}

type Point = { x: number; y: number }
type Stroke = { erase: boolean; r: number; points: Point[] }
export function MaskEditor({ close }: { close: () => void }) {
  const { d, api, change, run, note } = useDesk()
  const ref = useRef<HTMLCanvasElement>(null)
  const original = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  const [radius, setRadius] = useState(3)
  const [erase, setErase] = useState(false)
  const [cursor, move] = useState(0)
  const [strokes, set] = useState<Stroke[]>([])
  const current = useRef<Stroke | null>(null)
  const [cleared, clear] = useState(false)
  const [busy, setBusy] = useState(false)
  const { width, height } = d
  useEffect(() => {
    let active = true
    async function init() {
      if (d.mask) {
        const img = new Image()
        img.src = await loadImage(api, d.mask)
        await img.decode()
        if (!active) return
        const ctx = original.current!.getContext('2d')!
        ctx.drawImage(img, 0, 0, width, height)
        const data = ctx.getImageData(0, 0, width, height)
        for (let i = 0; i < data.data.length; i += 4) {
          data.data[i + 3] = data.data[i]
          data.data[i] = data.data[i + 1] = data.data[i + 2] = 255
        }
        ctx.putImageData(data, 0, 0)
      }
      if (active) setReady(true)
    }
    void init().catch(() => note('已有蒙版无法读取'))
    return () => {
      active = false
    }
  }, [])
  function draw(s: Stroke, segment = false) {
    const ctx = ref.current!.getContext('2d')!
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over'
    ctx.strokeStyle = ctx.fillStyle = 'white'
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.lineWidth = 2 * s.r
    const p = segment ? s.points.slice(-2) : s.points
    ctx.beginPath()
    if (p.length === 1) {
      ctx.arc(p[0].x, p[0].y, s.r, 0, 2 * Math.PI)
      ctx.fill()
    } else {
      ctx.moveTo(p[0].x, p[0].y)
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y)
      ctx.stroke()
    }
  }
  useEffect(() => {
    if (!ready) return
    const ctx = ref.current!.getContext('2d')!
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, width, height)
    if (!cleared) ctx.drawImage(original.current!, 0, 0)
    strokes.slice(0, cursor).forEach((s) => draw(s))
  }, [cursor, strokes, cleared, ready])
  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = ref.current!.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) * width) / rect.width,
      y: ((e.clientY - rect.top) * height) / rect.height
    }
  }
  function end() {
    if (!current.current) return
    set([...strokes.slice(0, cursor), current.current])
    move(cursor + 1)
    current.current = null
  }
  function save() {
    if (busy || !ready || current.current) return
    setBusy(true)
    run(async () => {
      try {
        const mask = document.createElement('canvas')
        mask.width = width
        mask.height = height
        const ctx = mask.getContext('2d')!
        ctx.fillStyle = 'black'
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(ref.current!, 0, 0)
        const data = mask.toDataURL().split(',')[1]
        const pic = await api<Picture>({ op: 'upload', mask: true, name: '局部重绘蒙版', data })
        change({ mask: pic.id }, '绘制蒙版')
        close()
        note('已启用局部重绘')
      } finally {
        setBusy(false)
      }
    })
  }
  return (
    <ModalBox
      title="绘制蒙版"
      close={() => {
        if (!busy) close()
      }}
      wide
      footer={
        <>
          <button disabled={busy} onClick={close}>
            取消
          </button>
          <button className="ni-primary" disabled={!ready || busy} onClick={save}>
            <Check />
            应用蒙版
          </button>
        </>
      }
    >
      <div className="ni-stack">
        <div className="ni-row ni-wrap">
          <button onClick={() => setErase(false)} aria-pressed={!erase}>
            <Brush />
            画笔
          </button>
          <button onClick={() => setErase(true)} aria-pressed={erase}>
            <Eraser />
            橡皮
          </button>
          <span className="ni-spacer" />
          <IconButton label="撤销" icon={Undo2} disabled={!cursor} onClick={() => move(cursor - 1)} />
          <IconButton
            label="重做"
            icon={Redo2}
            disabled={cursor >= strokes.length}
            onClick={() => move(cursor + 1)}
          />
          <button
            onClick={() => {
              set([])
              move(0)
              clear(true)
            }}
          >
            清空
          </button>
        </div>
        <Range label="笔刷半径 %" value={radius} onChange={setRadius} min={0.5} max={20} step={0.5} />
        <div className="ni-mask-stage">
          <canvas ref={original} width={width} height={height} hidden />
          <div
            className="ni-mask"
            style={{ aspectRatio: width + '/' + height, width: 'min(100%, ' + (45 * width) / height + 'vh)' }}
          >
            <PictureImg id={d.source!} name="绘制蒙版底图" />
            <canvas
              ref={ref}
              width={width}
              height={height}
              aria-label="绘制区域"
              onPointerDown={(e) => {
                if (!ready || busy || !e.isPrimary || e.button !== 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                current.current = { erase, r: (radius * Math.min(width, height)) / 100, points: [point(e)] }
                draw(current.current)
              }}
              onPointerMove={(e) => {
                if (!current.current || !e.isPrimary || !e.currentTarget.hasPointerCapture(e.pointerId))
                  return
                current.current.points.push(point(e))
                draw(current.current, true)
              }}
              onPointerUp={end}
              onPointerCancel={end}
              onLostPointerCapture={end}
            />
          </div>
        </div>
        <small>涂亮的区域会重绘。关闭或取消会保留原来的蒙版。</small>
      </div>
    </ModalBox>
  )
}
