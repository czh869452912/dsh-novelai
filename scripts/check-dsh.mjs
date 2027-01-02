import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, existsSync, mkdirSync, writeFileSync, readFileSync, rmSync, globSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { node, cli, environment, pluginLink } from './dsh.mjs'
import { key } from '../tests/helpers.mjs'
if (!existsSync(cli)) throw Error('请先运行 npm run setup:dsh 或设置 DSH_CLI')
mkdirSync('.lab', { recursive: true })
const root = resolve('.lab')
const home = mkdtempSync(join(root, 'web-test-'))
const chatOnly = process.env.NAI_TEST_CHAT === '1' || process.argv.includes('--chat-only')
const comic = process.argv.includes('--comic')
const standard = process.argv.includes('--standard')
const workflow = process.argv.includes('--workflow')
const general = standard || workflow
const presetName = workflow ? '视频分镜测试' : standard ? '标准模式' : 'NovelAI 插画'
const env = {
  ...environment(home),
  DSH_WORLD_DB: join(home, 'world-qa.db'),
  DSH_NOVELAI_DB: join(home, 'qa.db'),
  NOVELAI_TOKEN: chatOnly || comic ? key : '',
  DSH_NAI_TEST_KEY: 'fixture-only',
  // Removing another test profile's NTFS hard links can trigger DSH's
  // plugin watcher and remount the studio in the middle of a user action.
  pnpm_config_package_import_method: 'copy'
}
const plugin = process.env.NAI_TEST_PACKAGE ? resolve(process.env.NAI_TEST_PACKAGE) : pluginLink
const world = process.env.NAI_TEST_WORLD
const manual = process.env.NAI_TEST_MANUAL === '1'
const label = process.env.NAI_TEST_LABEL || (workflow ? 'workflow' : standard ? 'standard' : 'native')
const clean = (text) => text.replace(/token=[^\s"']+/gi, 'token=…').replaceAll(home, '[profile]')
let browser,
  host,
  page,
  logs = '',
  calls = 0,
  vision = false,
  requests = 0
const errors = []
const model = createServer(async (req, res) => {
  const parts = []
  for await (const c of req) parts.push(c)
  const { messages = [], tools = [] } = JSON.parse(Buffer.concat(parts).toString() || '{}')
  requests++
  if (JSON.stringify(messages).includes(key)) errors.push('测试令牌进入了模型上下文')
  const names = tools.map((t) => t.function?.name)
  const desired = JSON.stringify(messages).includes('山顶的灯塔')
  let delta = { role: 'assistant', content: chatOnly ? '山巅的观星台' : '山顶的灯塔' },
    reason = 'stop'
  const share = messages.findLast(
    (m) => m.role === 'user' && /grant=[a-f0-9]{32}/.test(JSON.stringify(m.content))
  )
  const directAt = messages.findLastIndex(
    (m) =>
      m.role === 'user' &&
      /山巅的观星台，木屋|把银河换成晨光|给这一段配图|就用第二个|改成黄昏|按画台里的蓝雾/.test(
        JSON.stringify(m.content)
      )
  )
  const planAt = messages.findLastIndex(
    (m) => m.role === 'user' && /先别画，给我两份构图方案/.test(JSON.stringify(m.content))
  )
  const editAt = messages.findLastIndex(
    (m) => m.role === 'user' && JSON.stringify(m.content).includes('只改画台提示词')
  )
  const inspectAt = messages.findLastIndex(
    (m) => m.role === 'user' && JSON.stringify(m.content).includes('回看之前的成图')
  )
  const assetAt = messages.findLastIndex(
    (m) => m.role === 'user' && JSON.stringify(m.content).includes('把上上版原图保存到')
  )
  // Standard mode appends context reminders as user blocks and makes a separate title request.
  const user = messages.findLastIndex(
    (m) => m.role === 'user' && !JSON.stringify(m.content).includes('<system-reminder>')
  )
  if (comic && names.length && JSON.stringify(messages[user]?.content ?? '').includes('车站拆成两格')) {
    const used = messages.slice(user).filter((m) => m.role === 'tool')
    if (!used.length) {
      if (names.filter((name) => name === 'nai_storyboard').length !== 1) errors.push('没有唯一的分镜工具')
      // A complete persona owns its system prompt. It switches on nai_read,
      // while the standard preset receives a dynamic section before step one.
      const guide = general ? '当前会话选择了 NovelAI 漫画模式' : '当本轮 nai_read 返回 mode=comic 时'
      if (!JSON.stringify(messages).includes(guide)) errors.push('未切换漫画指引')
    }
    if (used.length === 1) {
      const result = String(used[0].content)
      if (
        !result.includes('"mode":"comic"') ||
        !result.includes('"allowed":false') ||
        result.includes('private coast')
      )
        errors.push('分镜工具读取了错误的模式或稿件')
    }
    if (used.length < 2) {
      const fn = used.length
        ? {
            name: 'nai_storyboard',
            arguments: JSON.stringify({
              base: 0,
              title: '终点站',
              cast: [{ name: '月', appearance: 'short hair' }],
              panels: [
                {
                  prompt: 'snowy station',
                  actors: [{ name: '月', pose: 'walking' }],
                  lines: [{ text: '下雪了。', speaker: '月' }]
                },
                { prompt: 'distant train' }
              ]
            })
          }
        : { name: 'nai_read', arguments: '{}' }
      delta = {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
      }
      reason = 'tool_calls'
    } else {
      if (!String(used[1].content).includes('"generated":false')) errors.push('分镜提案未送达')
      delta.content = '分镜提案已送审。'
    }
  } else if (
    general &&
    names.length &&
    JSON.stringify(messages[user]?.content ?? '').includes('保留我正在写的内容')
  ) {
    if (!JSON.stringify(messages[user].content).includes('data:image/'))
      errors.push('用户发送后未收到成图附件')
    delta.content = '已收到首帧附件。'
  } else if (
    general &&
    names.length &&
    JSON.stringify(messages[user]?.content ?? '').includes('只查看当前画稿')
  ) {
    const used = messages.slice(user).filter((m) => m.role === 'tool')
    if (used.length === 0) {
      for (const tool of [
        'nai_read',
        'nai_storyboard',
        'nai_generate',
        'nai_propose',
        'nai_look',
        'nai_edit',
        'nai_tags',
        'nai_save'
      ]) {
        if (names.filter((n) => n === tool).length !== 1) errors.push('工具缺失或重复 ' + tool)
      }
      if (workflow && !JSON.stringify(messages).includes('视频分镜助手')) errors.push('工作流人格丢失')
      if (JSON.stringify(messages).includes('你是作者的插画搭档')) errors.push('专用预设人格泄漏')
      const fn = { name: 'nai_read', arguments: '{}' }
      delta = {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
      }
      reason = 'tool_calls'
    } else {
      const result = String(used[0].content)
      if (!result.includes('"draft":') || !result.includes('"allowed":false'))
        errors.push('未取得画稿或意外允许出图')
      delta.content = '已读取画台，未提交生成。'
    }
  } else if (chatOnly && assetAt > directAt && names.includes('nai_read')) {
    const used = messages.slice(assetAt).filter((m) => m.role === 'tool')
    const read = String(used[0]?.content ?? '')
    const target = read.match(/"selected":\{"image":\{"id":"([a-f0-9]{32})"/)?.[1]
    if (used.length === 1) {
      if (
        !read.includes('"allowed":false') ||
        !target ||
        !read.includes('"back":2') ||
        !read.includes('三视图') ||
        !read.includes('referenceSheet')
      )
        errors.push('历史版选择或参考技能未生效 ' + read.slice(0, 175))
      if (!JSON.stringify(messages.slice(assetAt)).includes('data:image/')) errors.push('未看见指定的历史版')
    }
    if (used.length === 2 && !String(used[1].content).includes('blue hair'))
      errors.push('未查到离线别名 ' + String(used[1].content).slice(0, 160))
    if (used.length === 3 && !workflow && !String(used[2].content).includes('useCoordinates'))
      errors.push('原生参考图技能未加载 ' + String(used[2].content).slice(0, 97))
    if (used.length < (workflow ? 3 : 4)) {
      const fn = [
        { name: 'nai_read', arguments: JSON.stringify({ back: 2 }) },
        { name: 'nai_tags', arguments: JSON.stringify({ query: '蓝发' }) },
        ...(!workflow
          ? [{ name: 'skill', arguments: JSON.stringify({ name: 'novelai-reference-sheet' }) }]
          : []),
        { name: 'nai_save', arguments: JSON.stringify({ image: target, path: 'art/reference.png' }) }
      ][used.length]
      if (!names.includes(fn.name)) {
        errors.push('未注册 ' + fn.name)
        delta.content = '已核对原图。'
      } else {
        delta = {
          role: 'assistant',
          tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
        }
        reason = 'tool_calls'
      }
    } else {
      const saved = String(used.at(-1).content)
      if (!saved.includes('art/reference.png') || !saved.includes(target))
        errors.push('原图保存失败 ' + saved.slice(0, 185))
      delta.content = '已核对原图。'
    }
  } else if (chatOnly && inspectAt > directAt && inspectAt > editAt && names.includes('nai_look')) {
    const since = messages.slice(inspectAt)
    const used = since.filter((m) => m.role === 'tool')
    if (!used.length) {
      const fn = { name: 'nai_look', arguments: '{}' }
      delta = {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
      }
      reason = 'tool_calls'
    } else {
      if (!JSON.stringify(since).includes('data:image/')) errors.push('回看历史成图没有收到实际图片')
      delta.content = '已回看成图。'
    }
  } else if (chatOnly && editAt > directAt && names.includes('nai_edit')) {
    const used = messages.slice(editAt).filter((m) => m.role === 'tool')
    if (used.length < 2) {
      const read = String(used[0]?.content || '')
      if (
        used.length &&
        (!read.includes('observatory, sunset, manual stars') || !read.includes('"allowed":false'))
      )
        errors.push('编辑前没有读到手稿或意外允许出图')
      const base = Number(read.match(/"base":\s*(\d+)/)?.[1] ?? 0)
      const fn = used.length
        ? {
            name: 'nai_edit',
            arguments: JSON.stringify({
              base,
              changes: { prompt: 'observatory, sunset, manual stars, blue mist' }
            })
          }
        : { name: 'nai_read', arguments: '{}' }
      delta = {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
      }
      reason = 'tool_calls'
    } else {
      if (!String(used[1].content).includes('"generated":false')) errors.push('未执行画台提示词编辑')
      delta.content = '已修改画台提示词。'
    }
  } else if (chatOnly && planAt > directAt && names.includes('nai_propose')) {
    const used = messages.slice(planAt).filter((m) => m.role === 'tool')
    if (used.length < 2) {
      if (used.length && !String(used[0].content).includes('"allowed":false'))
        errors.push('提案请求没有阻止直出')
      const base = Number(String(used[0]?.content || '').match(/"base":\s*(\d+)/)?.[1] ?? 0)
      const fn = used.length
        ? {
            name: 'nai_propose',
            arguments: JSON.stringify({
              base,
              variants: [
                {
                  title: '暮色中的平台',
                  reason: '先看近景',
                  changes: { prompt: 'observatory, sunset', title: '暮色', seed: 314159 }
                },
                {
                  title: '月下的木屋',
                  reason: '保留远景',
                  changes: { prompt: 'moonlit observatory', title: '月色', seed: 314159 }
                }
              ]
            })
          }
        : { name: 'nai_read', arguments: '{}' }
      delta = {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
      }
      reason = 'tool_calls'
    } else delta.content = '月下木屋方案已提交。'
  } else if (directAt > messages.indexOf(share) && directAt >= 0 && names.includes('nai_generate')) {
    const used = messages.slice(directAt).filter((m) => m.role === 'tool')
    const request = JSON.stringify(messages[directAt].content)
    const excerpt = request.includes('给这一段配图')
    const selected = request.includes('就用第二个')
    const follow = request.includes('把银河换成晨光')
    const edited = request.includes('按画台里的蓝雾')
    const quote = request.match(/nai_read image=([a-z0-9]{32})/)?.[1]
    const state = String(used[0]?.content || '')
    const imageId =
      quote || (follow ? state.match(/"lastDrawing":\{"image":\{"id":"([a-z0-9]{32})"/)?.[1] : undefined)
    const ideaId = selected ? state.match(/"id":"([a-z0-9]{32})","title":"月下的木屋"/)?.[1] : undefined
    if (!used.length && !general && !JSON.stringify(messages).includes('你是作者的插画搭档'))
      errors.push('专用预设未启用')
    if (!used.length && general && !JSON.stringify(messages).includes('当前会话已开启 NovelAI 的 Opus 直出'))
      errors.push('模型决策前缺少本会话直出状态')
    if (used.length === 1) {
      const previews = (JSON.stringify(messages.slice(directAt)).match(/data:image\//g) || []).length
      if (!state.includes('promptGuide') || !state.includes('nai_tags')) errors.push('没有加载提示词指引')
      if ((follow || quote || edited) && (!state.includes('"vision":"attached"') || previews !== 1))
        errors.push('迭代出图前未看到目标图 ' + previews)
    }
    if (used.length && follow && (!imageId || !state.includes('"seed":314159')))
      errors.push('没有读到最近一张的配方')
    if (used.length && edited && !state.includes('"prompt":"observatory, sunset, manual stars, blue mist"'))
      errors.push('续改未读取当前画稿')
    if (used.length && selected && !ideaId) errors.push('未取得选定方案')
    if (request.includes('改成黄昏') && !quote) errors.push('引用未带入成图 ID')
    if (used.length < 3) {
      const last = String(used[0]?.content || '')
      if (used.length === 1 && !last.includes('"allowed":true'))
        errors.push('当前绘图请求未被识别 ' + last.slice(-236))
      const base = Number(last.match(/"base":\s*(\d+)/)?.[1] ?? 0)
      const fn = used.length
        ? {
            name: 'nai_generate',
            arguments: JSON.stringify(
              edited
                ? { base, changes: { title: '蓝雾的观星台', guidance: 6 } }
                : ideaId
                  ? { base, idea: ideaId }
                  : imageId
                    ? {
                        base,
                        image: quote,
                        changes: quote
                          ? { title: '观星台的黄昏', prompt: 'observatory, sunset' }
                          : { title: '观星台的晨光', prompt: 'observatory, sunrise' }
                      }
                    : {
                        base,
                        changes: {
                          prompt: 'mountain observatory, milky way, wooden hut, midnight',
                          title: excerpt ? '选段配图' : '星野观测站',
                          seed: 314159
                        }
                      }
            )
          }
        : { name: 'nai_read', arguments: JSON.stringify({ image: quote }) }
      delta = {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
      }
      reason = 'tool_calls'
    } else {
      if (
        !String(used[1].content).includes('"status":"success"') ||
        !String(used[2].content).includes('"reused":true')
      ) {
        errors.push('直出或去重失败 ' + String(used[1].content).slice(0, 210))
      }
      const current = JSON.stringify(messages.slice(directAt))
      if (!String(used[1].content).includes('"synced":true')) errors.push('成图未同步到画稿')
      if (
        !String(used[1].content).includes('"vision":"attached"') ||
        (current.match(/data:image\//g) || []).length !== (state.includes('"vision":"attached"') ? 2 : 1)
      )
        errors.push('视觉模型未收到单张成图预览 ' + String(used[1].content).slice(-120))
      delta.content = edited
        ? '已按手稿出图。'
        : ideaId
          ? '已使用所选方案出图。'
          : imageId
            ? '沿用了上一张图的种子。'
            : excerpt
              ? '选段配图已保存。'
              : '观星台已保存到画库。'
    }
  } else if (share && names.includes('nai_look')) {
    const grant = JSON.stringify(share.content).match(/grant=([a-f0-9]{32})/)[1]
    const looked = messages.some((m) => JSON.stringify(m.tool_calls || []).includes('nai_look'))
    if (!looked) {
      delta = {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: 'call_' + crypto.randomUUID(),
            type: 'function',
            function: { name: 'nai_look', arguments: JSON.stringify({ grant }) }
          }
        ]
      }
      reason = 'tool_calls'
    } else {
      vision = messages
        .slice(messages.indexOf(share))
        .some((m) => JSON.stringify(m.content).includes('data:image/'))
      if (!vision)
        errors.push(
          '视觉路由没有收到图片 ' +
            String(messages.filter((m) => m.role === 'tool').at(-1)?.content).slice(0, 250)
        )
      delta.content = vision ? '已收到分享的图片副本。' : '没有收到图片副本。'
    }
  } else if (desired && names.includes('nai_read') && names.includes('nai_propose')) {
    calls++
    const used = messages.filter((m) => m.role === 'tool')
    if (used.length < 2) {
      const last = String(used[0]?.content || '')
      const base = Number(last.match(/"base":\s*(\d+)/)?.[1] ?? 0)
      const fn = used.length
        ? {
            name: 'nai_propose',
            arguments: JSON.stringify({
              base,
              variants: [
                {
                  title: '风中的灯塔',
                  reason: '暖光穿过夜雾，沿用竖幅。',
                  changes: { prompt: 'lighthouse on a hill, warm light, fog, night', title: '灯塔夜色' }
                },
                {
                  title: '远山的晨雾',
                  reason: '用横向构图拉开远近距离。',
                  changes: { prompt: 'lighthouse, dawn, low clouds', width: 1216, height: 832 }
                }
              ]
            })
          }
        : { name: 'nai_read', arguments: '{}' }
      delta = {
        role: 'assistant',
        tool_calls: [{ index: 0, id: 'call_' + crypto.randomUUID(), type: 'function', function: fn }]
      }
      reason = 'tool_calls'
    } else if (
      used.some((m) => String(m.content).includes('"ideas"') && String(m.content).includes('风中的灯塔'))
    )
      delta.content = '两份构图方案已提交画台。'
    else {
      errors.push('模型未收到成功的提案结果 ' + JSON.stringify(used.at(-1)?.content).slice(0, 280))
    }
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const [d, finish_reason] of [
    [delta, null],
    [{}, reason]
  ]) {
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'test-' + calls,
          object: 'chat.completion.chunk',
          created: 1,
          model: 'nai-fixture',
          choices: [{ index: 0, delta: d, finish_reason }]
        }) +
        '\n\n'
    )
  }
  res.end('data: [DONE]\n\n')
})
try {
  model.listen(0, '127.0.0.1')
  await once(model, 'listening')
  if (world) {
    const link = 'link:' + resolve(world).replaceAll('\\', '/')
    execFileSync(node, [cli, 'plugin', '--profile', 'web', 'add', link], {
      windowsHide: true,
      timeout: 160000,
      env,
      stdio: 'pipe'
    })
  }
  execFileSync(node, [cli, 'plugin', '--profile', 'web', 'add', plugin], {
    windowsHide: true,
    timeout: 160000,
    env,
    stdio: 'pipe'
  })
  if (!manual)
    writeFileSync(
      join(home, 'profiles/web/cordis.patch.yml'),
      [
        '- id: workspace-controller',
        '  config:',
        '    documentsDirectory: ' + JSON.stringify(home),
        '- insert:',
        ...(workflow
          ? [
              '    - id: preset-test-video',
              "      name: '@deepseek-ai/dsh-agent-preset'",
              '      config:',
              '        id: test-video',
              '        name: 视频分镜测试',
              '        plugins:',
              '          - id: test-video-persona',
              "            name: '@deepseek-ai/dsh-persona'",
              '            config:',
              '              prefix: 你是视频分镜助手。'
            ]
          : []),
        '    - id: nai-test-model',
        "      name: '@deepseek-ai/dsh-llm-pi-ai/provider'",
        '      config:',
        '        provider: nai-fixture',
        '        displayName: Test',
        '        apiKeyEnv: DSH_NAI_TEST_KEY',
        '        api: openai-completions',
        '        baseURL: http://127.0.0.1:' + model.address().port + '/v1',
        '        models:',
        '          - id: nai-fixture',
        '            name: Test',
        '            input: [text, image]',
        '            contextWindow: 65536'
      ].join('\n') + '\n'
    )
  const fixture = new URL('../tests/host-fixture.mjs', import.meta.url).href
  host = spawn(node, ['--import', fixture, cli, 'web', '--no-open', '--port', '0'], {
    cwd: home,
    windowsHide: true,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const url = await new Promise((ok, bad) => {
    const timeout = setTimeout(() => bad(Error('启动超时')), 60000)
    const receive = (chunk) => {
      logs = (logs + String(chunk)).slice(-14000)
      const url = logs.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)?.[0]
      if (url) {
        clearTimeout(timeout)
        ok(url)
      }
    }
    host.stdout.on('data', receive)
    host.stderr.on('data', receive)
    host.once('error', (e) => {
      clearTimeout(timeout)
      bad(e)
    })
    host.once('exit', (code) => {
      clearTimeout(timeout)
      bad(Error('DSH 进程退出 ' + code))
    })
  })
  browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome' })
  page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1520, height: 960 } })
  page.on('pageerror', (e) => errors.push(clean(e.message)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(clean(msg.text()).slice(0, 430))
  })
  const click = async (text, timeout = 9000) =>
    page.getByText(text, { exact: true }).first().click({ timeout })
  page.setDefaultTimeout(10000)
  await page.goto(url)
  await page.getByRole('button', { name: '继续', exact: true }).first().click({ timeout: 18000 })
  await page.getByText('预览版说明', { exact: true }).first().waitFor({ state: 'hidden' })
  // DSH shows the account dialog asynchronously when no provider is installed.
  if (manual)
    await page
      .getByText('开始使用', { exact: true })
      .first()
      .waitFor({ timeout: 6000 })
      .catch(() => {})
  await page
    .getByRole('button', { name: '关闭', exact: true })
    .first()
    .click({ timeout: 1100 })
    .catch(() => {})
  if (!standard) await click('标准模式')
  if (world) {
    await page.getByText('世界创作', { exact: true }).first().waitFor()
    await page.getByText('NovelAI 插画', { exact: true }).first().waitFor()
    await page.screenshot({ path: '.lab/' + label + '-presets.png' })
    console.log('DSH · both world and novelai presets available')
  }
  if (!standard) {
    try {
      await click(presetName, 3500)
    } catch {
      await click('标准模式')
      await click(presetName)
    }
  }
  if (!manual) {
    await page.getByText(presetName, { exact: true }).first().waitFor()
    await click('请选择模型')
    await page.getByText('Test', { exact: true }).last().click()
  }
  // Use the bundled sample as the provider response. No real account is used.
  const sample = await page.evaluate(
    async (source) => {
      const img = new Image()
      img.src = source
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = 832
      canvas.height = 1216
      canvas.getContext('2d').drawImage(img, 0, 0, 832, 1216)
      return canvas.toDataURL().split(',')[1]
    },
    'data:image/webp;base64,' + readFileSync('assets/midnight.webp').toString('base64')
  )
  writeFileSync(join(home, 'sample.png'), Buffer.from(sample, 'base64'))
  const toggle = page.locator('.ni-dock:visible').getByRole('switch', { name: 'Opus 直出' }).first()
  const composer = page.locator('[contenteditable=true]:visible').first()
  const openDesk = () =>
    page.locator('.ni-dock:visible').getByRole('button', { name: 'NovelAI 画台' }).first().click()
  async function send(text) {
    await composer.click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
  async function manualDesk(desk) {
    await desk.getByLabel('画面描述', { exact: true }).waitFor()
    assert.equal(await desk.locator('.ni-opus, .ni-brief').count(), 0)
    assert.equal(await desk.getByText(/AI 构图|AI 润色|看图要求|直接画 1 张|用这份出图/).count(), 0)
    assert.equal(await desk.getByLabel('创作构想').count(), 0)
    assert.equal(await desk.locator('.ni-nav').getByText('方案', { exact: true }).count(), 0)
  }
  async function firstDrawing() {
    await composer.click()
    await page.keyboard.insertText('山巅的观星台，木屋里有暖光，天空要有银河')
    await page.keyboard.press('Enter')
    const tail = page.locator('.ni-tail .ni-drawing').first()
    await page.getByText('观星台已保存到画库。', { exact: true }).first().waitFor({ timeout: 20000 })
    assert.deepEqual(errors, [])
    await tail.locator('img').waitFor()
    return tail
  }
  if (comic) {
    await openDesk()
    const desk = page.locator('.nai:visible').last()
    const press = (name) => desk.getByRole('button', { name, exact: true }).click()
    await manualDesk(desk)
    await toggle.click()
    await page.locator('.ni-dock:visible [aria-checked="true"]').first().waitFor()
    await desk.getByLabel('画面描述', { exact: true }).fill('private coast')
    await press('漫画模式')
    await desk.getByText('新建漫画', { exact: true }).waitFor()
    await page.locator('.ni-dock:visible').getByText('手动出图', { exact: true }).first().waitFor()
    assert.equal(await toggle.count(), 0)
    await send('请把雪夜车站拆成两格')
    await page.getByText('分镜提案已送审。', { exact: true }).first().waitFor({ timeout: 20000 })
    assert.deepEqual(errors, [])
    await desk.getByText('审阅提案', { exact: true }).click()
    await desk
      .getByText(/下雪了/)
      .first()
      .waitFor()
    await press('采纳为新页')
    await desk.getByText('0 / 2 已选', { exact: true }).waitFor()
    await press('对白')
    assert.equal(await desk.getByLabel('对白 1', { exact: true }).inputValue(), '下雪了。')
    await page.screenshot({ path: '.lab/' + label + '-comic.png' })
    const before = requests
    await press('镜头')
    await press('请 AI 返修')
    await composer.getByText('返修第 1 格', { exact: true }).first().waitFor()
    assert.equal(requests, before)
    await press('通用模式')
    await page.locator('.ni-dock:visible [aria-checked="true"]').first().waitFor()
    assert.equal(await desk.getByLabel('画面描述', { exact: true }).inputValue(), 'private coast')
    assert.equal(existsSync(join(home, 'submitted.txt')), false)
    assert.deepEqual(errors, [])
    console.log(
      presetName,
      '· comic guide, nai_read, storyboard, manual adoption, quote without send and mode restoration OK'
    )
  } else if (chatOnly) {
    if (general) {
      await page.getByText(presetName, { exact: true }).first().waitFor()
      await toggle.waitFor()
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      await composer.click()
      await page.keyboard.insertText('用 NovelAI 只查看当前画稿，不要出图')
      await page.keyboard.press('Enter')
      await page.getByText('已读取画台，未提交生成。', { exact: true }).first().waitFor({ timeout: 20000 })
      assert.deepEqual(errors, [])
      assert.equal(existsSync(join(home, 'submitted.txt')), false)
      assert.equal(await page.locator('.ni-tail').count(), 0)
      console.log(presetName, '· tools · read draft · direct disabled')
    }
    assert.equal(await page.locator('.nai:visible').count(), 0)
    await toggle.click()
    await page.locator('.ni-dock:visible [aria-checked="true"]').first().waitFor()
    await page.setViewportSize({ width: 1460, height: 1090 })
    const tail = await firstDrawing()
    await page.waitForTimeout(550)
    await page.screenshot({ path: '.lab/' + label + '-chat.png' })
    await page.setViewportSize({ width: 1000, height: 840 })
    await page.waitForTimeout(300)
    await page.screenshot({ path: '.lab/' + label + '-chat-compact.png' })
    assert.ok(await tail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), '成图卡片横向溢出')
    await page.setViewportSize({ width: 1520, height: 960 })
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\n')
    // No UI reference or magic prefix is needed for the previous picture.
    await send('把银河换成晨光，机位不变')
    await page.getByText('沿用了上一张图的种子。', { exact: true }).first().waitFor({ timeout: 15000 })
    assert.deepEqual(errors, [])
    const last = page.locator('.ni-tail .ni-drawing').last()
    await last.getByText('观星台的晨光', { exact: true }).waitFor()
    assert.equal(await page.locator('.nai:visible').count(), 0)
    const downloaded = page.waitForEvent('download')
    await last.getByRole('button', { name: '下载原图' }).click()
    assert.equal((await downloaded).suggestedFilename(), '观星台的晨光.png')
    await page.reload()
    await page.locator('.ni-tail .ni-drawing').last().getByText('观星台的晨光', { exact: true }).waitFor()
    await page.locator('.ni-dock:visible [aria-checked="true"]').first().waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\n')
    const excerpt = '给这一段配图：“今晚能看到银河吗？”她轻轻地拉开了观星台的木门。'
    await send(excerpt)
    await page.getByText('选段配图已保存。', { exact: true }).first().waitFor({ timeout: 15000 })
    await page.locator('.ni-tail .ni-drawing').nth(2).locator('img').waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\ndirect\n')
    assert.equal(await page.locator('.ni-tail .ni-drawing').count(), 3)
    await send('先别画，给我两份构图方案，一个近景，一个远景。')
    await page.locator('.ni-tail').getByText('月下的木屋', { exact: true }).waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\ndirect\n')
    await send('就用第二个')
    await page.getByText('已使用所选方案出图。', { exact: true }).first().waitFor({ timeout: 15000 })
    await page.locator('.ni-tail .ni-drawing').last().getByText('月色', { exact: true }).waitFor()
    assert.equal(await page.locator('.nai:visible').count(), 0)
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\ndirect\ndirect\n')
    const sent = requests
    await tail.getByRole('button', { name: '继续改' }).click()
    await composer.getByText('沿用这张图', { exact: true }).first().waitFor()
    assert.doesNotMatch(await composer.textContent(), /再画一张|直接出图/)
    assert.equal(sent, requests)
    await page.keyboard.press('End')
    await page.keyboard.insertText('改成黄昏')
    await page.keyboard.press('Enter')
    await page.locator('.ni-tail .ni-drawing').nth(4).getByText('观星台的黄昏', { exact: true }).waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\n'.repeat(5))
    await openDesk()
    const desk = page.locator('.nai:visible').last()
    await desk.getByLabel('画面描述', { exact: true }).waitFor()
    assert.equal(await desk.locator('.ni-modal').count(), 0)
    const prompt = desk.getByLabel('画面描述', { exact: true })
    assert.equal(await prompt.inputValue(), 'observatory, sunset')
    const stage = desk.locator('.ni-stage-info')
    await stage.getByText('观星台的黄昏', { exact: true }).waitFor()
    assert.match(await stage.innerText(), /Seed 314159/)
    await desk.locator('.ni-version').filter({ hasText: /^v5$/ }).waitFor()
    assert.equal(await stage.getByRole('button', { name: '复用参数' }).count(), 0)
    await prompt.fill('observatory, sunset, manual stars')
    await desk.locator('.ni-version').filter({ hasText: /^v6$/ }).waitFor()
    await send('只改画台提示词，增加蓝雾，先别画')
    await page.getByText('已修改画台提示词。', { exact: true }).first().waitFor()
    await desk.locator('.ni-version').filter({ hasText: /^v7$/ }).waitFor()
    assert.equal(await prompt.inputValue(), 'observatory, sunset, manual stars, blue mist')
    await send('回看之前的成图，只分析画面，不生成')
    await page.getByText('已回看成图。', { exact: true }).first().waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\n'.repeat(5))
    assert.deepEqual(errors, [])
    await send('按画台里的蓝雾再来一版，只把引导改成 6')
    await page.getByText('已按手稿出图。', { exact: true }).first().waitFor()
    await stage.getByText('蓝雾的观星台', { exact: true }).waitFor()
    await desk.locator('.ni-version').filter({ hasText: /^v8$/ }).waitFor()
    assert.equal(await prompt.inputValue(), 'observatory, sunset, manual stars, blue mist')
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\n'.repeat(6))
    assert.deepEqual(errors, [])
    const workspace = join(home, 'deepseek-harness', 'default-workspace')
    const roots = globSync('sessions/**/session.v4.jsonl.zstd', { cwd: home }).map(
      (file) =>
        JSON.parse(
          zstdDecompressSync(readFileSync(join(home, file)))
            .toString()
            .split('\n')[0]
        ).cwd
    )
    assert.ok(
      roots.some((path) => path && resolve(path) === workspace),
      '导出测试需要独立的临时工作区'
    )
    await send(
      '我觉得上上版挺好，就用这个。把上上版原图保存到 art/reference.png，再查一下蓝发标签和三视图布局，先别画'
    )
    await page.getByText('已核对原图。', { exact: true }).first().waitFor({ timeout: 24000 })
    assert.deepEqual(errors, [])
    assert.ok(
      readFileSync(join(workspace, 'art', 'reference.png')).equals(readFileSync(join(home, 'sample.png'))),
      '导出必须保留 PNG 原始字节'
    )
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\n'.repeat(6))
    const beforeDraft = requests
    await composer.click()
    await page.keyboard.insertText('保留我正在写的内容')
    await page.locator('.ni-tail .ni-drawing').last().getByRole('button', { name: '继续改' }).click()
    await composer.getByText('沿用这张图', { exact: true }).first().waitFor()
    assert.match(await composer.textContent(), /保留我正在写的内容/)
    assert.doesNotMatch(await composer.textContent(), /再画一张/)
    assert.equal(beforeDraft, requests)
    if (general) {
      const attach = page.locator('.ni-tail .ni-drawing').last().getByRole('button', { name: '加为附件' })
      // Inserting a quote focuses the composer, which can scroll the card below its floating edge.
      await attach.evaluate((button) => button.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await attach.click()
      const preview = page.locator('[data-composer-card] img[alt^="novelai-"]').last()
      await preview.waitFor()
      assert.deepEqual(
        await preview.evaluate(async (img) => {
          await img.decode()
          return [img.naturalWidth, img.naturalHeight]
        }),
        [832, 1216]
      )
      assert.match(await composer.textContent(), /保留我正在写的内容/)
      assert.equal(beforeDraft, requests, '添加附件不得自动发消息')
      await composer.press('Enter')
      await page.getByText('已收到首帧附件。', { exact: true }).first().waitFor({ timeout: 15000 })
      assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\n'.repeat(6))
      console.log(presetName, '· image attachment · manual send · no regeneration')
    }
    assert.deepEqual(errors, [])
    console.log(
      'DSH Web verified · empty session · draw · follow-up · download · reload · excerpt · chosen idea · live draft · image feedback · prompt edit · look back · draft protection'
    )
  } else {
    await openDesk()
    await page.locator('.nai .ni-desk').first().waitFor()
    await page.waitForTimeout(650)
    await page.screenshot({ path: '.lab/' + label + '-desk.png' })
    console.log('DSH plugin loaded')
    const desk = page.locator('.nai:visible').last()
    await manualDesk(desk)
    if (manual) {
      await desk.getByRole('button', { name: '载入示例' }).click()
      await desk.locator('.ni-version').filter({ hasText: /^v1$/ }).waitFor()
      await desk.getByRole('button', { name: /预览并生成/ }).click()
      await desk.getByText('先连接 NovelAI', { exact: true }).waitFor()
      await desk.getByText('返回编辑', { exact: true }).click()
      await toggle.click()
      await desk.getByLabel('NovelAI API Token', { exact: true }).fill(key)
      await desk.getByRole('button', { name: '连接并开启直出' }).click()
      await page.locator('.ni-dock:visible [aria-checked="true"]').first().waitFor()
      assert.equal(requests, 0)
      assert.equal(existsSync(join(home, 'submitted.txt')), false)
      assert.deepEqual(errors, [])
      console.log('Manual editing and offline preview OK with an empty DSH model configuration')
    } else {
      await send('山顶的灯塔，柔和夜光，先提供两个方案。')
      await page.locator('.ni-tail').getByText('风中的灯塔', { exact: true }).waitFor({ timeout: 20000 })
      await page.locator('.ni-tail').getByText('风中的灯塔', { exact: true }).click()
      await desk.getByText('风中的灯塔', { exact: true }).first().waitFor()
      await page.waitForTimeout(350)
      await desk
        .locator('.ni-toast button')
        .first()
        .click({ timeout: 500 })
        .catch(() => {})
      await page.screenshot({ path: '.lab/' + label + '-ideas.png' })
      await desk.getByRole('button', { name: '对比方案' }).click()
      await desk.getByRole('button', { name: '返回审阅' }).waitFor()
      await page.screenshot({ path: '.lab/' + label + '-compare.png' })
      await desk.getByRole('button', { name: '返回审阅' }).click()
      await desk
        .getByRole('button', { name: /采纳 \d+ 项/ })
        .first()
        .click()
      await desk.getByRole('button', { name: /预览并生成/ }).click()
      await desk.getByText('先连接 NovelAI', { exact: true }).waitFor()
      await desk.getByText('返回编辑', { exact: true }).click()
      await page.screenshot({ path: '.lab/' + label + '-result.png' })
      assert.ok(calls >= 3, 'fixture must receive the full tool loop')
      await page.locator('.ni-tail').getByText('风中的灯塔', { exact: true }).first().click()
      await desk.getByText('这份方案已不在待选列表').waitFor()
      await desk.getByText('查看其他待选方案').click()
      await desk.getByText('提案后有修改').waitFor()
      await desk.locator('.ni-nav').getByText('画稿', { exact: true }).click()
      await desk.getByRole('button', { name: '连接 NovelAI', exact: true }).click()
      await desk.getByLabel('NovelAI API Token', { exact: true }).fill(key)
      await desk.getByRole('button', { name: '本次会话使用' }).click()
      await desk.locator('.ni-modal').waitFor({ state: 'detached' })
      await desk.getByRole('button', { name: /预览并生成/ }).click()
      await desk.getByRole('button', { name: '确认生成 1 张' }).click()
      await desk
        .locator('.ni-stage-info')
        .getByText(/Seed 100/)
        .waitFor()
      assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'generate\n')
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      await toggle.click()
      await page.locator('.ni-dock:visible [aria-checked="true"]').first().waitFor()
      const tail = await firstDrawing()
      await desk
        .locator('.ni-stage-info')
        .getByText(/Seed 314159/)
        .waitFor()
      assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'generate\ndirect\n')
      await desk
        .locator('.ni-toast button')
        .first()
        .click({ timeout: 700 })
        .catch(() => {})
      await page.waitForTimeout(500)
      await page.screenshot({ path: '.lab/' + label + '-direct.png' })
      await tail.getByRole('button', { name: '查看成图 星野观测站' }).click()
      const viewer = page.locator('dialog.ni-viewer:visible')
      await viewer.locator('img').waitFor()
      assert.equal(await viewer.evaluate((el) => el.clientWidth), page.viewportSize().width)
      assert.equal(await viewer.locator('img').evaluate((img) => img.naturalHeight), 1216)
      await page.screenshot({ path: '.lab/' + label + '-viewer.png' })
      await viewer.getByRole('button', { name: '参数详情' }).click()
      await desk.locator('.ni-modal').getByRole('button', { name: '复用参数' }).waitFor()
      await desk.locator('.ni-modal').getByText('实际提示词', { exact: true }).waitFor()
      assert.match(await desk.locator('.ni-modal .ni-spec').innerText(), /314159/)
      assert.match(await desk.locator('.ni-modal .ni-pre').first().innerText(), /observatory/)
      await desk.locator('.ni-detail-img img').waitFor()
      await page.screenshot({ path: '.lab/' + label + '-details.png' })
      await page.keyboard.press('Escape')
      await desk.locator('.ni-modal').waitFor({ state: 'detached' })
      assert.match(await desk.getByLabel('画面描述', { exact: true }).inputValue(), /observatory/)
      await desk.locator('.ni-version').filter({ hasText: /^v2$/ }).waitFor()
      await toggle.click()
      await page.locator('.ni-dock:visible [aria-checked="false"]').first().waitFor()
      await desk.getByRole('button', { name: '从本机导入图片', exact: true }).click()
      const file = page.waitForEvent('filechooser')
      await desk.getByRole('button', { name: '从本机导入', exact: true }).click()
      await (await file).setFiles('assets/midnight.webp')
      const beforeShare = requests
      await desk.getByText('在主对话中引用', { exact: true }).click()
      await desk.getByRole('button', { name: '分享预览', exact: true }).click({ timeout: 20000 })
      assert.equal(await desk.getByLabel('看图要求').count(), 0)
      await desk.getByRole('button', { name: '插入对话' }).click()
      await composer.getByText('图片预览', { exact: true }).first().waitFor()
      assert.equal(requests, beforeShare, '分享预览只能插入引用')
      await composer.click()
      await page.keyboard.press('End')
      await page.keyboard.insertText('只分析构图，先不要出图')
      await page.keyboard.press('Enter')
      await page.getByText('已收到分享的图片副本。', { exact: true }).first().waitFor({ timeout: 16000 })
      assert.ok(vision)
      const sent = requests
      await composer.fill('保留我正在写的内容')
      await desk.getByRole('button', { name: '查看详情', exact: true }).click()
      await desk.getByText('在主对话中引用', { exact: true }).click()
      await desk.getByRole('button', { name: '引用记录' }).click()
      await composer.getByText('图片记录', { exact: true }).first().waitFor()
      assert.match(await composer.textContent(), /保留我正在写的内容/)
      assert.equal(requests, sent, '引用不得误发聊天草稿')
      assert.ok(!logs.includes(key), '测试令牌不得写入宿主日志')
      assert.deepEqual(errors, [])
      console.log(
        'DSH Web verified · preset · pane · composer · nai_read · nai_propose · review · historical links · mock image · nai_generate · deduplication · image card · nai_look · quotes'
      )
    }
  }
} catch (e) {
  if (page) {
    await page.screenshot({ path: '.lab/' + label + '-error.png' }).catch(() => {})
    console.error(
      clean(
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-1000)
    )
  }
  console.error(clean(logs).slice(-3600), errors, calls)
  console.error(clean(String(e)).slice(0, 1500))
  if (e.stderr) console.error(clean(String(e.stderr)).slice(-1600))
  process.exitCode = 1
} finally {
  await browser?.close()
  if (host && host.exitCode === null && !host.signalCode) {
    const exit = once(host, 'exit')
    host.kill()
    await exit
  }
  model.closeAllConnections()
  model.close()
  if (resolve(home).startsWith(root + '\\web-test-') || resolve(home).startsWith(root + '/web-test-'))
    rmSync(home, { recursive: true, force: true, maxRetries: 5 })
}
