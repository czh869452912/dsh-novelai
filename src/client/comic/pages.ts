import {
  maxLines,
  maxPanels,
  newLine,
  newPage,
  newPanel,
  selectImage,
  type ComicPage
} from '../../core/comic.js'

export function samplePage(): ComicPage {
  const shots = [
    ['银河', 'starry sky above the mountains, long shot', 1, 0, 10, 100, '小时候，我总爱问外婆，', 4, 11],
    [
      '望远镜',
      'a brass telescope on a wooden roof, low angle',
      0,
      8,
      52,
      176,
      '「哪颗星离我们最近？」',
      20,
      6
    ],
    ['回答', 'milky way, drifting clouds, night sky', 2, 97, 53, 216, '「往下看。」', 95, 92],
    [
      '回家',
      'wooden observatory in the valley, glowing windows, warm lights on the grass',
      0,
      50,
      89,
      100,
      '她每晚都给我留着那一颗。',
      91,
      91
    ]
  ] as const
  const page = newPage(
    shots.map(([title, prompt, index, x, y, zoom, text, left, top]) => {
      const p = newPanel(prompt)
      p.title = title
      selectImage(p, 'sample:' + index)
      Object.assign(p.picks[0], { x, y, zoom })
      p.lines.push({ ...newLine(text), x: left, y: top })
      return p
    })
  )
  page.title = '最近的星'
  page.style = 'night, cinematic lighting, anime background art'
  return page
}

// Local shorthand deliberately does not infer actions or upload prose.
export function scriptPage(source: string) {
  const rows = source
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!rows.length || rows.length > maxPanels) throw Error('请按一行一格输入 1 至 ' + maxPanels + ' 行画面')
  return newPage(
    rows.map((row, i) => {
      const [prompt, ...lines] = row.split(/[|｜]/).map((s) => s.trim())
      if (!prompt || prompt.length > 2400) throw Error('请检查第 ' + (i + 1) + ' 格的画面描述')
      const p = newPanel(prompt)
      p.lines = lines.filter(Boolean).map((entry, j) => {
        const match = /^([^：:]{1,60})[：:]\s*(.+)$/.exec(entry)
        const text = match?.[2] ?? entry
        if (j >= maxLines || text.length > 500)
          throw Error('每格最多 ' + maxLines + ' 条对白，每条不超过 500 字')
        return newLine(text, match?.[1], j)
      })
      return p
    })
  )
}
