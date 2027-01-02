import React, { useEffect, useState } from 'react'
import { History, RotateCcw } from 'lucide-react'
import { maxComicVersions, type ComicBook, type ComicPage, type ComicVersion } from '../../core/comic.js'
import { ModalBox, Select, useDesk } from '../ui.js'
import { Paper, useArtwork } from './Paper.js'

function PreviousPage({ page }: { page: ComicPage }) {
  const { art, loading, failed, reload } = useArtwork(page)
  return (
    <>
      {failed && <button onClick={reload}>图片加载失败，重试</button>}
      {loading && <small>加载图片…</small>}
      <div className="ni-export-paper">
        <Paper page={page} art={art} lettered />
      </div>
      {page.panels.map((panel, i) => (
        <div key={panel.id} className="ni-stack ni-tight ni-comic-section">
          <b>
            第 {i + 1} 格 · {panel.title || '未命名'} · {panel.selected ? '已选图' : '待选图'}
          </b>
          <p className="ni-pre">{panel.prompt || '未填写画面描述'}</p>
          {panel.lines.map((line) => (
            <small key={line.id}>
              {line.speaker || '旁白'}　{line.text}
            </small>
          ))}
        </div>
      ))}
    </>
  )
}

export function Versions({
  rev,
  current,
  close,
  restored
}: {
  rev: number
  current: string
  close: () => void
  restored: (page: string) => void
}) {
  const { api, busy, session, run, note } = useDesk()
  const [base] = useState(rev)
  const [items, set] = useState<ComicVersion[]>()
  const [snapshot, read] = useState<{ from: number; book: ComicBook }>()
  const [id, choose] = useState(current)
  const [loading, load] = useState(false)
  useEffect(() => {
    let live = true
    run(async () => {
      const list = await api<ComicVersion[]>({ op: 'comicVersions' })
      if (live) set(list)
    })
    return () => {
      live = false
    }
  }, [api])
  const page = snapshot?.book.pages.find((p) => p.id === id) ?? snapshot?.book.pages[0]
  const stale = base !== rev || session.snapshot().dirty
  function inspect(from: number) {
    load(true)
    run(async () => {
      try {
        read({ from, book: await api<ComicBook>({ op: 'comicVersion', rev: from }) })
      } finally {
        load(false)
      }
    })
  }
  function restore() {
    if (!snapshot || stale) return
    run(async () => {
      await session.mutate({ op: 'comicRestore', from: snapshot.from, rev: base })
      restored(page?.id ?? '')
      close()
      note('已恢复为新版本，原稿可在漫画版本中找回')
    })
  }
  return (
    <ModalBox
      title={snapshot ? '预览漫画 v' + snapshot.from : '漫画版本'}
      close={close}
      footer={
        snapshot && (
          <>
            <button disabled={busy} onClick={() => read(undefined)}>
              返回列表
            </button>
            <button className="ni-primary" disabled={busy || stale} onClick={restore}>
              <RotateCcw />
              恢复为新版本
            </button>
          </>
        )
      }
    >
      <div className="ni-stack">
        {stale && (
          <p role="alert" className="ni-warning">
            漫画已有更新，请关闭后重新查看版本。
          </p>
        )}
        {snapshot ? (
          <>
            <p>
              恢复整部漫画的 {snapshot.book.pages.length} 页和 {snapshot.book.cast.length}{' '}
              张角色卡，包含选片、裁切和对白。画库与生成记录将保留。
            </p>
            {page && (
              <>
                <Select
                  label="预览漫画页"
                  options={Object.fromEntries(
                    snapshot.book.pages.map((p, i) => [
                      p.id,
                      '第 ' + (i + 1) + ' 页 · ' + (p.title || '未命名')
                    ])
                  )}
                  value={page.id}
                  onChange={choose}
                />
                <PreviousPage page={page} />
              </>
            )}
          </>
        ) : (
          <>
            <small>最近 {maxComicVersions} 个保存版本。点击旧版预览，恢复后会新增一个版本。</small>
            {!items && <p>正在读取版本…</p>}
            {items?.map((item) => (
              <button
                key={item.rev}
                disabled={loading || item.rev >= base}
                className="ni-row"
                onClick={() => inspect(item.rev)}
              >
                <History />
                <b>v{item.rev}</b>
                <span className="ni-grow ni-ellipsis">
                  {item.rev === base ? '当前 · ' : ''}
                  {item.label}
                </span>
                <small>
                  {item.pages} 页 · {new Date(item.created).toLocaleTimeString('zh-CN', { hour12: false })}
                </small>
              </button>
            ))}
          </>
        )}
      </div>
    </ModalBox>
  )
}
