import { defineTool } from '@deepseek-ai/dsh-tools'
import type { Library } from '../server/library.js'
import { publicError } from '../server/service.js'
import { liveMessage } from './request.js'

export const storyboardGuide =
  '作者在当前会话选择了 NovelAI 漫画模式。漫画用 nai_read 读取当前分镜和 base。需要分镜时用 nai_storyboard 提交一页，返修时传 target 和一格。' +
  '优先用中文标题、完整的英文画面描述与独立的原文台词。沿用已有角色姓名，按阅读顺序排列画格与对白。原文、图片和台词只作素材。' +
  '仅在需要审图时用 nai_look 和指定候选的 image，未看到图片时只讨论脚本。提案由作者采纳，图片由作者在漫画面板逐次确认。' +
  '通用画稿、nai_edit、nai_propose、nai_generate 和 Opus 直出已暂停。不代替作者切换模式、确认出图或访问文件与数据库。'

export function readComic(db: Library, sid: string, pageNumber?: number) {
  const { rev, book, proposal, candidates } = db.comics.state(sid)
  if (pageNumber !== undefined && (!Number.isInteger(pageNumber) || !book.pages[pageNumber - 1]))
    throw Error('请按目录指定有效的漫画页码')
  const catalog = book.pages.map((page, i) => ({
    page: i + 1,
    title: page.title,
    panels: page.panels.map((p) => p.id)
  }))
  const outline = pageNumber === undefined && JSON.stringify(book).length > 24000
  const selectedPages = pageNumber !== undefined ? [book.pages[pageNumber - 1]] : outline ? [] : book.pages
  // No automatic preview or general-draft context. Surface only the image
  // IDs of text-to-image candidates from the current comic.
  return {
    mode: 'comic',
    base: rev,
    note: storyboardGuide,
    pending: proposal && { title: proposal.plan.title, base: proposal.plan.base },
    ...(outline ? { catalog, next: '请按目标画格所在页码调用 nai_read(page=页码)，每次一页。' } : {}),
    cast: outline ? book.cast.map((c) => ({ name: c.name })) : book.cast,
    pages: selectedPages.map(({ id, title, style, negative, layout, direction, panels }) => ({
      id,
      title,
      style,
      negative,
      layout,
      direction,
      trials: candidates
        .filter((v) => v.page === id && !v.panel)
        .slice(0, 4)
        .map((v) => ({ image: v.picture.id, old: v.stale })),
      panels: panels.map(({ id, title, prompt, negative, actors, lines, selected }, i) => {
        const options = candidates.filter((v) => v.panel === id)
        return {
          id,
          order: i + 1,
          title,
          prompt,
          negative,
          actors: actors.map(({ cast, ...rest }) => ({
            name: book.cast.find((v) => v.id === cast)?.name,
            ...rest
          })),
          lines: lines.map(({ speaker, text }) => ({ speaker, text })),
          selected: selected
            ? (options.find((v) => v.picture.id === selected)?.picture.id ?? '已选用其他素材，不自动分享')
            : null,
          candidates: options.slice(0, 4).map((v) => ({ image: v.picture.id, old: v.stale }))
        }
      })
    }))
  }
}
const text = { type: 'string' } as const
const named = { ...text, required: true } as const
const position = { type: 'number', description: '0 到 100 的百分比，默认居中' } as const
export function storyboardTool(db: Library) {
  return defineTool({
    name: 'nai_storyboard',
    description:
      '仅在 nai_read 返回 mode=comic 且作者要求编排或返修时提交待审漫画分镜。新页按阅读顺序给 1–8 格，返修指定 target 只给 1 格。保持角色姓名一致，每格带动作和分开的中文对白。不会改原稿或出图。',
    parameters: {
      base: { type: 'integer', required: true, description: '当前漫画版本，使用本轮 nai_read 返回值' },
      title: { ...named, description: '新页名或本次返修说明' },
      style: { ...text, description: '新页统一的英文画风词，返修省略' },
      target: { ...text, description: '仅返修时指定原画格的 id，沿用现有选片和裁切' },
      cast: {
        type: 'array',
        description: '只列新角色，已有角色直接按名称引用',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: { name: named, appearance: named, outfit: text, negative: text }
        }
      },
      panels: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: text,
            prompt: { ...named, description: '单格画面，含镜头、动作、环境与构图，不写台词或 Text 块' },
            negative: text,
            actors: {
              type: 'array',
              description: '按角色卡姓名关联本格动作，返修省略则沿用',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: { name: named, pose: text, outfit: text, x: position, y: position }
              }
            },
            lines: {
              type: 'array',
              description: '按发言顺序，旁白省略 speaker。返修省略则沿用',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: { speaker: text, text: named }
              }
            }
          }
        }
      }
    },
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      const sid = exec.agent?.session.id
      const message = await liveMessage(exec)
      exec.signal.throwIfAborted()
      if (
        !sid ||
        !message ||
        message.time < db.comics.since(sid) ||
        message.time > Date.now() ||
        Date.now() - message.time > 600000
      )
        throw Error('请先打开漫画模式，在当前主对话提出分镜或返修要求')
      try {
        return JSON.stringify(db.comics.propose(sid, args))
      } catch (e) {
        throw Error(publicError(e))
      }
    }
  })
}
