import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { DrawRequest } from '../server/library.js'

// An enabled session still needs a fresh, explicit imperative. Keep this
// intentionally narrower than all possible ways to talk about a picture.
const prefix = /^(?:(?:请|麻烦|现在|帮我|给我|为我|替我|用\s*novelai|直接|再|继续)\s*){0,8}/iu
const command =
  /^(?:(?:画|绘制|生成|出|来|重画|创作)\s*[一1]\s*[张幅]|画一?个|生成(?:图片|插画)|(?:出图|生图|直出)(?=$|[\s，。！、,.:：!]))/u
const variant = /^按(?:这个|这份|当前|上次|第[一二三123][个份]?)(?:方案|画稿|草稿)?(?:直接)?出图/u
const ending = /[，。,！!]\s*(?:请|帮我)?(?:直接出图|再(?:画|来)一张)[。！!]*$/u
const english =
  /^(?:please\s+)?(?:draw|paint|illustrate|(?:render|generate) (?:an? |one )?(?:image|picture|illustration))\b/iu
// General conversations also contain spreadsheet, diagram and programming requests.
const otherTask =
  /^(?:(?:生成|来|出|画|绘制)\s*(?:[一1]?张|一?个)\s*[^，。！？\n]{0,18}(?:表格|工作表|数据表|统计表|报表|清单|流程图|时序图|架构图|思维导图|幻灯片|电子表格|excel|mermaid|ppt)|(?:please\s+)?(?:draw|illustrate)\s+(?:(?:an?|the)\s+)?(?:conclusions?|comparisons?|parallels?|tables?|flowcharts?|diagrams?|graphs?|charts?|examples?)\b)/iu
const hold =
  /(?:不要|别|不用|不必|禁止|不|无需|停止|取消|等我|稍后|暂缓|避免)[^，。\n]{0,8}(?:画图|画了|画(?=$|[\s，,。！!])|生成|出图|生图|直出|提交|调用|执行)|(?:等|需|待|先|让我|人工)[^，。\n]{0,6}(?:同意|批准|确认|审阅|审核)/u
const discuss =
  /[?？]|[吗么呢][。！!]*$|(?:只|仅|先)[^，。\n]{0,12}(?:方案|建议|草稿|构图|提示词|关键词|prompt|文字|文本|描述)|怎么|如何|多少钱|什么是|教程|示例指令|这句话|的提示词|的步骤|\b(?:do not|don't|never|without generating|prompt only|only a draft|how to)\b/iu
const panel = /^直接出图 · 1 张 · 画稿 v(\d+) · (自由构图|选段配图|使用方案)\r?\n/u
export function isDrawingCommand(text: string) {
  const value = text.trim()
  // A panel click puts the command on its own line. A novel excerpt below it
  // may contain dialogue, questions or directions that are just source text.
  if (panel.test(value)) return true
  if (hold.test(value) || discuss.test(value)) return false
  const start = value.replace(prefix, '')
  if (otherTask.test(start)) return false
  return command.test(start) || variant.test(start) || english.test(value) || ending.test(value)
}

export async function liveDrawingRequest(exec: ToolRunContext): Promise<DrawRequest | undefined> {
  const session = exec.agent?.session
  if (
    !session?.header ||
    exec.parent ||
    exec.host ||
    !exec.toolStep ||
    session.header.origin === 'subagent' ||
    session.header.origin === 'side' ||
    session.header.delegationDepth ||
    typeof session.readEvents !== 'function' ||
    !Number.isSafeInteger(session.firstLiveSeq)
  )
    return
  // Never search across a closed turn or into restored / inherited history.
  // Limit the read even when a session holds years of conversations.
  const from = Math.max(session.firstLiveSeq, session.seq - 512) as typeof session.seq
  const events = await session.readEvents(from)
  const start = events.findLastIndex((e) => e.type === 'turn/start' || e.type === 'turn/end')
  if (start < 0 || events[start].type !== 'turn/start') return
  // Authorization follows the live user turn and session, independent of preset.
  const turn = events.slice(start + 1)
  if (!turn.some((e) => e.type === 'tool/call' && e.data.name === exec.name && e.data.callId === exec.callId))
    return
  let request: DrawRequest | undefined
  for (const event of turn) {
    if (event.type !== 'user/message' || event.data.source.kind !== 'user') continue
    if (request || event.surfaceOp !== 'append' || !event.data.id || !Number.isSafeInteger(event.time)) return
    const text = event.data.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
    if (!isDrawingCommand(text)) return
    request = { id: event.data.id, time: event.time }
    const selected = panel.exec(text.trim())
    if (selected) {
      request.base = Number(selected[1])
      if (selected[2] === '使用方案') {
        const id = text.trim().match(/nai_generate idea=([a-f0-9]{32})$/)?.[1]
        if (!id) return
        request.idea = id
      }
    }
  }
  return request
}
