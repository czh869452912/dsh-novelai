import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, existsSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { node, cli, environment, pluginLink } from './dsh.mjs'
import { key } from '../tests/helpers.mjs'
if (!existsSync(cli)) throw Error('请先运行 npm run setup:dsh 或设置 DSH_CLI')
mkdirSync('.lab', { recursive: true })
const root = resolve('.lab')
const home = mkdtempSync(join(root, 'web-test-'))
const env = {
  ...environment(home),
  DSH_WORLD_DB: join(home, 'world-qa.db'),
  DSH_NOVELAI_DB: join(home, 'qa.db'),
  NOVELAI_TOKEN: '',
  DSH_NAI_TEST_KEY: 'fixture-only'
}
const plugin = process.env.NAI_TEST_PACKAGE ? resolve(process.env.NAI_TEST_PACKAGE) : pluginLink
const world = process.env.NAI_TEST_WORLD
const manual = process.env.NAI_TEST_MANUAL === '1'
const label = process.env.NAI_TEST_LABEL || 'native'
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
  let delta = { role: 'assistant', content: '山顶的灯塔' },
    reason = 'stop'
  const share = messages.findLast(
    (m) => m.role === 'user' && /grant=[a-f0-9]{32}/.test(JSON.stringify(m.content))
  )
  if (share && names.includes('nai_look')) {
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
      vision = messages.some((m) => JSON.stringify(m.content).includes('data:image/'))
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
        '- insert:',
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
  await click('继续', 7500).catch(() => {})
  await page
    .getByRole('button', { name: '关闭', exact: true })
    .first()
    .click({ timeout: 1100 })
    .catch(() => {})
  await click('标准模式')
  if (world) {
    await page.getByText('世界创作', { exact: true }).first().waitFor()
    await page.getByText('NovelAI 画台', { exact: true }).first().waitFor()
    await page.screenshot({ path: '.lab/' + label + '-presets.png' })
    console.log('DSH · both world and novelai presets available')
  }
  try {
    await click('NovelAI 画台', 3500)
  } catch {
    await click('标准模式')
    await click('NovelAI 画台')
  }
  if (!manual) {
    await click('请选择模型')
    await page.getByText('Test', { exact: true }).last().click()
  }
  await click('打开画台')
  await page.locator('.nai .ni-desk').first().waitFor()
  await page.waitForTimeout(650)
  await page.screenshot({ path: '.lab/' + label + '-desk.png' })
  console.log('DSH plugin loaded')
  const desk = page.locator('.nai:visible').last()
  if (manual) {
    await desk.getByRole('button', { name: '载入示例' }).click()
    await desk.locator('.ni-version').filter({ hasText: /^v1$/ }).waitFor()
    await desk.getByRole('button', { name: /预览并生成/ }).click()
    await desk.getByText('先连接 NovelAI', { exact: true }).waitFor()
    await desk.getByText('返回编辑', { exact: true }).click()
    assert.equal(requests, 0)
    assert.equal(existsSync(join(home, 'submitted.txt')), false)
    assert.deepEqual(errors, [])
    console.log('Manual editing and offline preview OK with an empty DSH model configuration')
  } else {
    await desk.getByLabel('创作构想', { exact: true }).fill('山顶的灯塔，柔和夜光')
    await desk.getByRole('button', { name: '2 个方案' }).click()
    await desk.getByRole('button', { name: '让 AI 构图' }).click()
    await desk.getByText('风中的灯塔', { exact: true }).first().waitFor({ timeout: 20000 })
    await page.locator('.ni-tail').getByText('风中的灯塔', { exact: true }).waitFor()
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
    await desk.locator('.ni-nav').getByText('创作', { exact: true }).click()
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
    await desk.getByRole('button', { name: '从本机导入图片', exact: true }).click()
    const file = page.waitForEvent('filechooser')
    await desk.getByRole('button', { name: '从本机导入', exact: true }).click()
    await (await file).setFiles('assets/midnight.webp')
    await desk.getByRole('button', { name: 'AI 看图', exact: true }).click({ timeout: 20000 })
    await desk.getByRole('button', { name: '分享给当前模型' }).click()
    await page.getByText('已收到分享的图片副本。', { exact: true }).first().waitFor({ timeout: 16000 })
    assert.ok(vision)
    const sent = requests
    const composer = page.locator('[contenteditable=true]:visible').first()
    await desk.getByRole('button', { name: '查看图像详情' }).click()
    await desk.getByRole('button', { name: '引用到对话' }).click()
    await composer.getByText('沿用这张图', { exact: true }).first().waitFor()
    await composer.fill('保留我正在写的内容')
    await desk.getByRole('button', { name: '让 AI 构图' }).click()
    await composer.getByText('自由构图', { exact: true }).first().waitFor()
    assert.match(await composer.textContent(), /保留我正在写的内容/)
    assert.equal(requests, sent, '引用不得误发聊天草稿')
    assert.ok(!logs.includes(key), '测试令牌不得写入宿主日志')
    assert.deepEqual(errors, [])
    console.log(
      'DSH Web verified · preset · pane · composer · nai_read · nai_propose · review · historical links · mock image · nai_look · quotes'
    )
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
