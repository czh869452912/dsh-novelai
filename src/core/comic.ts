import { z } from 'zod'
import { emptyRecipe, id, MAX_SEED, type Picture, type Recipe } from './recipe.js'

export const maxPages = 12
export const maxPanels = 8
export const maxLines = 6
export const maxCast = 16
export const layouts = { story: '叙事分格', grid: '等宽分格', strip: '竖向条漫' }
export const directions = { ltr: '从左到右', rtl: '从右到左' }
export const shapes = { auto: '适配画格', wide: '横幅', square: '方形', tall: '竖幅' }
export const lettering = { box: '旁白框', balloon: '对白气泡', plain: '描边文字' }
// DSH may be served over LAN HTTP where randomUUID is unavailable.
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(
    ''
  )
const text = z.string().max(2400)
const name = z.string().max(60)
const percent = z.number().min(0).max(100)
const rev = z.int().nonnegative()
const imageId = z.union([id, z.enum(['sample:0', 'sample:1', 'sample:2'])])
const role = z.strictObject({ name, appearance: text, outfit: text, negative: text })
const actor = z.strictObject({ cast: id, pose: text, outfit: text, x: percent, y: percent })
const line = z.strictObject({
  id,
  speaker: name,
  text: z.string().max(500),
  x: percent,
  y: percent,
  size: z.int().min(20).max(72),
  style: z.enum(['box', 'balloon', 'plain'])
})
const pick = z.strictObject({ image: imageId, x: percent, y: percent, zoom: z.number().min(100).max(400) })
const panel = z.strictObject({
  id,
  title: name,
  prompt: text,
  negative: text,
  shape: z.enum(['auto', 'wide', 'square', 'tall']),
  seed: z.int().min(0).max(MAX_SEED).nullable(),
  actors: z.array(actor).max(maxCast),
  lines: z.array(line).max(maxLines),
  picks: z.array(pick).max(40),
  selected: imageId.nullable()
})
const page = z.strictObject({
  id,
  title: name,
  layout: z.enum(['story', 'grid', 'strip']),
  direction: z.enum(['ltr', 'rtl']),
  style: text,
  negative: text,
  steps: z.int().min(1).max(50),
  guidance: z.number().min(0).max(10),
  nativeText: z.boolean(),
  panels: z.array(panel).min(1).max(maxPanels)
})
export const comicBook = z
  .strictObject({
    cast: z.array(role.extend({ id })).max(maxCast),
    pages: z.array(page).max(maxPages)
  })
  .superRefine((book, ctx) => {
    const ids = new Set<string>()
    const cast = new Set(book.cast.map((c) => c.id))
    function unique(key: string) {
      if (ids.has(key)) ctx.addIssue({ code: 'custom', message: '编号重复' })
      ids.add(key)
    }
    book.cast.forEach((c) => unique(c.id))
    for (const p of book.pages) {
      unique(p.id)
      for (const item of p.panels) {
        unique(item.id)
        item.lines.forEach((l) => unique(l.id))
        if (
          item.actors.some((a) => !cast.has(a.cast)) ||
          new Set(item.actors.map((a) => a.cast)).size !== item.actors.length
        )
          ctx.addIssue({ code: 'custom', message: '请核对出场角色' })
        const images = new Set(item.picks.map((o) => o.image))
        if (images.size !== item.picks.length || (item.selected && !images.has(item.selected)))
          ctx.addIssue({ code: 'custom', message: '请核对本格选片' })
      }
    }
  })
export type ComicBook = z.infer<typeof comicBook>
export type ComicPage = z.infer<typeof page>
export type Panel = z.infer<typeof panel>
export type Cast = ComicBook['cast'][number]
export type Line = z.infer<typeof line>
export type PickedImage = z.infer<typeof pick>
export type ComicTarget = { page: string; panel?: string }
export const maxComicVersions = 32
export type ComicVersion = { rev: number; created: number; label: string; pages: number }
export type ComicState = {
  rev: number
  book: ComicBook
  candidates: (ComicTarget & { picture: Picture; stale: boolean })[]
  proposal?: { id: string; plan: Storyboard }
}
export function newLine(text = '', speaker = '', index = 0): Line {
  return {
    id: uid(),
    speaker,
    text,
    x: index % 2 ? 95 : 5,
    y: Math.min(94, 6 + index * 32),
    size: 38,
    style: speaker ? 'balloon' : 'box'
  }
}
export function newPanel(prompt = ''): Panel {
  return {
    id: uid(),
    title: '',
    prompt,
    negative: '',
    shape: 'auto',
    seed: null,
    actors: [],
    lines: [],
    picks: [],
    selected: null
  }
}
export function newPage(panels = [newPanel(), newPanel(), newPanel(), newPanel()]): ComicPage {
  return {
    id: uid(),
    title: '',
    layout: 'story',
    direction: 'ltr',
    style: '',
    negative: '',
    steps: 23,
    guidance: 5,
    nativeText: true,
    panels
  }
}
export function selectImage(panel: Panel, image: string) {
  if (!panel.picks.some((p) => p.image === image)) {
    if (panel.picks.length >= 40) throw Error('本格已有 40 张备选，请先移除不需要的备选')
    panel.picks.push({ image, x: 50, y: 50, zoom: 100 })
  }
  panel.selected = image
}
export const selectedImage = (p: Panel) => p.picks.find((v) => v.image === p.selected)
export function findTarget(book: ComicBook, target: ComicTarget) {
  const page = book.pages.find((p) => p.id === target.page)
  if (!page) throw Error('找不到漫画页，请检查最新分镜')
  const panel = page.panels.find((p) => p.id === target.panel)
  if (target.panel && !panel) throw Error('找不到目标画格，请检查最新分镜')
  return { page, panel }
}

// Panel array order is always reading order. Mirroring the physical layout
// never reassigns dialogue, artwork, or an in-flight request to a new panel.
export type Frame = { x: number; y: number; width: number; height: number }
export function pageFrames(p: ComicPage) {
  const n = p.panels.length,
    width = 1200,
    margin = 52,
    gap = 20
  const strip = p.layout === 'strip'
  const height = strip ? margin * 2 + 690 * n + gap * (n - 1) : 1680
  const story = p.layout === 'story' && n >= 3
  const rows: number[] = []
  if (strip || n <= 2) for (let i = 0; i < n; i++) rows.push(1)
  else {
    if (story) rows.push(1)
    for (let count = n - rows.length; count > 0; count -= 2) rows.push(Math.min(2, count))
  }
  const available = height - margin * 2 - gap * (rows.length - 1)
  const frames: Frame[] = []
  let y = margin
  for (const [r, count] of rows.entries()) {
    const w = (width - margin * 2 - gap * (count - 1)) / count
    const h =
      r === rows.length - 1
        ? height - margin - y
        : story && n === 4
          ? [410, 502][r]
          : Math.floor(available / rows.length)
    for (let i = 0; i < count; i++) {
      const col = p.direction === 'rtl' ? count - 1 - i : i
      frames.push({ x: margin + col * (w + gap), y, width: w, height: h })
    }
    y += h + gap
  }
  return { width, height, frames }
}
const join = (...parts: string[]) =>
  parts
    .map((t) => t.trim())
    .filter(Boolean)
    .join(', ')
const sizes = { wide: [1216, 832], square: [1024, 1024], tall: [832, 1216] }
export function panelSize(panel: Panel, frame: Frame) {
  const ratio = frame.width / frame.height
  const shape =
    panel.shape === 'auto' ? (ratio > 1.2 ? 'wide' : ratio < 0.82 ? 'tall' : 'square') : panel.shape
  return sizes[shape]
}

// Always build a fresh, text-only V5 recipe. General draft fields, locks,
// uploads and the legacy auto-quote heuristic never participate.
export function comicRecipe(book: ComicBook, target: ComicTarget): Recipe {
  const { page, panel } = findTarget(book, target)
  const parts = panel ? [panel] : page.panels
  const index = panel ? page.panels.indexOf(panel) : -1
  const { frames, width: w, height: h } = pageFrames(page)
  const [width, height] = panel ? panelSize(panel, frames[index]) : sizes.tall
  if (parts.some((p) => !p.prompt.trim()))
    throw Error(panel ? '请填写本格画面描述' : '整页试稿前请填写每格画面描述')
  const characters: Recipe['characters'] = []
  const lines: string[] = []
  const scenes = parts.map((p, i) => {
    const frame = frames[i]
    const cast = p.actors.map((a) => {
      const c = book.cast.find((v) => v.id === a.cast)!
      if (!c.appearance.trim()) throw Error('请先填写出场角色的外观')
      const x = a.x / 100,
        y = a.y / 100
      const slot = characters.push({
        name: c.name,
        enabled: true,
        prompt: join(c.appearance, a.outfit || c.outfit, a.pose),
        negative: c.negative,
        x: panel ? x : (frame.x + x * frame.width) / w,
        y: panel ? y : (frame.y + y * frame.height) / h
      })
      return 'Character ' + slot
    })
    const scene = join(p.prompt, ...cast)
    if (panel) return scene
    const dialogue = page.nativeText
      ? p.lines.flatMap((l) => {
          if (!l.text.trim()) return []
          const num = lines.push(l.text.trim().replace(/\s*\n+\s*/g, ' '))
          return [(l.speaker.trim() || 'Narration') + ' (text ' + num + ')']
        })
      : []
    return (
      'Panel ' +
      (i + 1) +
      ' at ' +
      Math.round((100 * (frame.x + frame.width / 2)) / w) +
      '% across, ' +
      Math.round((100 * (frame.y + frame.height / 2)) / h) +
      '% down: ' +
      join(scene, ...dialogue)
    )
  })
  const description = panel
    ? scenes[0]
    : 'comic, ' +
      parts.length +
      ' panels, distinct borders, ' +
      (page.layout === 'strip'
        ? 'vertical strip'
        : page.direction === 'rtl'
          ? 'right to left'
          : 'left to right') +
      ', top to bottom. ' +
      scenes.join('. ')
  const base = join(page.style, description)
  const negative = join(page.negative, ...parts.map((p) => p.negative))
  const positives = [base, ...characters.map((c) => c.prompt)].join(', ')
  if (/(?:^|[\s,])text\s*:(?!:)/i.test(positives))
    throw Error('请把 Text 文字块移到对白栏，漫画模式会单独处理台词')
  if (lines.length && /\bno text\b/i.test(positives)) throw Error('请移除 no text 或关闭试稿中的原生对白')
  if (lines.join('\n\n').length > 750) throw Error('整页试稿文字过长，请精简台词或关闭原生对白')
  const prompt = lines.length ? base + ', text, Text: ' + lines.join('\n\n') : base
  return {
    ...emptyRecipe(),
    title: ((page.title || '漫画') + ' · ' + (panel ? '第 ' + (index + 1) + ' 格' : '整页试稿')).slice(
      0,
      100
    ),
    prompt,
    negative,
    characters,
    useCoordinates: !!characters.length,
    quality: lines.length ? 'none' : 'standard',
    undesired: 'light',
    autoText: false,
    width,
    height,
    steps: page.steps,
    guidance: page.guidance,
    seed: panel?.seed ?? null
  }
}

// Compare whole tags only. Dialogue after the V5 text block is literal copy,
// not prompt syntax. Report collisions without rewriting the author's words.
export function comicWarnings(prompt: string, negative: string, characters: Recipe['characters']) {
  const tags = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .split(/[,\n，]/u)
        .map((v) => v.trim().replace(/^[\[\{]+|[\]\}]+$/g, ''))
        .filter(Boolean)
    )
  const [visual, dialogue] = prompt.split(/\bText\s*:(?!:)/i)
  const positive = tags(visual),
    undesired = tags(negative)
  const conflicts = new Set([...positive].filter((v) => undesired.has(v)))
  for (const c of characters) {
    const no = tags(c.negative)
    for (const v of tags(c.prompt)) if (no.has(v) || undesired.has(v)) conflicts.add(v)
  }
  const notes: string[] = []
  if (conflicts.size) notes.push('正负提示词重复 · ' + [...conflicts].slice(0, 8).join('、'))
  if ((positive.has('text') || positive.has('speech bubble') || !!dialogue) && positive.has('no text'))
    notes.push('画面要求文字，但质量标签包含 no text。可改用整页带字试稿，或将文字移入对白栏。')
  if (positive.has('comic') && undesired.has('multiple views'))
    notes.push('排除词 multiple views 可能限制整页多格构图。')
  return notes
}
const requiredName = name.trim().min(1)
export const storyboard = z.strictObject({
  base: rev,
  title: name,
  style: text.optional(),
  target: id.optional(),
  cast: z
    .array(role.extend({ name: requiredName, outfit: text.default(''), negative: text.default('') }))
    .max(maxCast)
    .default([]),
  panels: z
    .array(
      z.strictObject({
        title: name.optional(),
        prompt: text.trim().min(1),
        negative: text.optional(),
        actors: z
          .array(
            actor.omit({ cast: true }).extend({
              name: requiredName,
              pose: text.default(''),
              outfit: text.default(''),
              x: percent.default(50),
              y: percent.default(50)
            })
          )
          .max(maxCast)
          .optional(),
        lines: z
          .array(line.pick({ speaker: true, text: true }).extend({ speaker: name.default('') }))
          .max(maxLines)
          .optional()
      })
    )
    .min(1)
    .max(maxPanels)
})
export type Storyboard = z.infer<typeof storyboard>
// Only applied after author review. No agent-selectable media, IDs, seed,
// model, storage or execution options. Existing casts are never overwritten.
export function applyStoryboard(source: ComicBook, plan: Storyboard): ComicBook {
  const book = structuredClone(source)
  if (plan.target && (plan.panels.length !== 1 || plan.style !== undefined))
    throw Error('返修只提交目标格的内容，不改整页画风')
  if (!plan.target && book.pages.length >= maxPages) throw Error('漫画页数已达上限，请先整理页面')
  for (const c of plan.cast) {
    if (book.cast.some((item) => item.name.trim() === c.name)) throw Error('已有同名角色，请直接按名称引用')
    book.cast.push({ ...c, id: uid() })
  }
  const before = plan.target
    ? book.pages.flatMap((p) => p.panels).find((p) => p.id === plan.target)
    : undefined
  if (plan.target && !before) throw Error('返修的画格已不存在，请重新读稿')
  const panels = plan.panels.map((p) => {
    const result = before ?? newPanel()
    result.prompt = p.prompt
    if (p.title !== undefined) result.title = p.title
    if (p.negative !== undefined) result.negative = p.negative
    if (p.actors)
      result.actors = p.actors.map(({ name, ...rest }) => {
        const match = book.cast.filter((c) => c.name.trim() === name)
        if (match.length !== 1) throw Error('出场角色需对应唯一角色卡，请核对姓名')
        return { ...rest, cast: match[0].id }
      })
    if (p.lines)
      result.lines = p.lines.map((l, i) => {
        const old = result.lines[i]
        return old ? { ...old, ...l } : newLine(l.text, l.speaker, i)
      })
    return result
  })
  if (!before) book.pages.push({ ...newPage(panels), title: plan.title, style: plan.style ?? '' })
  return comicBook.parse(book)
}
