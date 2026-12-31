import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Library } from '../dist/server/library.js'
import { Studio } from '../dist/server/service.js'
import { NovelAI } from '../dist/server/transport.js'
import { startStudio } from './studio.mjs'
import { key, image } from '../tests/helpers.mjs'

mkdirSync('.lab', { recursive: true })
const calls = [],
  issues = []
const api = new NovelAI(async (url, init) => {
  if (url.includes('suggest-tags?'))
    return Response.json({ tags: [{ tag: 'night sky' }, { tag: 'clear sky' }] })
  if (url.endsWith('/user/subscription')) {
    if (init.headers.Authorization === 'Bearer invalid-fixture')
      return new Response('hidden error detail', { status: 401 })
    assert.equal(init.headers.Authorization, 'Bearer ' + key)
    return Response.json({
      active: true,
      tier: 3,
      usage: { percent: 78, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 504 },
      trainingStepsLeft: { fixedTrainingStepsLeft: 800, purchasedTrainingSteps: 5 }
    })
  }
  const payload = JSON.parse(init.body)
  assert.equal(new URL(url).hostname, 'image.novelai.net')
  assert.equal(init.headers.Authorization, 'Bearer ' + key)
  calls.push(payload)
  const p = payload.parameters
  if (!p) return Response.json({ images: [image(0, 256, 256)] })
  return Response.json({
    images: Array.from({ length: p.n_samples }, (_, i) => ({
      ...image(i, p.width, p.height),
      seed: 1000000000 + i
    }))
  })
})
const studio = new Studio(new Library(':memory:'), api, '')
const app = await startStudio({ studio })
const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome' })
const page = await browser.newPage({
  locale: 'zh-CN',
  viewport: { width: 1440, height: 900 },
  colorScheme: 'light',
  reducedMotion: 'reduce'
})
page.on('pageerror', (e) => issues.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error') issues.push(m.text().slice(0, 200))
})
page.on('request', (req) => {
  if (!req.url().startsWith(app.url) && !req.url().startsWith('data:') && !req.url().startsWith('blob:'))
    issues.push('unexpected request')
})
page.setDefaultTimeout(6000)
const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const click = (name) => button(name).first().click()
const input = (name) => page.getByLabel(name, { exact: true })
const wait = (s) => page.getByText(s, { exact: true }).first().waitFor()
const size = async (width, height) => {
  await page.setViewportSize({ width, height })
  await page.waitForTimeout(130)
}
const shot = async (name) => {
  await page
    .locator('.ni-toast button')
    .first()
    .click({ timeout: 200 })
    .catch(() => {})
  await page.screenshot({ path: '.lab/' + name + '.png', animations: 'disabled' })
}
async function fit(tag) {
  const bad = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.nai,.ni-work,.ni-editor,.ni-panel,.ni-title,.ni-tabs,.ni-footer,.ni-quick,.ni-stack,.ni-row,.ni-bar,.ni-frames,.ni-modal-body,.ni-modal-foot,.ni-grid,.ni-nav,.ni-stage-bar,.ni-between'
      )
    )
      .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 3)
      .map(
        (e) => e.className + ' ' + e.scrollWidth + ' / ' + e.clientWidth + ' · ' + e.textContent.slice(0, 60)
      )
  )
  if (bad.length) issues.push({ tag, bad })
}
async function chooseFile(buttonName, path) {
  const loaded = page.waitForEvent('filechooser')
  await click(buttonName)
  await (await loaded).setFiles(path)
}
async function selectTab(name) {
  await page
    .locator('.ni-tabs')
    .getByRole('button', { name: new RegExp(name) })
    .click()
}
async function generate() {
  await click(/预览并生成/)
  await click('查询 Anlas 余额')
  await wait('局部重绘、多张输出可能消耗 Anlas，请确认设置。')
  assert.equal(calls.length, 0)
  await click(/确认生成 \d+ 张/)
  await page
    .locator('.ni-stage-info')
    .getByText(/Seed 100/)
    .first()
    .waitFor({ timeout: 10000 })
}
try {
  await page.goto(app.url)
  await input('画面描述').waitFor()
  assert.equal(await page.locator('.ni-brief, .ni-direct-panel, .ni-opus').count(), 0)
  assert.equal(await page.getByLabel('创作构想').count(), 0)
  assert.equal(await page.getByText(/AI 润色|让 AI 构图|复制构图请求/).count(), 0)
  await fit('desktop')
  await shot('web-light')
  await click('切换夜间')
  await click('载入示例')
  await page.locator('.ni-version').filter({ hasText: /^v1$/ }).waitFor()
  await fit('night')
  await shot('web-example')
  for (const w of [1000, 820, 790, 684, 640, 620, 500, 390, 360, 320]) {
    await size(w, w === 320 ? 640 : 850)
    await fit('width ' + w)
    if (w === 390 || w === 684) await shot('web-' + w)
  }
  await size(320, 680)
  await click('展开画布')
  await click('放大')
  await click('缩小')
  await click('收起画布')
  await selectTab('角色')
  assert.equal(await page.getByText('让 AI 拆分角色').count(), 0)
  await click('添加角色')
  await input('角色名').fill('林岚')
  await input('角色描述').fill('woman, red coat')
  await page.getByRole('switch', { name: '手动定位角色' }).click()
  await input('角色位置图').click({ position: { x: 28, y: 60 } })
  await fit('character')
  await shot('web-character')
  await selectTab('参数')
  await click('High')
  await input('宽度').fill('128')
  await input('高度').fill('128')
  await input('步数').fill('17')
  await input('种子').fill('23')
  await page.locator('.ni-panel .ni-seg').getByRole('button', { name: '2', exact: true }).click()
  await fit('settings')
  await shot('web-settings')
  await selectTab('参考图')
  await fit('references')
  await click('选择底图')
  await chooseFile('从本机导入', 'assets/icon.png')
  await click('绘制蒙版')
  const canvas = input('绘制区域')
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + 30, box.y + 36)
  await page.mouse.down()
  await page.mouse.move(box.x + 96, box.y + 66, { steps: 10 })
  await page.mouse.up()
  await click('撤销')
  await click('重做')
  await fit('mask')
  await shot('web-mask')
  await click('应用蒙版')
  await wait('局部重绘')
  await fit('mask applied')
  await click(/预览并生成/)
  await wait('先连接 NovelAI')
  await fit('preview mobile')
  await shot('web-preview')
  assert.equal(calls.length, 0)
  await click('先连接 NovelAI')
  await click('测试标签服务')
  await wait('标签服务可用')
  await input('NovelAI API Token').fill('invalid-fixture')
  await click('验证令牌与余额')
  await page.getByText(/401 · 令牌验证失败/).waitFor()
  assert.ok(!(await page.locator('.ni-modal').innerText()).includes('hidden error detail'))
  await input('NovelAI API Token').fill(key)
  await click('验证令牌与余额')
  await wait('805 Anlas')
  await wait('V5 额度剩余 78%')
  await page.getByText(/Opus 订阅有效/).waitFor()
  await fit('mobile Opus')
  assert.equal(calls.length, 0)
  await click('本次会话使用')
  await size(1140, 890)
  await generate()
  assert.equal(calls[0].action, 'infill')
  assert.equal(calls[0].parameters.width, 128)
  assert.equal(calls[0].parameters.steps, 17)
  assert.equal(calls[0].parameters.n_samples, 2)
  assert.ok(calls[0].parameters.mask)
  assert.equal(calls.length, 1)
  await size(320, 680)
  await fit('mobile result')
  const seedOnStage = page.locator('.ni-stage-info .ni-seed')
  assert.equal(await seedOnStage.textContent(), 'Seed 1000000000')
  assert.ok(
    await seedOnStage.evaluate(
      (e) =>
        e.scrollWidth <= e.clientWidth + 1 &&
        e.getBoundingClientRect().right <= e.closest('.ni-picture-meta').getBoundingClientRect().right + 1
    )
  )
  await size(640, 790)
  await fit('narrow result')
  assert.ok(
    await seedOnStage.evaluate(
      (e) =>
        e.scrollWidth <= e.clientWidth + 1 &&
        e.getBoundingClientRect().right <= e.closest('.ni-picture-meta').getBoundingClientRect().right + 1
    )
  )
  await size(1140, 890)
  await click('生成记录')
  await wait('局部重绘 · 已完成')
  await page.locator('.ni-modal .ni-image-btn').first().click()
  await wait('下载 PNG')
  await page.locator('.ni-result-overview .ni-spec').waitFor()
  await wait('实际提示词')
  await wait('实际排除词')
  const info = await page.locator('.ni-spec').innerText()
  assert.match(info, /17 步/)
  assert.match(info, /128 × 128 · 2 张/)
  assert.match(info, /1000000000/)
  await fit('result details')
  await click('关闭')
  await click('移除蒙版')
  await selectTab('画面')
  await input('画面描述').fill('forest, sky')
  await click('查标签')
  await input('查询标签').fill('sky')
  await click('查询')
  await click('night sky')
  assert.match(await input('画面描述').inputValue(), /night sky/)
  await click('片段')
  await click('新建片段')
  await page.getByPlaceholder('例如，柔和逆光').fill('试验光线')
  await click('保存片段')
  await wait('试验光线')
  await click('关闭')
  await page.locator('.ni-nav').getByText('方案', { exact: true }).click()
  await click('体验方案审阅')
  await click('载入两份示例方案')
  await wait('示例 · 山谷远景')
  await fit('ideas')
  await shot('web-ideas')
  await click('对比方案')
  await wait('返回审阅')
  await fit('proposal comparison')
  await click('返回审阅')
  await page.getByRole('checkbox', { name: '宽度' }).uncheck()
  await page.getByRole('checkbox', { name: '高度' }).uncheck()
  await click(/采纳 1 项/)
  await page.locator('.ni-proposal').waitFor({ state: 'detached' })
  assert.match(await input('画面描述').inputValue(), /observatory/)
  await click('画库')
  await wait('导入')
  await fit('gallery')
  await page.locator('.ni-thumb').first().getByTitle('收藏').click()
  await page.locator('.ni-seg').getByText('全部', { exact: true }).click()
  if ((await page.locator('.ni-thumb').count()) < 2) await page.locator('.ni-thumb').nth(1).waitFor()
  await button('加入对比').first().click()
  await page.locator('.ni-thumb .ni-block').nth(1).click()
  await wait('画面对比')
  await input('对比位置').fill('70')
  await click('交换')
  await click('对比参数')
  await wait('生成参数对比')
  await click('关闭')
  await page.locator('.ni-nav').getByText('画稿', { exact: true }).click()
  await selectTab('参数')
  assert.equal(await input('宽度').inputValue(), '128')
  await page.getByTitle('画稿版本').click()
  await wait('画稿版本')
  await click('关闭')
  await click('新画稿')
  await click('新建画稿')
  await page.locator('.ni-modal-foot').waitFor({ state: 'detached' })
  await selectTab('画面')
  await input('画面描述').fill('cottage')
  await page
    .locator('.ni-version')
    .filter({ hasText: /^v\d+$/ })
    .waitFor()
  await page.reload()
  await input('画面描述').waitFor()
  assert.equal(await input('画面描述').inputValue(), 'cottage')
  await size(320, 640)
  await fit('manual editor')
  await click('查看实际提示词')
  assert.match(await page.locator('.ni-modal').innerText(), /cottage/)
  await click('关闭')
  assert.equal(calls.length, 1)
  assert.deepEqual(issues, [])
  console.log(
    'Chrome · 320–1440 px · themes, roles, mask, preview, mock generation, tags, snippets, merge, gallery, persistence, prompt and result details OK'
  )
} catch (e) {
  console.error(issues)
  await shot('web-error')
  console.error((await page.locator('body').innerText()).slice(-860))
  throw e
} finally {
  await browser.close()
  await app.close()
}
