import { readFileSync } from 'node:fs'
import type {} from '@deepseek-ai/dsh-skill'
import { isV5, medium, type Recipe } from '../core/recipe.js'

// The plugin ships one self-contained skill. DSH and the inline fallback use
// exactly the same body, even in presets without a skill loading tool.
function sheetSkill() {
  const raw = readFileSync(new URL('../../skills/novelai-reference-sheet/SKILL.md', import.meta.url), 'utf8')
  const parts = /^---\r?\nname: ([a-z0-9-]+)\r?\ndescription: ([^\r\n]+)\r?\n---\r?\n([\s\S]+)/.exec(raw)
  if (!parts) throw Error('参考图技能格式有误')
  const [, name, description, body] = parts
  return { name, description, content: body.trim(), source: 'bundled', provider: 'dsh-novelai' }
}
export const sheet = sheetSkill()

export const workflow =
  '绘图先 nai_read。迭代先看本轮所附的目标成图，核对画面与要求的差距，再以最新 draft 为准改动，别只读提示词。缺图用 nai_look，纯文本模型说明限制。历史版从 versions 选 ID，只有要恢复其配方才向 nai_generate 传 image。需要核实标签用 nai_tags。多视图、表情表、装备拆解用 novelai-reference-sheet 技能或 nai_read 的 sheet。选用已有成图时用 nai_save 将指定 image 原图保存到工作区，不重新生成，禁止查库、翻文件或用命令取图。'

// Condense the official Basics, Tags, Multiple Characters, Guidance and
// Effort guides into decisions relevant to the current model and draft.
export function promptGuide(d: Recipe) {
  const v5 = isV5(d)
  return [
    v5
      ? 'V5 先放主体和构图等核心概念，用少量准确标签固定类别、视角和画风，再用自然语言写清相对位置、动作和光影。例：wide shot, lighthouse, dusk. A small boat passes to the left of the lighthouse. Its beam cuts across the fog. 可按语境用中文等支持的语言。'
      : 'V4.5 优先清晰的英文标签，核心主体、构图放在前半段，动作和关系用短句补强。',
    '只保留影响画面的细节。用 nai_tags 核对不确定的短标签，别整串照抄。避免堆同义词。忽略重点时再局部用 {tag} 增强、[tag] 减弱，别先拉高引导。' +
      (d.quality === 'none'
        ? ''
        : '已加质量预设，不重复写质量词。需要文字时注意预设中的 no text，检查 autoText。'),
    '多人时在主提示写数量、场景、镜头和光线。各项单独写 girl、boy 或 other 与外观、动作，不重复人数。互动可用 source#hug 与 target#hug。' +
      (v5 ? '最多 22 项。物品、同一角色的不同视角也能分别定位。' : '最多 6 项，位置按 5×5 网格。') +
      'useCoordinates=true 时 x/y 是从左上角起的中心比例。常规场景按画面顺序排列，用短句补足方位。多视图遵照技能中的顺序。name 不参与成像。多视图参考页优先 V5 High + undesired=light，重度预设会排除 multiple views。',
    medium(d)
      ? 'Medium 固定 Euler Ancestral 14 步，不发送自定义排除词和 rescale，可用负权重如 -2::hat:: 排除特定内容。'
      : '排除词针对看见的干扰，特征串位用对应角色的 negative。引导通常从 5–6 起，过锐、过饱和时先降低。先定构图再考虑增加步数。'
  ]
}
