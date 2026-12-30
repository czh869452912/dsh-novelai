import { homedir } from 'node:os'
import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { principalOf, Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Library } from '../server/library.js'
import { Studio, publicError } from '../server/service.js'
import { agentTools } from './agent.js'
import { visionTool } from './vision.js'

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
    for (const tool of agentTools(studio)) ctx.tools.register(tool)
    ctx.inject(['attachments', 'llm'], (ctx) => ctx.tools.register(visionTool(ctx, studio)))
  })
}
