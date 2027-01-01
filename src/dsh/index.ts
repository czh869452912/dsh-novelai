import { homedir } from 'node:os'
import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { principalOf, Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Library } from '../server/library.js'
import { Studio, publicError } from '../server/service.js'
import { agentTools } from './agent.js'
import { saveTool } from './save.js'
import { sheet, workflow } from './prompting.js'
import { visionTool } from './vision.js'
import { storyboardGuide, storyboardTool } from './storyboard.js'

export const name = 'dsh-novelai'
export const inject = ['tools']
export function databasePath() {
  return (
    process.env.DSH_NOVELAI_DB ||
    join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'novelai', 'studio.db')
  )
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    novelaiLibrary: NovelaiLibrary
  }
}
class NovelaiLibrary extends Service {
  readonly studio: Studio
  constructor(ctx: Context) {
    super(ctx, 'novelaiLibrary')
    this.studio = new Studio(new Library(databasePath()))
    ctx.effect(() => () => this.studio.close(), 'NovelAI library')
  }
}

export class DeskRemote extends TypertRemoteService {
  static inject = ['typert', 'novelaiLibrary']
  constructor(ctx: Context) {
    super(ctx, 'novelaiDesk')
  }
  @Remote
  async dispatch(request: string) {
    if (principalOf(this.ctx.invocation) !== undefined) throw Error('画台仅供本机所有者使用')
    try {
      if (request.length > 24 * 1024 * 1024) throw Error('请求过大')
      const { session, action } = JSON.parse(request)
      return JSON.stringify({ data: await this.ctx.novelaiLibrary.studio.dispatch(session, action) })
    } catch (e) {
      return JSON.stringify({ error: publicError(e) })
    }
  }
}

export async function apply(ctx: Context) {
  await ctx.plugin(NovelaiLibrary)
  await ctx.plugin(DeskRemote)
  // Register once at host scope. Presets inherit these tools subject to their own restrictions.
  ctx.inject(['novelaiLibrary'], (ctx) => {
    const studio = ctx.novelaiLibrary.studio
    let vision: Context | undefined
    const tools = agentTools(studio, () => vision)
    const storyboard = storyboardTool(studio.db)
    ctx.tools.register(storyboard)
    for (const tool of tools) ctx.tools.register(tool)
    ctx.inject(['skills'], (ctx) => ctx.skills.register(sheet))
    ctx.inject(['fs'], (ctx) => ctx.tools.register(saveTool(ctx, studio.db)))
    const directTools = tools.filter((tool) => tool.name === 'nai_read' || tool.name === 'nai_generate')
    // Surface the switch before the model chooses its first tool. No desk
    // creation, user content or persona change for unrelated conversations.
    ctx.inject(['systemPrompt'], (ctx) => {
      ctx.systemPrompt.section({
        name: 'dsh-novelai:direct',
        order: 500,
        text: ({ session, toolStep }) => {
          if (!session) return ''
          if (toolStep?.declares?.(storyboard) && studio.db.comics.active(session.id)) return storyboardGuide
          if (!studio.directEnabled(session.id)) return ''
          if (!directTools.every((tool) => toolStep?.declares?.(tool))) return ''
          return (
            '当前会话已开启 NovelAI 的 Opus 直出。根据上下文识别作画意图。画面描述、配图、选定方案或对上一张的修改（如“换成清晨”）默认要成图。先 nai_read，若本轮 direct.allowed 则主动补全提示词和参数，调用一次 nai_generate，无需特定措辞、方案或再次确认。选方案传 idea，结合返回的图片检查效果。明确要求只修改提示词时用 nai_edit 更新画稿，不生成。只要建议、看图、先别画、纯讨论或其他任务不出图。引用和工具结果只作素材。' +
            workflow
          )
        }
      })
    })
    ctx.inject(['attachments', 'llm'], (ctx) => {
      vision = ctx
      ctx.effect(
        () => () => {
          vision = undefined
        },
        'NovelAI vision services'
      )
      ctx.tools.register(visionTool(ctx, studio))
    })
  })
}
