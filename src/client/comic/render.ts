import {
  pageFrames,
  selectedImage,
  type ComicPage,
  type Frame,
  type Line,
  type PickedImage
} from '../../core/comic.js'
import type { Rpc } from '../../core/recipe.js'
import { examples } from '../samples.js'
import { download, loadImage } from '../ui.js'

export type Art = Map<string, HTMLImageElement>
export const sampleUrl = (id: string) =>
  id.startsWith('sample:') ? examples[Number(id.slice(7))]?.image : undefined
export async function imageFor(api: Rpc, id: string) {
  const image = new Image()
  image.src = sampleUrl(id) ?? (await loadImage(api, id))
  await image.decode()
  return image
}
const ink = '#111a23',
  paper = '#fffefa'
type Pen = CanvasRenderingContext2D
export function scaledImage(image: HTMLImageElement, box: Frame, pick: PickedImage) {
  const scale = (Math.max(box.width / image.naturalWidth, box.height / image.naturalHeight) * pick.zoom) / 100
  const width = image.naturalWidth * scale,
    height = image.naturalHeight * scale
  return {
    x: box.x + ((box.width - width) * pick.x) / 100,
    y: box.y + ((box.height - height) * pick.y) / 100,
    width,
    height
  }
}
function drawText(ctx: Pen, line: Line, rect: Frame): Frame {
  const { size, style } = line,
    pad = Math.round(size * 0.55),
    step = Math.round(size * 1.32)
  const space = rect.width - 2 * pad - 16
  ctx.font = 'bold ' + size + 'px "Noto Serif SC","Songti SC","Microsoft YaHei",serif'
  const rows: string[] = []
  for (const block of line.text.trim().split(/\r?\n/)) {
    let row = ''
    for (const glyph of block) {
      if (row && ctx.measureText(row + glyph).width > space) {
        rows.push(row)
        row = ''
      }
      row += glyph
    }
    rows.push(row)
  }
  const width = Math.ceil(Math.max(...rows.map((r) => ctx.measureText(r).width))) + 2 * pad
  const height = rows.length * step + Math.round(1.4 * pad)
  const x = rect.x + 6 + Math.max(0, Math.round(((rect.width - width - 12) * line.x) / 100))
  const y = rect.y + 6 + Math.max(0, Math.round(((rect.height - height - 12) * line.y) / 100))
  ctx.lineJoin = 'round'
  if (style !== 'plain') {
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, style === 'box' ? 0 : Math.min(height / 2, 34))
    ctx.fillStyle = paper
    ctx.fill()
    ctx.strokeStyle = ink
    ctx.lineWidth = 3
    ctx.stroke()
  }
  ctx.textAlign = style === 'balloon' ? 'center' : 'left'
  ctx.textBaseline = 'middle'
  ctx.strokeStyle = ink
  ctx.lineWidth = size * 0.18
  ctx.fillStyle = style === 'plain' ? paper : ink
  rows.forEach((row, i) => {
    const left = style === 'balloon' ? x + width / 2 : x + pad
    const mid = y + height / 2 + (i - (rows.length - 1) / 2) * step
    if (style === 'plain') ctx.strokeText(row, left, mid)
    ctx.fillText(row, left, mid)
  })
  return { x, y, width, height }
}
function overlap(a: Frame, b: Frame) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

// Use exactly the same canvas geometry for editing, full-page review and
// download. Selection handles and unfilled-panel labels live only in the DOM.
export function compose(canvas: HTMLCanvasElement, page: ComicPage, art: Art, lettered: boolean) {
  const { width, height, frames } = pageFrames(page)
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = paper
  ctx.fillRect(0, 0, width, height)
  const missing: number[] = [],
    overflow: number[] = [],
    overlaps: number[] = []
  for (const [i, panel] of page.panels.entries()) {
    const f = frames[i]
    const rect = { x: f.x + 3, y: f.y + 3, width: f.width - 6, height: f.height - 6 }
    const pick = selectedImage(panel),
      img = pick && art.get(pick.image)
    ctx.save()
    ctx.fillStyle = ink
    ctx.fillRect(f.x, f.y, f.width, f.height)
    ctx.beginPath()
    ctx.rect(rect.x, rect.y, rect.width, rect.height)
    ctx.clip()
    ctx.fillStyle = img ? paper : '#e9eeec'
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
    if (img && pick) {
      const { x, y, width: w, height: h } = scaledImage(img, rect, pick)
      ctx.drawImage(img, x, y, w, h)
    } else missing.push(i + 1)
    if (lettered) {
      const boxes = panel.lines.filter((l) => l.text.trim()).map((l) => drawText(ctx, l, rect))
      if (boxes.some((b) => b.width + 12 > rect.width || b.height + 12 > rect.height)) overflow.push(i + 1)
      if (boxes.some((a, j) => boxes.slice(j + 1).some((b) => overlap(a, b)))) overlaps.push(i + 1)
    }
    ctx.restore()
  }
  return { missing, overflow, overlaps }
}
export async function exportPng(page: ComicPage, art: Art, lettered: boolean, filename: string) {
  const canvas = document.createElement('canvas')
  try {
    const { missing, overflow } = compose(canvas, page, art, lettered)
    if (missing.length) throw Error('第 ' + missing.join('、') + ' 格缺少主图')
    if (overflow.length) throw Error('第 ' + overflow.join('、') + ' 格文字超出画框')
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error('无法生成 PNG，请尝试减少格数'))), 'image/png')
    )
    const url = URL.createObjectURL(blob)
    download(url, filename + (lettered ? '-有字' : '-无字') + '.png')
    setTimeout(() => URL.revokeObjectURL(url), 15000)
  } finally {
    canvas.width = canvas.height = 1
  }
}
