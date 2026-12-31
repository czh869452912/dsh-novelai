import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { normalizeTag, type TagMatch } from '../core/tags.js'

const chinese: Record<string, string> = {
  'blue hair': '蓝发 蓝头发',
  'red hair': '红发',
  'long hair': '长发',
  'short hair': '短发',
  'purple hair': '紫发',
  'pink hair': '粉发',
  'white hair': '白发',
  'black hair': '黑发',
  'blonde hair': '金发',
  'blue eyes': '蓝眼睛 蓝眼',
  'red eyes': '红眼睛 红眼',
  'green eyes': '绿眼睛 绿眼',
  'purple eyes': '紫眼睛 紫眼',
  'looking at viewer': '看向观众 看镜头',
  '1girl': '一个女孩',
  '1boy': '一个男孩',
  solo: '单人',
  smile: '微笑',
  sky: '天空',
  cloud: '云',
  sunset: '日落 夕阳',
  'starry sky': '星空',
  night: '夜晚',
  rain: '雨',
  snow: '雪',
  'white background': '白色背景 白底',
  'simple background': '简单背景',
  'from behind': '背影 背面',
  'from side': '侧面',
  profile: '侧脸',
  'full body': '全身',
  'upper body': '上半身',
  'close-up': '特写',
  'character sheet': '角色设定图 设定页',
  'multiple views': '多视角 三视图',
  'expression chart': '表情表',
  armor: '盔甲 铠甲',
  boots: '靴子',
  sword: '剑',
  cape: '披风',
  'watercolor (medium)': '水彩',
  backlighting: '逆光',
  'depth of field': '景深'
}

// The snapshot is ordered by tag use. Search its normalized compact text
// lazily instead of retaining a large object graph for every indexed alias.
let catalog: string | undefined
const cache = new Map<string, TagMatch[]>()
const column = (v: string) => (v.startsWith('"') ? v.slice(1, -1).replaceAll('""', '"') : v)
export function localTags(query: string): TagMatch[] {
  const q = normalizeTag(query)
  if (!q || q.length > 60) return []
  const known = cache.get(q)
  if (known) return known
  catalog ??= gunzipSync(readFileSync(new URL('../../assets/tags/danbooru.csv.gz', import.meta.url)))
    .toString('utf8')
    .toLowerCase()
    .replaceAll('_', ' ')
  const hits = new Map<string, { score: number; match: TagMatch }>()
  function add(tag: string, terms: string[], count = 0) {
    const zh = Object.hasOwn(chinese, tag) ? chinese[tag] : undefined
    const keys = [tag, ...terms, ...(zh?.split(' ') ?? [])]
    const score = keys.includes(q)
      ? tag === q
        ? 0
        : 1
      : tag.startsWith(q)
        ? 2
        : keys.some((s) => s.startsWith(q))
          ? 3
          : keys.some((s) => s.includes(' ' + q))
            ? 4
            : 5
    if (score < 5 && !hits.has(tag))
      hits.set(tag, {
        score,
        match: { tag, source: 'local', ...(zh ? { zh } : {}), ...(count ? { count } : {}) }
      })
  }
  if (/\p{Script=Han}/u.test(q)) {
    for (const [name, zh] of Object.entries(chinese)) if (zh.includes(q)) add(name, [])
  }
  let cursor = 0
  while (cursor < catalog.length) {
    const found = catalog.indexOf(q, cursor)
    if (found === -1) break
    const a = catalog.lastIndexOf('\n', found) + 1
    const b = catalog.indexOf('\n', found)
    const line = catalog.slice(a, b < 0 ? undefined : b).trim()
    cursor = b < 0 ? catalog.length : b + 1
    const row = /^("(?:[^"]|"")*"|[^,]+),\d+,(\d+),(.*)$/.exec(line)
    if (row) add(column(row[1]), column(row[3]).split(','), Number(row[2]))
  }
  const list = [...hits.values()]
    .sort((a, b) => a.score - b.score || (b.match.count ?? 0) - (a.match.count ?? 0))
    .slice(0, 24)
    .map((v) => v.match)
  if (cache.size >= 160) cache.delete(cache.keys().next().value!)
  cache.set(q, list)
  return list
}

export function mergeTags(query: string, local: TagMatch[], official: string[], limit: number) {
  const byTag = new Map(local.map((row) => [normalizeTag(row.tag), row]))
  const matches = new Map<string, TagMatch>()
  const exact = byTag.get(normalizeTag(query))
  if (exact) matches.set(normalizeTag(query), exact)
  for (const tag of official) {
    const key = normalizeTag(tag)
    if (!key) continue
    const row = byTag.get(key)
    matches.set(key, { ...row, tag: tag.replaceAll('_', ' '), source: row ? 'both' : 'novelai' })
  }
  for (const [key, row] of byTag) if (!matches.has(key)) matches.set(key, row)
  return [...matches.values()].slice(0, limit)
}
