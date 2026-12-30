import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Studio } from '../server/service.js'

// Authorization is a one-use capability, scoped to one image and one DSH session.
// A picture ID returned by nai_read never grants access to the corresponding pixels.
export function visionTool(ctx: Context, studio: Studio) {
  return defineTool({
    name: 'nai_look',
    description:
      '查看作者本轮通过画库明确分享的图片副本。只用本轮分享操作附带的 grant，不能用素材 ID，不能猜测或重用。没有授权时仅分析文字。',
    parameters: { grant: { type: 'string', required: true } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          image: { type: 'string', required: true },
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
      },
      render(_, value) {
        const { image, ...ref } = value
        return [
          { type: 'text', text: '作者分享的单张画面 · ' + image + ' · ' + ref.width + ' × ' + ref.height },
          { type: 'image', attachment: ref as ImageAttachmentRef }
        ]
      }
    },
    async execute({ grant }, exec) {
      const agent = exec.agent
      const route = agent?.session.requestHeader()?.config
      const provider = route?.provider ?? agent?.options.provider
      const model = route?.model ?? agent?.options.model
      if (!agent || provider === undefined || model === undefined) throw Error('未找到当前会话的模型')
      const active = await ctx.llm.resolveModelInfo(provider, model, exec.signal)
      if (!active.inputModalities?.includes('image'))
        throw Error('所选模型不支持图片，请切换视觉模型或只比较参数。')
      exec.signal.throwIfAborted()
      const { id, data } = studio.takeImage(agent.session.id, grant)
      const attachment = await ctx.attachments.saveImage({
        data,
        mediaType: 'image/png',
        name: 'novelai-preview.png'
      })
      const { attachmentId, mediaType, bytes, width, height } = attachment
      return { image: id, attachmentId: String(attachmentId), mediaType, bytes, width, height }
    }
  })
}
