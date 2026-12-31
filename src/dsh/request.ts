import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { DrawRequest } from '../server/library.js'

// Opus is an opt-in for the session. The agent interprets the creative intent
// in context, including fragments and follow-ups. No imperative or magic header
// grants access. Veto explicit holds even if the agent calls the wrong tool.
const vetoes = [
  // Stop or defer the action, as distinct from excluding a subject or text.
  /(?:不要|别|不用|不必|禁止|不|无需|停止|取消|稍后|暂缓|避免|不许|不准)\s*(?:再|实际|真正|自动|直接|马上|立即|现在|继续|帮我|给我|去|用\s*NovelAI\s*){0,4}(?:出图|生图|直出|提交|调用|执行|绘制|生成(?!(?:任何|多余的)?(?:文字|水印|字幕|字样))|画(?:图|了|一|这|下|吧|$|[\s，,。！!]))/iu,
  /(?<!不用|无需|不必|不要)(?:等我|待我|经我|需要我|先给我|先让我|人工)[^，。\n]{0,6}(?:同意|批准|确认|审阅|审核)/u,
  /\b(?:(?:do not|don['’]t|never|no|without|stop|hold off on)\s+(?:actually\s+)?(?:draw|paint|render|generat|creat|submit|imag)|wait for (?:my )?(?:approval|confirmation))/iu,
  // Explicitly asking for an intermediate deliverable.
  /(?<!不要|不用|无需|别)(?:只想|只要|只需|只给|只看|只写|只做|只提|只出|仅需|仅要|先(?:给|看|提|做|列|出|写|来|要|讨论|帮|比较|整理|设计))[^，。！？\n]{0,12}(?:方案|建议|草稿|构图(?!不变|一样)|提示词|关键词|prompt|文字|文本|描述|预览)/iu,
  /(?:^|[，。,\s])(?:请|帮我|请帮我)?(?:基于当前画稿)?(?:提交|给我?|列|写|提|做|对比|比较|讨论|分析|润色|优化|整理)[^，。！？\n]{0,12}(?:份方案|个方案|套方案|构图方案|提示词)|(?:只|先|仅)(?:讨论|聊聊|分析|查看|预览)/u,
  /\b(?:(?:prompt|text|draft|suggestions?|ideas?) only|(?:only|just) (?:a |the )?(?:draft|prompt|text|ideas?))\b/iu,
  /(?:只|仅)(?:需|想|要)?(?:看图|看一下|回看|看看|比较|点评|检查|解读)/u,
  // Common uses of “draw” in general-purpose DSH conversations.
  /^(?:请|帮我|你)?(?:讨论|解释|翻译|分析一下|总结|讲讲|什么是|怎么|如何|要不要|能画(?:图|一张)?吗|多少钱)|这句话(?:什么意思|是什么意思|怎么理解)|翻译成|示例指令/u,
  /^(?:请|帮我|给我|请帮我)?(?:生成|来|出|画|绘制|做|制作|写)\s*[^，。！？\n]{0,18}(?:表格|工作表|数据表|统计表|报表|清单|流程图|时序图|架构图|思维导图|幻灯片|电子表格|excel|mermaid|ppt|视频(?!封面|海报|首帧|配图)|代码|脚本)/iu,
  /^(?:please\s+)?(?:how (?:do|can|to|much)|explain|translate|discuss|(?:draw|illustrate|render)\s+(?:(?:an?|the|this)\s+)?(?:conclusions?|comparisons?|parallels?|tables?|flowcharts?|diagrams?|graphs?|charts?|examples?|react))\b/iu
]

// DSH serializes native references (including our image IDs) as Markdown
// blockquotes. Only the author's own text can make a live turn eligible.
function authorText(text: string) {
  return text
    .replace(/^[ \t]*>.*$/gmu, '')
    .replace(/“[^”]*”|「[^」]*」|"[^"\n]*"/gu, '')
    .trim()
}
// Editing without generating is a versioned write. Only the live author's
// request may change the desk, not a quoted prompt or a request for advice.
function promptEdit(text: string) {
  const target = /画台|画稿|提示词|正向词|负向词|排除词|角色词|\bprompts?\b/iu
  const edit =
    /改|编辑|调整|优化|写入|填入|更新|同步|保存|换成|替换|润色|补充|加|删除|精简|移除|\b(?:edit|change|revise|update|rewrite|replace|improve|save)\b/iu
  const hold =
    /(?:不要|不准|别|无需|不用|不必|禁止|不)(?:再|直接|擅自|自行|自动|去|帮我|给我|实际|做任何){0,3}(?:改|修改|调整|写入|保存|更新|替换|同步|动|编辑|优化)|只(?:看|给|讨论|分析)|建议|怎么|如何|\b(?:don['’]t|do not|how to|suggestions?)\b/iu
  return target.test(text) && edit.test(text) && !hold.test(text)
}
export function allowsDrawing(text: string) {
  const value = authorText(text)
  // Choosing an existing asset for delivery differs from choosing a proposal
  // to render. A mixed request can still explicitly ask for a new drawing.
  if (
    !/(?:再画|重画|另画|续画|再来|再出|重新生成|再生成|新生成|改成|换成|画一|生图|出图|绘制|生成一|\b(?:draw|render|generate|redraw|paint)\b)/iu.test(
      value
    ) &&
    /(?:保存|导出|下载|拷贝|复制到|另存|定稿|采用原图|就用(?:这|那|上上?一?版|上一张)|\b(?:save|export|download|copy)\b)/iu.test(
      value
    ) &&
    !/(?:方案|草案|提案|proposal)/iu.test(value)
  )
    return false
  if (
    promptEdit(value) &&
    /(?:仅|只)(?:要|需|想|用)?(?:改|修改|编辑|调整|更新|优化|润色)|\b(?:only|just) (?:edit|update|rewrite)\b/iu.test(
      value
    )
  )
    return false
  if (!value || value.startsWith('/') || !/[\p{L}\p{N}]/u.test(value)) return false
  return !vetoes.some((veto) => veto.test(value))
}

export async function liveMessage(exec: ToolRunContext) {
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
  const call = turn.findIndex(
    (e) => e.type === 'tool/call' && e.data.name === exec.name && e.data.callId === exec.callId
  )
  if (call < 0) return
  let request: { id: string; time: number; text: string } | undefined
  for (const [index, event] of turn.entries()) {
    if (event.type !== 'user/message' || event.data.source.kind !== 'user') continue
    if (
      index >= call ||
      request ||
      event.surfaceOp !== 'append' ||
      !event.data.id ||
      !Number.isSafeInteger(event.time)
    )
      return
    const text = event.data.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
    request = { id: event.data.id, time: event.time, text }
  }
  return request
}

export async function canEditPrompt(exec: ToolRunContext) {
  const current = await liveMessage(exec)
  if (!current || current.time > Date.now() || Date.now() - current.time > 600000) return false
  const text = authorText(current.text)
  return !text.startsWith('/') && promptEdit(text)
}

export async function liveDrawingRequest(
  exec: ToolRunContext,
  message?: Awaited<ReturnType<typeof liveMessage>>
): Promise<DrawRequest | undefined> {
  const current = message ?? (await liveMessage(exec))
  if (!current || !allowsDrawing(current.text)) return
  const { text, id, time } = current
  const request: DrawRequest = { id, time }
  // Older clients sent this exact pinned selection. Never treat it as an
  // override for a veto or allow the model to swap the chosen proposal.
  const selected = /^直接出图 · 1 张 · 画稿 v(\d+) · 使用方案\r?\n/u.exec(text.trim())
  if (selected) {
    const id = text.trim().match(/nai_generate idea=([a-f0-9]{32})$/)?.[1]
    if (!id) return
    request.base = Number(selected[1])
    request.idea = id
  }
  return request
}
