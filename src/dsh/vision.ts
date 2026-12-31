import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Studio } from '../server/service.js'

export const previewSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    attachmentId: { type: 'string', required: true },
    mediaType: {
      type: 'string',
      enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
      required: true
    },
    width: { type: 'integer', required: true },
    height: { type: 'integer', required: true },
    bytes: { type: 'integer', required: true }
  }
} as const

export const imageBlock = (attachment: Awaited<ReturnType<typeof attach>>) => ({
  type: 'image' as const,
  attachment: attachment as ImageAttachmentRef
})

async function supportsImages(ctx: Context, exec: ToolRunContext) {
  const agent = exec.agent
  const route = agent?.session.requestHeader?.()?.config
  const provider = route?.provider ?? agent?.options?.provider
  const model = route?.model ?? agent?.options?.model
  if (!agent || provider === undefined || model === undefined) throw Error('未找到当前会话的模型')
  const active = await ctx.llm.resolveModelInfo(provider, model, exec.signal)
  exec.signal.throwIfAborted()
  return !!active.inputModalities?.includes('image')
}

async function attach(ctx: Context, data: Buffer) {
  const { attachmentId, mediaType, bytes, width, height } = await ctx.attachments.saveImage({
    data,
    mediaType: 'image/png',
    name: 'novelai-preview.png'
  })
  return { attachmentId: String(attachmentId), mediaType, bytes, width, height }
}

// An unavailable vision route or attachment store must not turn a committed
// drawing into a failed (and potentially retried) generation.
export async function drawingFeedback(
  ctx: Context | undefined,
  studio: Studio,
  exec: ToolRunContext,
  image: string
) {
  if (
    !ctx ||
    !exec.agent ||
    exec.signal.aborted ||
    exec.host ||
    exec.parent ||
    exec.agent.session.header?.delegationDepth ||
    ['side', 'subagent'].includes(exec.agent.session.header?.origin ?? '')
  )
    return { vision: 'unavailable' }
  try {
    if (!(await supportsImages(ctx, exec))) return { vision: 'text-only' }
    const { data } = studio.drawingPreview(exec.agent.session.id, image)
    const preview = await attach(ctx, data)
    return { vision: 'attached', preview }
  } catch {
    return { vision: 'unavailable' }
  }
}

export function visionTool(ctx: Context, studio: Studio) {
  return defineTool({
    name: 'nai_look',
    description:
      '查看当前会话成图，检查画面、比较和继续修改。续改先核对目标版本画面。省略参数查看最近文生图，image 指定历史文生图 ID，或用 back 选择版本。nai_generate 已附图时直接看回执。上传图、参考图及其衍生图需作者本轮分享的 grant，仅可读取一次。不要到文件或数据库找图。',
    parameters: {
      image: { type: 'string', description: '本会话文生图 ID，与 grant 互斥' },
      back: { type: 'integer', description: '0 最新成图、1 上一版、2 上上版，与 image、grant 互斥' },
      grant: { type: 'string', description: '仅用于作者分享的单次图片预览' }
    },
    output: {
      schema: {
        ...previewSchema,
        properties: { ...previewSchema.properties, image: { type: 'string', required: true } }
      },
      render(_, value) {
        const { image, ...ref } = value
        return [
          { type: 'text', text: 'NovelAI 画面 · ' + image + ' · ' + ref.width + ' × ' + ref.height },
          imageBlock(ref)
        ]
      }
    },
    async execute({ grant, image, back }, exec) {
      const agent = exec.agent
      if (
        !agent ||
        exec.parent ||
        exec.host ||
        agent.session.header?.delegationDepth ||
        ['side', 'subagent'].includes(agent.session.header?.origin ?? '')
      )
        throw Error('请在当前主对话中查看图片')
      if (
        [grant, image, back].filter((v) => v !== undefined).length > 1 ||
        (back !== undefined && (!Number.isSafeInteger(back) || back < 0 || back > 1000000))
      )
        throw Error('请选择一张成图或一个分享预览')
      if (!(await supportsImages(ctx, exec)))
        throw Error('所选模型不支持图片，请切换视觉模型或只比较参数。不要从文件或数据库读取。')
      const sid = agent.session.id
      const { id, data } =
        grant !== undefined
          ? studio.takeImage(sid, grant)
          : studio.drawingPreview(sid, back !== undefined ? studio.db.resultId(sid, back) : image)
      return { image: id, ...(await attach(ctx, data)) }
    }
  })
}
