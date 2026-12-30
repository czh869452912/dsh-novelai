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
const chatOnly = process.env.NAI_TEST_CHAT === '1' || process.argv.includes('--chat-only')
const standard = process.argv.includes('--standard')
const workflow = process.argv.includes('--workflow')
const general = standard || workflow
const presetName = workflow ? '视频分镜测试' : standard ? '标准模式' : 'NovelAI 画台'
const env = {
  ...environment(home),
  DSH_WORLD_DB: join(home, 'world-qa.db'),
  DSH_NOVELAI_DB: join(home, 'qa.db'),
  NOVELAI_TOKEN: chatOnly ? key : '',
  DSH_NAI_TEST_KEY: 'fixture-only'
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
    (m) => m.role === 'user' && /画一张山巅的观星台|直接出图 · 1 张|再画一张/.test(JSON.stringify(m.content))
  )
  const planAt = messages.findLastIndex(
    (m) => m.role === 'user' && /份构图方案/.test(JSON.stringify(m.content))
  )
  // Standard mode appends context reminders as user blocks and makes a separate title request.
  const user = messages.findLastIndex(
    (m) => m.role === 'user' && !JSON.stringify(m.content).includes('<system-reminder>')
  )
  if (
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
      for (const tool of ['nai_read', 'nai_generate', 'nai_propose', 'nai_look']) {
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
  } else if (chatOnly && planAt > directAt && names.includes('nai_propose')) {
    const used = messages.slice(planAt).filter((m) => m.role === 'tool')
    if (used.length < 2) {
      const base = Number(String(used[0]?.content || '').match(/"base":\s*(\d+)/)?.[1] ?? 0)
      const fn = used.length
        ? {
            name: 'nai_propose',
            arguments: JSON.stringify({
              base,
              variants: [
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
    const panel = request.includes('直接出图 · 1 张')
    const imageId = request.match(/nai_read image=([a-z0-9]{32})/)?.[1]
    const ideaId = request.match(/nai_generate idea=([a-z0-9]{32})/)?.[1]
    if (request.includes('再画一张') && !imageId) errors.push('继续改未带入成图 ID')
    if (used.length < 3) {
      const last = String(used[0]?.content || '')
      if (used.length === 1 && !last.includes('"allowed":true'))
        errors.push('当前绘图请求未被识别 ' + last.slice(-236))
      const base = Number(last.match(/"base":\s*(\d+)/)?.[1] ?? 0)
      const fn = used.length
        ? {
            name: 'nai_generate',
            arguments: JSON.stringify(
              ideaId
                ? { base, idea: ideaId }
                : imageId
                  ? {
                      base,
                      image: imageId,
                      changes: { title: '观星台的晨光', prompt: 'observatory, sunrise' }
                    }
                  : {
                      base,
                      changes: {
                        prompt: 'mountain observatory, milky way, wooden hut, midnight',
                        title: panel ? '选段配图' : '星野观测站',
                        seed: 314159
                      }
                    }
            )
          }
        : { name: 'nai_read', arguments: JSON.stringify({ image: imageId }) }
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
      if (JSON.stringify(used).includes('data:image/')) errors.push('直出未经授权向对话模型发送图片')
      delta.content = ideaId
        ? '已使用所选方案出图。'
        : imageId
          ? '沿用了上一张图的种子。'
          : panel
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
  await click('继续', 7500).catch(() => {})
  await page
    .getByRole('button', { name: '关闭', exact: true })
    .first()
    .click({ timeout: 1100 })
    .catch(() => {})
  if (!standard) await click('标准模式')
  if (world) {
    await page.getByText('世界创作', { exact: true }).first().waitFor()
    await page.getByText('NovelAI 画台', { exact: true }).first().waitFor()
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
  async function firstDrawing() {
    await composer.click()
    await page.keyboard.insertText('画一张山巅的观星台，木屋里有暖光，天空要有银河')
    await page.keyboard.press('Enter')
    const tail = page.locator('.ni-tail .ni-drawing').first()
    await page.getByText('观星台已保存到画库。', { exact: true }).first().waitFor({ timeout: 20000 })
    assert.deepEqual(errors, [])
    await tail.locator('img').waitFor()
    return tail
  }
  if (chatOnly) {
    if (general) {
      await page.getByText(presetName, { exact: true }).first().waitFor()
      await page.getByRole('button', { name: 'NovelAI', exact: true }).first().waitFor()
      await composer.click()
      await page.keyboard.insertText('用 NovelAI 只查看当前画稿，不要出图')
      await page.keyboard.press('Enter')
      await page.getByText('已读取画台，未提交生成。', { exact: true }).first().waitFor({ timeout: 20000 })
      assert.deepEqual(errors, [])
      assert.equal(existsSync(join(home, 'submitted.txt')), false)
      await page
        .locator('.ni-tail')
        .getByRole('button', { name: /查看画台/ })
        .last()
        .click()
      await page.locator('.nai .ni-desk').first().waitFor()
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      console.log(presetName, '· tools · read draft · open desk · direct disabled')
    }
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
    const sent = requests
    await tail.getByRole('button', { name: '继续改' }).click()
    await composer.getByText('沿用这张图', { exact: true }).first().waitFor()
    assert.match(await composer.textContent(), /再画一张/)
    assert.equal(requests, sent)
    await page.keyboard.press('End')
    await page.keyboard.insertText('把银河换成晨光')
    await page.keyboard.press('Enter')
    await page.getByText('沿用了上一张图的种子。', { exact: true }).first().waitFor({ timeout: 15000 })
    assert.deepEqual(errors, [])
    const last = page.locator('.ni-tail .ni-drawing').last()
    await last.getByText('观星台的晨光', { exact: true }).waitFor()
    await last.getByText(/Seed 314159/).waitFor()
    const downloaded = page.waitForEvent('download')
    await last.getByRole('button', { name: '下载原图' }).click()
    assert.equal((await downloaded).suggestedFilename(), '观星台的晨光.png')
    await page.reload()
    await page.locator('.ni-tail .ni-drawing').last().getByText('观星台的晨光', { exact: true }).waitFor()
    await page.locator('.ni-dock:visible [aria-checked="true"]').first().waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\n')
    await click('打开画台')
    const desk = page.locator('.nai:visible').last()
    const brief = desk.getByLabel('创作构想', { exact: true })
    const excerpt = '“今晚能看到银河吗？”她轻轻地拉开了观星台的木门。'
    await brief.fill(excerpt)
    const direction = desk.getByLabel('构图方式', { exact: true })
    await direction.selectOption('excerpt')
    await desk.locator('.ni-version').filter({ hasText: /^v1$/ }).waitFor()
    assert.equal(await brief.inputValue(), excerpt)
    assert.equal(await direction.inputValue(), 'excerpt')
    await desk.getByRole('button', { name: '直接画 1 张' }).click()
    await page.getByText('选段配图已保存。', { exact: true }).first().waitFor({ timeout: 15000 })
    await page.locator('.ni-tail .ni-drawing').nth(2).locator('img').waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\ndirect\n')
    assert.equal(await page.locator('.ni-tail .ni-drawing').count(), 3)
    assert.equal(await desk.locator('.ni-modal').count(), 0)
    assert.equal(await desk.getByLabel('画面描述', { exact: true }).inputValue(), '')
    await desk.locator('.ni-stage-info').getByText('选段配图', { exact: true }).waitFor()
    await desk.getByRole('button', { name: '让 AI 构图' }).click()
    const drawIdea = desk.getByRole('button', { name: '用这份出图' })
    await drawIdea.waitFor()
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\ndirect\n')
    await drawIdea.click()
    await page.getByText('已使用所选方案出图。', { exact: true }).first().waitFor({ timeout: 15000 })
    await page.locator('.ni-tail .ni-drawing').last().getByText('月色', { exact: true }).waitFor()
    await desk.locator('.ni-stage-info').getByText('月色', { exact: true }).waitFor()
    assert.equal(await desk.getByLabel('画面描述', { exact: true }).inputValue(), '')
    assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\ndirect\ndirect\n')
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
      assert.equal(readFileSync(join(home, 'submitted.txt'), 'utf8'), 'direct\ndirect\ndirect\ndirect\n')
      console.log(presetName, '· image attachment · manual send · no regeneration')
    }
    assert.deepEqual(errors, [])
    console.log(
      'DSH Web verified · empty session · draw · follow-up · download · reload · excerpt · chosen idea · draft protection'
    )
  } else {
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
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      await toggle.click()
      await desk.getByRole('button', { name: '直接画 1 张' }).waitFor()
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
      await desk.locator('.ni-modal').getByRole('button', { name: '复用参数' }).waitFor()
      await page.keyboard.press('Escape')
      await desk.locator('.ni-modal').waitFor({ state: 'detached' })
      await toggle.click()
      await desk.getByRole('button', { name: '直接画 1 张' }).waitFor({ state: 'detached' })
      await desk.getByRole('button', { name: '从本机导入图片', exact: true }).click()
      const file = page.waitForEvent('filechooser')
      await desk.getByRole('button', { name: '从本机导入', exact: true }).click()
      await (await file).setFiles('assets/midnight.webp')
      await desk.getByRole('button', { name: 'AI 看图', exact: true }).click({ timeout: 20000 })
      await desk.getByRole('button', { name: '分享给当前模型' }).click()
      await page.getByText('已收到分享的图片副本。', { exact: true }).first().waitFor({ timeout: 16000 })
      assert.ok(vision)
      const sent = requests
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
