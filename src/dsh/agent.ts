import type { Context } from '@deepseek-ai/cordis'
import { drawingFeedback, imageBlock, previewSchema } from './vision.js'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { diff, fieldNames, id, issues, lockedKeys, models, samplers, schedules } from '../core/recipe.js'
import type { Library } from '../server/library.js'
import { publicError, type Studio } from '../server/service.js'
import { canEditPrompt, liveDrawingRequest } from './request.js'

const read = z.strictObject({
  image: id.optional(),
  idea: id.optional(),
  compare: id.optional(),
  offset: z.int().min(0).max(1000000).optional(),
  snippets: z.boolean().optional()
})
export function readForAgent(db: Library, sid: string, args: unknown, includeLast = false) {
  const query = read.parse(args)
  const { draft, locks, rev } = db.desk(sid)
  function load(image: string) {
    const pic = db.picture(sid, image)
    const job = pic.job ? db.history(sid, 0, pic.job)[0] : null
    return {
      image: pic,
      recipe: job ? { ...job.recipe, seed: pic.seed ?? job.recipe.seed } : null,
      operation: job?.action,
      matchesDraft: job?.direct ? job.draftRev === rev : undefined
    }
  }
  const selected = query.image ? load(query.image) : undefined
  const last =
    includeLast && !selected && !query.idea && !query.compare && !query.offset
      ? db.latestDrawing(sid)
      : undefined
  const other = query.compare ? load(query.compare) : undefined
  const source = selected?.recipe ?? draft
  const idea = query.idea ? db.ideas(sid, query.idea)[0] : undefined
  if (query.idea && !idea) throw Error('未找到待审方案，可能已被处理')
  const recent = db.gallery(sid, query.offset).slice(0, 10)
  return {
    base: rev,
    draft,
    locked: [...lockedKeys(locks)],
    issues: issues(draft),
    ideas: db
      .ideas(sid)
      .map(({ id, title, base, after, before }) => ({ id, title, base, changed: diff(before, after) })),
    ...(idea ? { selectedIdea: { title: idea.title, reason: idea.reason, after: idea.after } } : {}),
    pictures: recent,
    ...(last ? { lastDrawing: load(last) } : {}),
    selected,
    other,
    ...(other?.recipe
      ? {
          comparison: diff(source, other.recipe).map((key) => ({
            key,
            field: fieldNames[key],
            first: source[key],
            second: other.recipe![key]
          }))
        }
      : {}),
    snippets: db.snippets(sid).map((s) => (query.snippets ? s : s.name)),
    capabilities: {
      models,
      samplers: Object.keys(samplers),
      schedules,
      dimensions: '64 的倍数，总像素不超过 3145728',
      rules:
        'V5 只用 karras。medium 仅 V5 Full，固定 EA 14 步，不使用自定义排除词或 rescale。V4.5 最多 6 个角色，不支持透明背景、light 质量、精确参考。V5 Curated 不重绘。重绘与精确参考互斥。'
    },
    note: 'draft 包含画台最新编辑，续改默认以它为准，避免用旧图覆盖。看图用 nai_look 查看最近或指定文生图，禁止从数据库或文件找图。上传图需作者分享。'
  }
}
const output = {
  schema: { type: 'string' as const },
  render: (_: unknown, value: string) => [{ type: 'text' as const, text: value }]
}
const string = { type: 'string' } as const
const numeric = { type: 'number' } as const
const integer = { type: 'integer' } as const
const boolean = { type: 'boolean' } as const
const nullableId = { oneOf: [string, { type: 'null' }] } as const
const nullableSeed = { oneOf: [integer, { type: 'null' }] } as const
const drawing = {
  title: string,
  prompt: string,
  negative: string,
  characters: {
    type: 'array',
    description: '提供完整角色列表。x/y 在 0 到 1 之间，左上为原点。name 为本地称呼。',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: string,
        prompt: { ...string, required: true },
        negative: string,
        x: numeric,
        y: numeric,
        enabled: boolean
      }
    }
  },
  useCoordinates: boolean,
  model: { ...string, enum: models },
  effort: { ...string, enum: ['high', 'medium'] },
  quality: { ...string, enum: ['none', 'standard', 'light'] },
  undesired: { ...string, enum: ['none', 'heavy', 'light', 'humanFocus', 'furryFocus'] },
  mode: { ...string, enum: ['anime', 'furry', 'background'] },
  autoText: boolean,
  transparent: boolean,
  width: integer,
  height: integer,
  steps: integer,
  guidance: numeric,
  rescale: numeric,
  seed: nullableSeed,
  sampler: { ...string, enum: Object.keys(samplers) },
  schedule: { ...string, enum: schedules }
} as const
const changes = {
  ...drawing,
  samples: integer,
  source: nullableId,
  mask: nullableId,
  strength: numeric,
  noise: numeric,
  extraNoiseSeed: nullableSeed,
  overlay: boolean,
  inpaintStrength: numeric,
  references: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      properties: {
        image: { ...string, required: true },
        type: { ...string, required: true, enum: ['character', 'style', 'character&style', 'costume'] },
        sameOutfit: boolean,
        strength: numeric
      }
    }
  }
} as const

export function agentTools(studio: Studio, vision: () => Context | undefined = () => undefined) {
  const db = studio.db
  async function run<T>(exec: ToolRunContext, operation: (sid: string) => T) {
    exec.signal.throwIfAborted()
    const sid = exec.agent?.session.id
    if (!sid) throw Error('请在 DSH 会话中使用 NovelAI')
    try {
      db.ensure(sid)
      return await operation(sid)
    } catch (e) {
      exec.signal.throwIfAborted()
      throw Error(publicError(e))
    }
  }
  return [
    defineTool({
      name: 'nai_read',
      description:
        '收到画面描述、配图、选方案或续改时先调用，读取本会话的 base、锁、方案和直出状态。direct.allowed 时绘图任务直接 nai_generate，无需口令和确认。draft 是画台当前可编辑的提示词和参数，含手动修改，默认用它续画。image 读指定图片参数，compare 对比，idea 读方案。要看实际画面用 nai_look，不要查数据库、文件或执行命令。',
      parameters: {
        image: string,
        compare: string,
        idea: string,
        offset: { ...integer, description: '图片起始位置，每次 10 张' },
        snippets: { ...boolean, description: '同时读取片段内容' }
      },
      output,
      async execute(args, exec) {
        return run(exec, async (sid) => {
          const direct = studio.directStatus(sid, await liveDrawingRequest(exec))
          return JSON.stringify({ direct, ...readForAgent(db, sid, args, direct.allowed) })
        })
      }
    }),
    defineTool({
      name: 'nai_propose',
      description:
        '用户要方案、比较备选，或暂不能直出但需要可编辑画稿时，基于 nai_read 的 base 提交 1 至 3 份修改。仅写未锁定的变更。不会出图或覆盖画稿。直出开启时不要用它作为生成前置步骤。',
      parameters: {
        base: { ...integer, required: true },
        variants: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              title: { ...string, required: true, description: '简短方案名' },
              reason: { ...string, required: true, description: '用中文说明可见的变化及取舍' },
              changes: { type: 'object', required: true, additionalProperties: false, properties: changes }
            }
          }
        }
      },
      output,
      async execute(args, exec) {
        return run(exec, (sid) => JSON.stringify(db.propose(sid, args)))
      }
    }),
    defineTool({
      name: 'nai_edit',
      description:
        '用户明确要求修改画台提示词而不出图时，用 nai_read 的最新 base 和完整字段更新当前画稿，保留历史版本。可修改 prompt、negative、characters、useCoordinates。不会出图。只要建议、看图或比较方案时不用。需要成图时只调用 nai_generate，它会自动同步画稿。',
      parameters: {
        base: { ...integer, required: true },
        changes: {
          type: 'object',
          required: true,
          additionalProperties: false,
          properties: {
            prompt: string,
            negative: string,
            characters: drawing.characters,
            useCoordinates: boolean
          }
        }
      },
      output,
      async execute(args, exec) {
        return run(exec, async (sid) => {
          if (!(await canEditPrompt(exec)))
            throw Error('仅在主对话明确要求修改提示词时可更新画稿。其他情况请提供建议或方案。')
          exec.signal.throwIfAborted()
          return JSON.stringify(db.editPrompt(sid, args))
        })
      }
    }),
    defineTool({
      name: 'nai_generate',
      description:
        '使用 NovelAI 在对话交付一张图，可能消耗额度。nai_read 返回 direct.allowed=true 且本轮意图是作画、选定方案或续改时直接调用一次。画面描述或“改成傍晚”即可，不先提案、不要求确认。纯讨论、只要文字或拒绝出图时不用。默认基于最新 draft 续改，仅明确指定历史配方时传 image，选方案传 idea。changes 仅填未锁定的变更，空白稿需英文 prompt。仅文生图，最多 1,048,576 像素、28 步。已有 previous 沿用回执，不重试。成功后同步画台，视觉模型随回执收到成图，检查实际画面再回答。缺图可用 nai_look，禁止查库、翻文件。仅 success 且有 image 时报告成功。',
      parameters: {
        base: { ...integer, required: true, description: 'nai_read 返回的当前画稿版本' },
        image: { ...string, description: '沿用本会话中指定文生图的参数和实际种子，与 idea 二选一' },
        idea: { ...string, description: '使用本会话当前版本的待选方案 ID，与 image 二选一' },
        changes: { type: 'object', additionalProperties: false, properties: drawing }
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            receipt: { type: 'string', required: true },
            preview: previewSchema
          }
        },
        render(_, { receipt, preview }) {
          return [{ type: 'text', text: receipt }, ...(preview ? [imageBlock(preview)] : [])]
        }
      },
      async execute(args, exec) {
        return run(exec, async (sid) => {
          const result = await studio.generateDirect(sid, args, exec.signal, () => liveDrawingRequest(exec))
          if (result.status !== 'success' || !result.image || result.reused)
            return { receipt: JSON.stringify(result) }
          const { vision: status, preview } = await drawingFeedback(vision(), studio, exec, result.image.id)
          const receipt = JSON.stringify({ ...result, vision: status })
          return preview ? { receipt, preview } : { receipt }
        })
      }
    })
  ]
}
