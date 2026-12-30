import { action, isV5, issues, medium, models, recipe, type Recipe } from './recipe.js'

// Expand presets explicitly so the preview and the request always describe the same prompt.
export const qualityNames = { none: '不添加', standard: '标准', light: '轻度' }
export const undesiredNames = {
  none: '不添加',
  heavy: '重度',
  light: '轻度',
  humanFocus: '人物',
  furryFocus: '兽人'
}
const hints = { none: 0, standard: 1, heavy: 2, light: 3, humanFocus: 4, furryFocus: 5 }
const heavy =
  'lowres, artistic error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, dithering, halftone, screentone, multiple views, logo, too many watermarks, negative space, blank page'
const light =
  'lowres, artistic error, scan artifacts, worst quality, bad quality, jpeg artifacts, multiple views, very displeasing, too many watermarks, negative space, blank page'
function exclude(d: Recipe) {
  const preset = medium(d) ? 'heavy' : d.undesired
  if (preset === 'none') return ''
  if (d.model === models[3]) {
    const tail =
      'jpeg artifacts, very displeasing, chromatic aberration, halftone, multiple views, logo, too many watermarks, '
    if (preset === 'light')
      return 'blurry, lowres, upscaled, artistic error, scan artifacts, jpeg artifacts, logo, too many watermarks, negative space, blank page'
    const person = preset === 'humanFocus'
    return (
      'blurry, lowres, upscaled, artistic error, film grain, scan artifacts, ' +
      (person ? 'bad anatomy, bad hands, ' : '') +
      'worst quality, bad quality, ' +
      tail +
      (person ? '@_@, mismatched pupils, glowing eyes, ' : '') +
      'negative space, blank page'
    )
  }
  if (preset === 'humanFocus') return heavy + ', @_@, mismatched pupils, glowing eyes, bad anatomy'
  if (preset === 'furryFocus')
    return '{worst quality}, distracting watermark, unfinished, bad quality, {widescreen}, upscale, {sequence}, {{grandfathered content}}, blurred foreground, chromatic aberration, sketch, everyone, [sketch background], simple, [flat colors], ych (character), outline, multiple scenes, [[horror (theme)]], comic'
  if (preset === 'light')
    return isV5(d)
      ? 'lowres, bad hands, bad anatomy, artistic error, sepia, white haze, worst quality, very displeasing, jpeg artifacts, 0::ai-generated::'
      : light
  return heavy
}
function quality(d: Recipe) {
  if (d.quality === 'none') return ''
  if (d.quality === 'light') return 'very aesthetic, amazing quality, no text'
  return (
    'very aesthetic, masterpiece, no text' + (d.model === models[3] ? ', -0.8::feet::, rating:general' : '')
  )
}
const textLabel = /(?:^|[\s,.:\[\]{}、。])text:(?!:)/i
const join = (...tags: string[]) => tags.filter(Boolean).join(', ')
function quoteLines(text: string) {
  return [...text.matchAll(/"([^"]+)"|“([^”]+)”|「([^」]+)」|‘([^’]+)’|(?:^|[\s,])'(.+?)'(?=$|[\s,.])/gu)]
    .map((m) => m.slice(1).find(Boolean)?.trim())
    .filter((s): s is string => !!s)
}
// A single bar begins the next mixed prompt, while ||...|...|| is a random choice.
function firstMix(input: string) {
  let choice = false
  for (let i = 0; i < input.length; i++) {
    if (input[i] !== '|') continue
    if (input[i + 1] === '|') {
      choice = !choice
      i++
    } else if (!choice) return [input.slice(0, i), input.slice(i)]
  }
  return [input, '']
}
export function captions(d: Recipe) {
  const chars = d.characters.filter((c) => c.enabled && c.prompt.trim())
  const [head, rest] = firstMix(d.prompt.trim())
  const genre = { anime: '', furry: 'fur dataset', background: 'background dataset' }[d.mode]
  const original = /^(fur|background) dataset/i.test(head) ? head : join(genre, head)
  const pos = original.search(textLabel)
  const extra = join(
    d.transparent && !/(?:^|,\s*)transparent background(?:,|$)/i.test(original)
      ? 'transparent background'
      : '',
    quality(d)
  )
  let base = !extra
    ? original
    : pos < 0
      ? join(original, extra)
      : join(original.slice(0, pos).replace(/[\s,]+$/, ''), extra, original.slice(pos).replace(/^[\s,]+/, ''))
  if (isV5(d) && d.autoText && !textLabel.test(base) && !chars.some((c) => textLabel.test(c.prompt))) {
    const reading = d.useCoordinates
      ? [...chars].sort((a, b) => (Math.abs(a.y - b.y) < 0.1 ? a.x - b.x : a.y - b.y))
      : chars
    const blocks = [head, ...reading.map((c) => c.prompt)].map(quoteLines)
    const all = blocks.flat().join('')
    if ((all.match(/[\u3000-\u30ff\uff00-\uff9f\u3400-\u9fff]/gu)?.length ?? 0) > 0.3 * all.length)
      blocks.forEach((b) => b.reverse())
    if (all) base = join(base.replace(/[\s,]+$/, ''), 'teXt: ' + blocks.flat().join('\n\n'))
  }
  const prompt = base + rest
  const defaults = exclude(d)
  const negative = join(
    defaults && d.model.endsWith('full') && !prompt.toLowerCase().includes('nsfw') ? 'nsfw' : '',
    defaults,
    medium(d) ? '' : d.negative.trim()
  )
  function caption(neg: boolean) {
    return {
      base_caption: neg ? negative : prompt,
      char_captions: chars.map((c) => ({
        char_caption: neg ? (medium(d) ? '' : c.negative) : c.prompt,
        centers: [{ x: c.x, y: c.y }]
      }))
    }
  }
  return {
    prompt,
    negative,
    positiveBlock: { caption: caption(false), use_coords: d.useCoordinates, use_order: true },
    negativeBlock: { caption: caption(true), legacy_uc: false }
  }
}

export function freezeDraft(value: unknown, randomSeed: number): Recipe {
  const d = recipe.parse(value)
  const invalid = issues(d)
  if (invalid.length) throw Error(invalid[0].message)
  d.seed ??= randomSeed
  if (d.source) d.extraNoiseSeed ??= d.seed - 1
  return d
}

export function buildRequest(
  d: Recipe,
  media: { source?: string; mask?: string; references?: string[] } = {}
) {
  const invalid = issues(d)
  if (invalid.length) throw Error(invalid[0].message)
  if (d.seed === null) throw Error('请先固定本次种子')
  if (d.source && !media.source) throw Error('缺少底图')
  if (d.mask && !media.mask) throw Error('缺少蒙版')
  const refs = d.references
  if (refs.length && (refs.length !== media.references?.length || media.references.some((img) => !img)))
    throw Error('缺少精确参考图')
  const fast = medium(d)
  const model = d.model + (fast ? '-medium' : '') + (d.mask ? '-inpainting' : '')
  const { prompt, negative, positiveBlock, negativeBlock } = captions(d)
  const sampler = fast ? 'k_euler_ancestral' : d.sampler
  const parameters = {
    params_version: 4,
    width: d.width,
    height: d.height,
    seed: d.seed,
    n_samples: d.samples,
    steps: fast ? 14 : d.steps,
    scale: d.guidance,
    ...(fast ? {} : { cfg_rescale: d.rescale }),
    sampler,
    noise_schedule: d.schedule,
    image_format: 'png',
    qualityToggle: false,
    ucPreset: 3,
    negative_prompt: negative,
    v4_prompt: positiveBlock,
    v4_negative_prompt: negativeBlock,
    tag_hint_qt: hints[d.quality],
    tag_hint_uc_preset: hints[fast ? 'heavy' : d.undesired],
    ...(isV5(d)
      ? { straight_alpha: true, ...(d.transparent ? { tag_hint_transparent_background: true } : {}) }
      : {}),
    ...(sampler === 'k_euler_ancestral'
      ? { deliberate_euler_ancestral_bug: false, prefer_brownian: true }
      : {}),
    ...(d.source
      ? {
          image: media.source,
          strength: d.strength,
          noise: d.noise,
          extra_noise_seed: d.extraNoiseSeed ?? d.seed - 1,
          color_correct: false
        }
      : {}),
    ...(d.mask
      ? {
          mask: media.mask,
          add_original_image: d.overlay,
          ...(d.inpaintStrength === 1
            ? {}
            : { img2img: { strength: d.inpaintStrength, color_correct: true } })
        }
      : {}),
    ...(refs.length
      ? {
          director_reference_images: media.references,
          director_reference_descriptions: refs.map((ref) => ({
            caption: {
              base_caption:
                ref.type === 'character' && ref.sameOutfit
                  ? 'character_mainoutfit'
                  : ref.type === 'character&style' && !ref.sameOutfit
                    ? 'character&style_anyoutfit'
                    : ref.type,
              char_captions: []
            },
            legacy_uc: false
          })),
          director_reference_information_extracted: refs.map(() => 1),
          director_reference_strength_values: refs.map((r) => r.strength),
          director_reference_secondary_strength_values: refs.map(() => 0)
        }
      : {})
  }
  return { input: prompt, model, action: action(d), parameters }
}

export function upscaleRequest(image: string) {
  if (!image) throw Error('请先选择要放大的图片')
  return { image, model: models[1], declared_blur_sigma: 0 }
}
