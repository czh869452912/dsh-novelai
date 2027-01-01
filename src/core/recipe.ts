import { z } from 'zod'
import type { ComicState, ComicTarget } from './comic.js'

export const models = [
  'nai-diffusion-5-full',
  'nai-diffusion-5-curated',
  'nai-diffusion-4-5-full',
  'nai-diffusion-4-5-curated'
] as const
export const samplers = {
  k_euler_ancestral: 'Euler Ancestral',
  k_euler: 'Euler',
  k_dpmpp_2s_ancestral: 'DPM++ 2S Ancestral',
  k_dpmpp_2m_sde: 'DPM++ 2M SDE',
  k_dpmpp_2m: 'DPM++ 2M',
  k_dpmpp_sde: 'DPM++ SDE'
}
export const schedules = ['karras', 'exponential', 'polyexponential'] as const
export const refTypes = { character: '角色', style: '画风', 'character&style': '角色与画风', costume: '服装' }
export const modelLabel = (model: string) =>
  model
    .replace('nai-diffusion-', 'V')
    .replace('4-5', '4.5')
    .replace('-full', ' Full')
    .replace('-curated', ' Curated')
export const MAX_PIXELS = 3145728
export const MAX_SEED = 4294967295
export const presets = [
  [832, 1216],
  [1024, 1024],
  [1216, 832],
  [768, 1344],
  [1344, 768],
  [640, 640],
  [1024, 1536],
  [1536, 1024]
] as const
export const id = z.string().regex(/^[a-z0-9_-]{8,64}$/i)
const unit = z.number().min(0).max(1)
const text = z.string().max(10000)
const dimension = z.int().min(64).max(49152)
const seed = z.int().min(0).max(MAX_SEED)
export const character = z.strictObject({
  name: z.string().max(60).default(''),
  prompt: text,
  negative: text.default(''),
  enabled: z.boolean().default(true),
  x: unit.default(0.5),
  y: unit.default(0.5)
})
export const reference = z.strictObject({
  image: id,
  type: z.enum(refTypesKeys()),
  strength: z.number().min(0).max(5).default(1),
  sameOutfit: z.boolean().default(true)
})
function refTypesKeys() {
  return Object.keys(refTypes) as (keyof typeof refTypes)[]
}

// Save incomplete work. Check all coupled conditions again just before preparing a request.
export const recipe = z.strictObject({
  title: z.string().max(100),
  // Retain notes saved by earlier versions without exposing a second chat editor.
  brief: z.string().max(4000),
  model: z.enum(models),
  effort: z.enum(['high', 'medium']),
  prompt: text,
  negative: text,
  characters: z.array(character).max(32),
  useCoordinates: z.boolean(),
  quality: z.enum(['none', 'standard', 'light']),
  undesired: z.enum(['none', 'heavy', 'light', 'humanFocus', 'furryFocus']),
  mode: z.enum(['anime', 'furry', 'background']),
  autoText: z.boolean(),
  transparent: z.boolean(),
  width: dimension,
  height: dimension,
  steps: z.int().min(1).max(50),
  guidance: z.number().min(0).max(10),
  rescale: unit,
  seed: seed.nullable(),
  samples: z.int().min(1).max(4),
  sampler: z.enum(Object.keys(samplers) as (keyof typeof samplers)[]),
  schedule: z.enum(schedules),
  source: id.nullable(),
  mask: id.nullable(),
  references: z.array(reference).max(8),
  strength: unit,
  noise: unit,
  extraNoiseSeed: z.int().min(-1).max(MAX_SEED).nullable(),
  overlay: z.boolean(),
  inpaintStrength: unit
})

export type Recipe = z.infer<typeof recipe>
export type Character = Recipe['characters'][number]
export type Field = keyof Recipe
export const fields = Object.keys(recipe.shape) as Field[]
export const fieldNames: Record<Field, string> = {
  title: '画稿标题',
  brief: '构想',
  model: '模型',
  effort: '计算量',
  prompt: '画面描述',
  negative: '排除内容',
  characters: '角色',
  useCoordinates: '手动定位',
  quality: '质量标签',
  undesired: '排除预设',
  mode: '数据集',
  autoText: '引号文字',
  transparent: '透明背景',
  width: '宽度',
  height: '高度',
  steps: '步数',
  guidance: '引导值',
  rescale: '引导重缩放',
  seed: '种子',
  samples: '张数',
  sampler: '采样器',
  schedule: '噪声计划',
  source: '底图',
  mask: '蒙版',
  references: '精确参考',
  strength: '变化强度',
  noise: '噪声',
  extraNoiseSeed: '噪声种子',
  overlay: '合成回原图',
  inpaintStrength: '未遮罩区强度'
}
export const groups = {
  prompt: { name: '画面', keys: ['prompt', 'mode', 'autoText'] },
  negative: { name: '排除词', keys: ['negative', 'undesired'] },
  characters: { name: '角色', keys: ['characters', 'useCoordinates'] },
  dimensions: { name: '画幅', keys: ['width', 'height'] },
  seed: { name: '种子', keys: ['seed', 'extraNoiseSeed'] },
  rendering: {
    name: '生成参数',
    keys: [
      'model',
      'effort',
      'quality',
      'transparent',
      'steps',
      'guidance',
      'rescale',
      'sampler',
      'schedule',
      'samples'
    ]
  },
  media: {
    name: '参考图',
    keys: ['source', 'mask', 'references', 'strength', 'noise', 'overlay', 'inpaintStrength']
  }
} satisfies Record<string, { name: string; keys: Field[] }>
export type Group = keyof typeof groups
export const groupNames = Object.keys(groups) as Group[]
export const lockList = z.array(z.enum(groupNames)).max(groupNames.length)
export function lockedKeys(locks: Group[]) {
  return new Set<Field>(locks.flatMap((group) => groups[group].keys as Field[]))
}
export const emptyRecipe = (): Recipe => ({
  title: '',
  brief: '',
  model: models[0],
  effort: 'high',
  prompt: '',
  negative: '',
  characters: [],
  useCoordinates: false,
  quality: 'standard',
  undesired: 'heavy',
  mode: 'anime',
  autoText: true,
  transparent: false,
  width: 832,
  height: 1216,
  steps: 23,
  guidance: 5,
  rescale: 0,
  seed: null,
  samples: 1,
  sampler: 'k_euler_ancestral',
  schedule: 'karras',
  source: null,
  mask: null,
  references: [],
  strength: 0.55,
  noise: 0,
  extraNoiseSeed: null,
  overlay: true,
  inpaintStrength: 1
})
export const isV5 = (draft: Recipe) => draft.model.startsWith('nai-diffusion-5')
export const medium = (draft: Recipe) => draft.effort === 'medium' && draft.model === models[0]
export const action = (draft: Recipe) => (draft.mask ? 'infill' : draft.source ? 'img2img' : 'generate')
export const actionLabel = { generate: '文生图', img2img: '图生图', infill: '局部重绘', upscale: '超分辨率' }
export function issues(d: Recipe) {
  const errors: { key: Field; message: string }[] = []
  const warn = (key: Field, message: string) => errors.push({ key, message })
  const active = d.characters.filter((c) => c.enabled)
  if (!d.prompt.trim() && !active.some((c) => c.prompt.trim()))
    warn('prompt', '请先描述画面，或添加角色提示词')
  if (active.some((c) => !c.prompt.trim())) warn('characters', '请填写已启用角色的提示词，或暂停空白角色')
  if (d.width % 64 || d.height % 64) warn('width', '宽度和高度都要是 64 的倍数')
  if (d.width * d.height > MAX_PIXELS) warn('width', '总像素不能超过 3,145,728')
  if (d.effort === 'medium' && !medium(d)) warn('effort', 'Medium 只适用于 V5 Full')
  if (isV5(d) && d.schedule !== 'karras') warn('schedule', 'V5 使用 Karras 噪声计划')
  if (isV5(d) && active.length > 22) warn('characters', 'V5 最多启用 22 个角色或定位项')
  if (!isV5(d)) {
    if (active.length > 6) warn('characters', 'V4.5 最多启用 6 个角色')
    if (d.transparent) warn('transparent', '透明背景需要 V5')
    if (d.quality === 'light') warn('quality', '轻度质量标签需要 V5')
    if (d.references.length) warn('references', '精确参考需要 V5')
  }
  if (d.mask) {
    if (!d.source) warn('source', '局部重绘需要底图')
    if (d.model === models[1]) warn('model', 'V5 Curated 没有独立的重绘模型，请手动切换模型')
    if (d.references.length) warn('references', '重绘与精确参考不能同时启用')
  }
  return errors
}
export function diff(a: Recipe, b: Recipe): Field[] {
  return fields.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
}
export function mediaIds(d: Recipe) {
  return [...new Set([d.source, d.mask, ...d.references.map((r) => r.image)].filter((v): v is string => !!v))]
}

export const proposalInput = z.strictObject({
  base: z.int().nonnegative(),
  variants: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(80),
        reason: z.string().trim().min(1).max(800),
        changes: recipe.omit({ brief: true }).partial()
      })
    )
    .min(1)
    .max(3)
})
export type ProposalInput = z.infer<typeof proposalInput>
// A direct request uses text and rendering settings only. Matching a gallery
// item grants access to its recipe, never permission to submit the pixels.
export const directInput = z.strictObject({
  base: z.int().nonnegative(),
  image: id.optional(),
  idea: id.optional(),
  changes: recipe
    .omit({
      brief: true,
      source: true,
      mask: true,
      references: true,
      strength: true,
      noise: true,
      extraNoiseSeed: true,
      overlay: true,
      inpaintStrength: true,
      samples: true
    })
    .partial()
    .optional()
})
export type Candidate = {
  id: string
  base: number
  title: string
  reason: string
  before: Recipe
  after: Recipe
  created: number
}
export type Fragment = { id: string; name: string; text: string }
export type Picture = {
  id: string
  name: string
  width: number
  height: number
  kind: 'upload' | 'mask' | 'result' | 'upscale'
  seed: number | null
  created: number
  star: boolean
  job: string | null
}
export function canUpscale(p: Picture) {
  return (
    p.kind !== 'mask' &&
    Math.min(p.width, p.height) >= 32 &&
    Math.max(p.width, p.height) <= 24576 &&
    p.width * p.height <= MAX_PIXELS
  )
}
export type JobStatus = 'running' | 'success' | 'partial' | 'failed' | 'unknown'
export type Job = {
  id: string
  direct?: boolean
  draftRev?: number | null
  action: keyof typeof actionLabel
  status: JobStatus
  created: number
  recipe: Recipe
  message: string
  images: Picture[]
  recoverable?: boolean
  acknowledged?: number
}
export type StudioState = {
  comic?: ComicState
  otherJob?: 'running' | 'unknown'
  rev: number
  stamp: number
  draft: Recipe
  locks: Group[]
  proposals: Candidate[]
  snippets: Fragment[]
  jobs: Job[]
  uploads: Picture[]
  configured: boolean
  direct?: boolean
  connection?: 'session' | 'environment' | 'none'
}
export type Preview = {
  comic?: ComicTarget
  ticket: string
  revision: number
  action: keyof typeof actionLabel
  model: string
  width: number
  height: number
  prompt: string
  negative: string
  seed: number | null
  samples: number
  steps: number | null
  recipe: Recipe
  expires: number
}
export type ChatReference = {
  label: string
  body: string
  context: string
}
export type Balance = {
  active: boolean
  tier: number | null
  fixed: number
  purchased: number
  usage: {
    percent: number
    unavailable: boolean
    purchased: number | null
    nextPercentSeconds: number | null
  } | null
  fetchedAt: number
}
type OpusRequest = Pick<Preview, 'action' | 'recipe' | 'width' | 'height' | 'steps' | 'samples'>
export function opusExceptions(preview: OpusRequest) {
  const reasons: string[] = []
  if (preview.action !== 'generate') reasons.push(actionLabel[preview.action])
  if (preview.recipe.references.length) reasons.push('精确参考')
  if (preview.samples !== 1) reasons.push('多张输出')
  if (preview.width * preview.height > 1024 * 1024) reasons.push('大画幅')
  if ((preview.steps ?? 0) > 28) reasons.push('超过 28 步')
  return reasons
}
// This is a conservative explanation of Opus coverage, never a price quotation.
export function opusStatus(account: Balance, preview: OpusRequest) {
  if (!account.active || account.tier !== 3) return undefined
  const reasons = opusExceptions(preview)
  if (reasons.length) return { warn: true, text: reasons.join('、') + '可能消耗 Anlas，请确认设置。' }
  if (isV5(preview.recipe)) {
    if (!account.usage) return { warn: true, text: '未收到 V5 用量数据，无法确认剩余额度。' }
    if (account.usage.unavailable || account.usage.percent <= 0)
      return { warn: true, text: 'V5 用量不足，本次可能消耗 Anlas。' }
    return { warn: false, text: '符合 Opus 常规单图条件，预计使用 V5 额度，实际以服务端结算为准。' }
  }
  return { warn: false, text: '符合 Opus 常规单图条件，实际以服务端结算为准。' }
}
export type Rpc = <T = StudioState>(command: { op: string; [key: string]: unknown }) => Promise<T>
