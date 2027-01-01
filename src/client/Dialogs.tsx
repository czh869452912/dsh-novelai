import React, { useEffect, useRef, useState } from 'react'
import { comicWarnings } from '../core/comic.js'
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Plug,
  Send,
  Wallet
} from 'lucide-react'
import {
  actionLabel,
  medium,
  modelLabel,
  opusStatus,
  samplers,
  type Balance,
  type Preview,
  type Recipe
} from '../core/recipe.js'
import { captions } from '../core/protocol.js'
import { IconButton, ModalBox, PictureImg, useDesk } from './ui.js'

function BalanceCheck({ token, preview }: { token?: string; preview?: Preview }) {
  const compact = !!preview
  const { api, state, run } = useDesk()
  const [loading, wait] = useState(false)
  const [result, set] = useState<Balance>()
  const hint = result && preview ? opusStatus(result, preview) : undefined
  const limit = result?.usage
  const [error, setError] = useState('')
  const seq = useRef(0)
  useEffect(() => {
    seq.current++
    set(undefined)
    setError('')
    wait(false)
  }, [token, state.connection])
  function query() {
    const id = ++seq.current
    wait(true)
    set(undefined)
    setError('')
    run(async () => {
      try {
        const data = await api<Balance>({ op: 'balance', token: token?.trim() || undefined })
        if (id === seq.current) set(data)
      } catch (e) {
        if (id === seq.current) setError(e instanceof Error ? e.message : '验证失败，请重试')
      } finally {
        if (id === seq.current) wait(false)
      }
    })
  }
  return (
    <div className="ni-stack ni-tight">
      <div className="ni-row ni-wrap">
        <button disabled={loading || (!token?.trim() && !state.configured)} onClick={query}>
          {loading ? <LoaderCircle className="ni-spin" /> : <Wallet />}
          {result ? '刷新余额' : compact ? '查询 Anlas 余额' : '验证令牌与余额'}
        </button>
        {result && <b>{(result.fixed + result.purchased).toLocaleString()} Anlas</b>}
      </div>
      {error ? (
        <div role="alert" className="ni-warning">
          {error}
        </div>
      ) : result ? (
        <>
          <small role="status">
            验证成功 · {result.active ? (result.tier === 3 ? 'Opus 订阅有效' : '订阅有效') : '无有效订阅'} ·
            固定 {result.fixed} / 已购 {result.purchased} ·{' '}
            {new Date(result.fetchedAt).toLocaleTimeString('zh-CN')}
          </small>
          {limit && result.active && result.tier === 3 && (
            <div className="ni-stack ni-tight">
              <div className="ni-between">
                <strong>V5 额度剩余 {limit.percent}%</strong>
                {limit.unavailable ? (
                  <small className="ni-danger">当前不可用</small>
                ) : limit.percent >= 100 ? (
                  <small>额度已满</small>
                ) : (
                  !!limit.nextPercentSeconds && (
                    <small>约 {Math.ceil(limit.nextPercentSeconds / 60)} 分钟恢复 1%</small>
                  )
                )}
              </div>
              <progress
                aria-label="V5 额度"
                style={{ accentColor: 'var(--accent)', width: '100%', height: '9px' }}
                max={100}
                value={Math.min(limit.percent, 100)}
              />
              {!!limit.purchased && <small>另有已购额度 {limit.purchased}%</small>}
            </div>
          )}
          {hint && <div className={hint.warn ? 'ni-warning' : 'ni-muted'}>{hint.text}</div>}
        </>
      ) : (
        !compact && <small>按需向 NovelAI 查询订阅和余额。测试不会保存输入的令牌或生成图片。</small>
      )}
    </div>
  )
}
export function Connection({ close, enableDirect = false }: { close: () => void; enableDirect?: boolean }) {
  const { state, session, run, note, busy, api } = useDesk()
  const [text, set] = useState('')
  const [visible, show] = useState(false)
  const [testing, test] = useState(false)
  const [verified, mark] = useState(false)
  function apply(token: string) {
    run(async () => {
      const next = await session.mutate({ op: 'connect', token })
      if (token && enableDirect) await session.mutate({ op: 'direct', enabled: true })
      set('')
      mark(false)
      note(
        token
          ? enableDirect
            ? '本会话已开启 Opus 直出'
            : '已为当前会话设置令牌'
          : next.configured
            ? '已恢复使用环境变量'
            : '已断开连接'
      )
      if (token) close()
    })
  }
  return (
    <ModalBox
      title="连接 NovelAI"
      close={close}
      footer={
        <>
          {state.connection === 'session' && <button onClick={() => apply('')}>清除令牌</button>}
          <button disabled={busy || !text.trim()} className="ni-primary" onClick={() => apply(text)}>
            <KeyRound />
            {enableDirect ? '连接并开启直出' : '本次会话使用'}
          </button>
        </>
      }
    >
      <div className="ni-stack">
        <div className="ni-inline ni-stack ni-tight">
          <div className="ni-row">
            <LockKeyhole />
            <b>
              {state.connection === 'environment'
                ? '已读取环境变量'
                : state.connection === 'session'
                  ? '会话令牌已设置'
                  : '未设置 API 令牌'}
            </b>
          </div>
          <p>在 NovelAI 账户设置中创建 Persistent API Token。请勿把令牌发到对话中。</p>
          {enableDirect && (
            <p>
              开启后，绘图会直接生成一张并同步画稿，无需再次确认。视觉模型会收到成图预览。每次检查 Opus 额度。
            </p>
          )}
          <a href="https://novelai.net/" target="_blank" rel="noreferrer">
            打开 NovelAI <ArrowUpRight />
          </a>
        </div>
        <label>
          Persistent API Token
          <div className="ni-row ni-pad-top">
            <input
              aria-label="NovelAI API Token"
              autoComplete="off"
              type={visible ? 'text' : 'password'}
              placeholder={state.configured ? '输入新令牌以替换' : '粘贴令牌，不含 Bearer'}
              maxLength={4096}
              spellCheck={false}
              value={text}
              onChange={(e) => set(e.target.value)}
            />
            <IconButton
              icon={visible ? EyeOff : Eye}
              label={visible ? '隐藏令牌' : '显示令牌'}
              onClick={() => show(!visible)}
            />
          </div>
        </label>
        <p className="ni-muted">
          手动输入的令牌仅保留在宿主进程内存中，按会话使用。重启后失效。也可在启动前设置{' '}
          <code>NOVELAI_TOKEN</code>，供这个宿主的本机画台会话使用。
        </p>
        <BalanceCheck token={text} />
        <button
          disabled={testing || !!text}
          onClick={() =>
            run(async () => {
              test(true)
              mark(false)
              try {
                await api({ op: 'suggest', model: state.draft.model, prompt: 'sky' })
                mark(true)
              } finally {
                test(false)
              }
            })
          }
        >
          {testing ? <LoaderCircle className="ni-spin" /> : verified ? <Check /> : <Plug />}
          {verified ? '标签服务可用' : '测试标签服务'}
        </button>
        <small>
          仅查询 “sky” 标签，不生成图片。此接口允许匿名查询，响应成功不能验证生成权限。实际生成费用以 NovelAI
          为准。
        </small>
      </div>
    </ModalBox>
  )
}
export function PromptSummary({ d }: { d: Recipe }) {
  const { prompt, negative } = captions(d)
  const { note, run } = useDesk()
  const heading = (label: string, value: string) => (
    <div className="ni-row ni-label">
      <b>{label}</b>
      {value && (
        <IconButton
          icon={Copy}
          label={'复制' + label}
          onClick={() =>
            run(async () => {
              await navigator.clipboard.writeText(value)
              note(label + '已复制')
            })
          }
        />
      )}
    </div>
  )
  return (
    <div className="ni-stack ni-tight">
      {heading('实际提示词', prompt)}
      <div className="ni-pre">{prompt || '空白'}</div>
      {d.characters
        .filter((c) => c.enabled)
        .map((c, i) => (
          <section key={i}>
            <b>
              {c.name || '角色 ' + (i + 1)} {d.useCoordinates && ' · ' + c.x + ', ' + c.y}
            </b>
            <div className="ni-pre">
              {c.prompt}
              {c.negative && !medium(d) && <small>排除 · {c.negative}</small>}
            </div>
          </section>
        ))}
      {heading('实际排除词', negative)}
      <div className="ni-pre">{negative || '空白'}</div>
      {medium(d) && <small>Medium 会忽略自定义排除词和引导重缩放。</small>}
    </div>
  )
}
export function GenerationSpecs({ d, upscale = false }: { d: Recipe; upscale?: boolean }) {
  return (
    <>
      <dl className="ni-spec">
        <dt>模型</dt>
        <dd>
          {modelLabel(d.model)}
          {medium(d) ? ' · Medium' : ''}
        </dd>
        <dt>输出</dt>
        <dd>
          {d.width} × {d.height} · {d.samples} 张
        </dd>
        {!upscale && (
          <>
            <dt>采样</dt>
            <dd>
              {samplers[medium(d) ? 'k_euler_ancestral' : d.sampler]} · {medium(d) ? 14 : d.steps} 步 ·{' '}
              {d.schedule}
            </dd>
            <dt>引导</dt>
            <dd>
              {d.guidance}
              {!medium(d) && ' · 重缩放 ' + d.rescale}
            </dd>
            <dt>种子</dt>
            <dd>{d.seed ?? '未知'}</dd>
            {d.source && (
              <>
                <dt>底图</dt>
                <dd>
                  变化 {d.strength} · 噪声 {d.noise} · 种子 {d.extraNoiseSeed}
                </dd>
              </>
            )}
            {d.mask && (
              <>
                <dt>重绘</dt>
                <dd>
                  {d.overlay ? '合成回原图' : '不合成'} · 未遮罩区 {d.inpaintStrength}
                </dd>
              </>
            )}
          </>
        )}
      </dl>
      {(d.source || d.references.length > 0) && (
        <div className="ni-row ni-wrap">
          {d.source && (
            <figure>
              <PictureImg thumb id={d.source} className="ni-square" />
              <figcaption>底图</figcaption>
            </figure>
          )}
          {d.mask && (
            <figure>
              <PictureImg thumb id={d.mask} className="ni-square" />
              <figcaption>蒙版</figcaption>
            </figure>
          )}
          {d.references.map((r, i) => (
            <figure key={i}>
              <PictureImg thumb id={r.image} className="ni-square" />
              <figcaption>
                {r.type} · {r.strength}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </>
  )
}
export function Confirm({
  preview: v,
  close,
  confirmed
}: {
  preview: Preview
  close: () => void
  confirmed: (id: string) => void
}) {
  const { state, session, run, note, modal, busy } = useDesk()
  const [loading, set] = useState(false)
  const stale =
    !!v.comic !== !!state.comic ||
    v.revision !== (v.comic ? state.comic?.rev : state.rev) ||
    (!!v.comic && session.snapshot().dirty)
  const page = state.comic?.book.pages.find((p) => p.id === v.comic?.page)
  const panel = page?.panels.find((p) => p.id === v.comic?.panel)
  const order = page?.panels.flatMap((p, i) =>
    p.lines.filter((l) => l.text.trim()).map((l) => '第 ' + (i + 1) + ' 格 · ' + (l.speaker || '旁白'))
  )
  function send() {
    if (loading || busy || stale) return
    if (!state.configured) {
      close()
      modal('connection')
      return
    }
    set(true)
    run(async () => {
      try {
        await session.mutate({ op: 'confirm', ticket: v.ticket })
        confirmed(v.ticket)
        note(v.comic ? '已提交一次请求，回图后可在漫画中选用' : '已提交一次请求，可继续编辑下一张画稿')
      } finally {
        set(false)
        close()
      }
    })
  }
  return (
    <ModalBox
      title={v.comic ? '确认生成 · ' + v.recipe.title : '确认' + actionLabel[v.action]}
      close={() => {
        if (!loading) close()
      }}
      footer={
        <>
          <button disabled={loading} onClick={close}>
            返回编辑
          </button>
          <button className="ni-primary" disabled={loading || busy || stale} onClick={send}>
            {loading ? <LoaderCircle className="ni-spin" /> : state.configured ? <Send /> : <KeyRound />}
            {state.configured
              ? v.action === 'upscale'
                ? '确认放大 2×'
                : '确认生成 ' + v.samples + ' 张'
              : '先连接 NovelAI'}
          </button>
        </>
      }
    >
      <div className="ni-stack">
        <div className="ni-warning ni-row">
          <AlertCircle />
          <span>
            {stale
              ? '画稿已改变，请关闭后重新预览。'
              : '本次将向 NovelAI 发送下方内容，可能消耗 Anlas。费用未知，不会自动重试。'}
          </span>
        </div>
        {v.comic && !stale && page && (
          <>
            <div className="ni-sheet ni-stack ni-tight">
              <b>
                {panel
                  ? '单格文生图 · ' + (panel.title || '当前镜头')
                  : '整页试稿 · ' + page.panels.length + ' 格'}
              </b>
              <small>
                {panel
                  ? '仅发送本格描述、角色与共用设置。主图和对白层留在本地，结果加入候选。'
                  : page.nativeText && order?.length
                    ? '原生带字 · ' + order.join(' → ')
                    : '仅排版 · 不发送对白层。试稿单独保存，保留各格主图。'}
              </small>
            </div>
            {comicWarnings(v.prompt, v.negative, v.recipe.characters).map((msg) => (
              <p role="alert" key={msg} className="ni-warning">
                {msg}
              </p>
            ))}
          </>
        )}
        {state.configured && <BalanceCheck preview={v} />}
        <GenerationSpecs d={v.recipe} upscale={v.action === 'upscale'} />
        {v.action !== 'upscale' && <PromptSummary d={v.recipe} />}
      </div>
    </ModalBox>
  )
}
