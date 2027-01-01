import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { id } from '../core/recipe.js'
import type { Library } from '../server/library.js'
import { liveMessage } from './request.js'

const input = z.strictObject({
  image: id.optional(),
  back: z.int().min(0).max(1000000).optional(),
  path: z.string().trim().min(1).max(1024)
})

function destination(cwd: string, path: string) {
  if (
    !isAbsolute(cwd) ||
    !/\.png$/i.test(path) ||
    /^(?:[\\/]{2}|[A-Za-z]:(?![\\/]))/.test(path) ||
    path.split(/[\\/]/).includes('..')
  )
    throw Error('请使用当前工作区内的 PNG 文件路径')
  const file = resolve(cwd, path.replaceAll('\\', sep))
  const parts = relative(cwd, file).split(sep)
  if (
    isAbsolute(relative(cwd, file)) ||
    parts.some(
      (p) =>
        !p ||
        /[<>:"|?*\x00-\x1f]|[. ]$/.test(p) ||
        /^(?:\.git|\.dsh|\.codex|\.agents)$/i.test(p) ||
        /^(?:aux|con|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(p)
    )
  )
    throw Error('请指定工作区内的普通 PNG 文件，不可越出工作区或写入控制目录')
  return parts.join(sep)
}

export function saveTool(ctx: Context, db: Library) {
  return defineTool({
    name: 'nai_save',
    description:
      '把当前会话中选定的成图原始 PNG（含生成元数据）原样保存到 DSH 当前工作区，供其他任务直接使用。按用户意图指定文件名及目录。image 用 nai_read versions 的固定 ID，或 back=0 最新、1 上一版、2 上上版。只新建，不覆盖，不重新生成或查库。返回相对路径。',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description: '工作区内的目标 PNG 路径，例如 assets/hero.png，可新建子目录'
      },
      image: { type: 'string', description: '锁定具体的成图 ID。与 back 二选一' },
      back: { type: 'integer', description: '成图倒序偏移，0 最新、1 上一版、2 上上版，不计算上传或超分' }
    },
    output: {
      schema: { type: 'string' },
      render(_, result) {
        return [{ type: 'text', text: result }]
      }
    },
    async execute(args, exec) {
      const session = exec.agent?.session
      if (!session || !(await liveMessage(exec))) throw Error('仅可在当前本机主对话中保存成图')
      const parsed = input.safeParse(args)
      if (!parsed.success || (args.image === undefined) === (args.back === undefined))
        throw Error('请指定有效的 PNG 路径，以及 image 或 back 中的一项')
      const { image, back, path } = parsed.data
      const pic = db.picture(session.id, image ?? db.resultId(session.id, back!))
      if (db.comics.ownsImage(pic.id) !== db.comics.active(session.id))
        throw Error('请在图片所属模式中保存原图')
      if (!pic.job || !['result', 'upscale'].includes(pic.kind)) throw Error('仅可保存当前会话生成的图片')
      const { signal } = exec
      const fs = ctx.fs
      if (typeof fs.writeBytes !== 'function') throw Error('当前宿主不支持写入原始 PNG，请在画台下载')
      const policy = ctx.get('sandboxPolicy')?.resolve({ session })
      if (policy?.mode === 'read-only' || (!policy && fs.sandboxMode !== undefined))
        throw Error('当前工作区没有写入权限，未保存图片')
      const cwd = policy?.workspaceRoot ?? ctx.get('workingDirectory')?.get(session) ?? session.header.cwd
      if (!cwd) throw Error('请在 DSH 选择工作区后保存成图')
      const file = destination(cwd, path)
      const root = await fs.resolve(cwd, { signal })
      const target = await fs.resolve(file, { cwd, signal })
      if (!fs.contains(root, target) || relative(fs.processPath(root), fs.processPath(target)) !== file)
        throw Error('不允许通过链接重定向保存路径，请使用工作区内的普通目录')
      if (await fs.lstat(file, { cwd }, signal)) throw Error('目标文件已存在，请另选文件名，不会覆盖')
      const data = db.bytes(session.id, pic.id)
      signal.throwIfAborted()
      try {
        await fs.writeBytes(target, data, { kind: 'createIfAbsent' }, signal, policy)
      } catch {
        signal.throwIfAborted()
        throw Error('保存 PNG 失败，请核对目录权限和重名文件，勿通过命令或查库绕过')
      }
      return JSON.stringify({
        image: pic.id,
        path: file.split(sep).join('/'),
        width: pic.width,
        height: pic.height,
        seed: pic.seed,
        bytes: data.length
      })
    }
  })
}
