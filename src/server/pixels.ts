import { PNG } from 'pngjs'
import { MAX_PIXELS } from '../core/recipe.js'

export const MB = 1024 * 1024
export function decode64(value: string, limit = 20 * MB) {
  if (!value || value.length > Math.ceil(limit / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    throw Error('图片编码无效或体积过大')
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length > limit || bytes.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, ''))
    throw Error('图片编码无效')
  return bytes
}

export function readPng(bytes: Buffer, max = MAX_PIXELS * 4) {
  if (
    bytes.length < 45 ||
    bytes.length > 20 * MB ||
    bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
    bytes.toString('ascii', 12, 16) !== 'IHDR' ||
    bytes.readUInt32BE(8) !== 13
  )
    throw Error('不是完整的 PNG 图片')
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20)
  if (!width || !height || width * height > max || Math.max(width, height) > 49152)
    throw Error('图片尺寸超过限制')
  // Canonical non-interlaced input bounds the decoder's output allocation. Uploads are rendered with Canvas.
  if (bytes[28] !== 0) throw Error('请先将交错 PNG 转为普通 PNG')
  let end = false
  for (let cursor = 8; cursor + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(cursor)
    const tag = bytes.toString('ascii', cursor + 4, cursor + 8)
    if (length > bytes.length - cursor - 12 || (tag === 'IHDR' && cursor !== 8)) throw Error('PNG 区块异常')
    cursor += 12 + length
    if (tag === 'IEND') {
      end = length === 0 && cursor === bytes.length
      break
    }
  }
  if (!end) throw Error('PNG 文件不完整')
  try {
    const decoded = PNG.sync.read(bytes, { checkCRC: true })
    if (decoded.data.length !== width * height * 4) throw Error()
    return decoded
  } catch {
    throw Error('PNG 校验失败，请使用有效的原图')
  }
}

type Pixels = Pick<PNG, 'width' | 'height' | 'data'>
export function referenceSize(width: number, height: number) {
  const ratio = width / height
  let best = Infinity,
    size = [1024, 1024]
  for (let n = 16; n <= 64; n++) {
    const m = Math.floor(256 / n)
    for (const [w, h] of [
      [m, n],
      [n, m]
    ]) {
      const score = Math.abs(Math.log((ratio * h) / w))
      if (score < best) {
        size = [64 * w, 64 * h]
        best = score
      }
    }
  }
  return size
}

// Match the browser preview. Base images and masks share the same coordinates.
// References use a centered cover crop in the nearest V5 aspect bucket.
export function resize(original: Pixels, width: number, height: number, cover = false) {
  if (original.width === width && original.height === height) return original
  const w = original.width,
    h = original.height
  const dx = cover ? Math.min(w / width, h / height) : w / width,
    dy = cover ? dx : h / height
  const ox = (w - width * dx) / 2,
    oy = (h - height * dy) / 2
  const target = new PNG({ width, height })
  const data = original.data
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, (y + 0.5) * dy + oy - 0.5),
      y1 = Math.floor(fy),
      y2 = Math.min(y1 + 1, h - 1),
      v = fy - y1
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, (x + 0.5) * dx + ox - 0.5),
        x1 = Math.floor(fx),
        x2 = Math.min(x1 + 1, w - 1),
        u = fx - x1
      const a = (y1 * w + x1) * 4,
        b = (y1 * w + x2) * 4,
        c = (y2 * w + x1) * 4,
        d = (y2 * w + x2) * 4
      for (let k = 0; k < 4; k++)
        target.data[4 * (y * width + x) + k] = Math.round(
          (1 - v) * ((1 - u) * data[a + k] + u * data[b + k]) + v * ((1 - u) * data[c + k] + u * data[d + k])
        )
    }
  }
  return target
}
export function encode(pixels: Pixels) {
  return PNG.sync.write(pixels as PNG, { deflateLevel: 4 })
}
export function thumbnail(image: Pixels, maxEdge = 256) {
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height))
  return encode(
    resize(image, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
  )
}
export function makeMask(image: Pixels) {
  let visible = false
  for (let i = 0; i < image.data.length; i += 4) {
    const p = image.data
    const intensity = Math.round(((p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114) * p[i + 3]) / 255)
    if (intensity > 4) visible = true
    p[i] = p[i + 1] = p[i + 2] = intensity
    p[i + 3] = 255
  }
  if (!visible) throw Error('蒙版为空，请涂出需要重绘的区域')
  return image
}
export function normalizeImage(
  bytes: Buffer,
  kind: 'source' | 'mask' | 'reference' | 'upscale',
  width: number,
  height: number
) {
  const pixels = readPng(bytes)
  if (kind === 'reference') [width, height] = referenceSize(pixels.width, pixels.height)
  if (kind === 'upscale') {
    width = pixels.width
    height = pixels.height
  }
  if (width * height > MAX_PIXELS) throw Error('原图超过 3,145,728 像素')
  const result = resize(pixels, width, height, kind === 'reference')
  // Metadata in imported and generated PNGs never accompanies the next image request.
  return encode(kind === 'mask' ? makeMask(result) : result).toString('base64')
}
