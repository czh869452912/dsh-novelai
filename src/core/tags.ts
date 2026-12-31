export type TagMatch = {
  tag: string
  source: 'local' | 'novelai' | 'both'
  zh?: string
  count?: number
}
export type TagResults = { matches: TagMatch[]; online: 'off' | 'ok' | 'unavailable' }

export const normalizeTag = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_]+/g, ' ')
    .trim()
export type Token = { start: number; end: number; query: string }
export function tagFragment(value: string) {
  return (
    value.length > 0 &&
    value.length <= 60 &&
    /[\p{L}]/u.test(value) &&
    !/[,，。\n\r!?！？;；:："'“”「」@{}[\]|<>\\\/]/u.test(value) &&
    value.split(/\s+/).length <= 5 &&
    !/[。.!?！？]$/.test(value) &&
    !/\p{Script=Han}{13}/u.test(value)
  )
}

// Only complete a short token up to the caret. Never send neighboring tags,
// quoted lettering or an in-progress IME composition to a lookup service.
export function tagAt(text: string, start: number, end = start): Token | undefined {
  if (start !== end || start < 1 || start > text.length) return
  let at = 0,
    quote = ''
  const pairs: Record<string, string> = { '"': '"', '“': '”', '「': '」', '‘': '’', "'": "'" }
  for (let i = 0; i < end; i++) {
    const c = text[i]
    if (c === '\\') {
      i++
      continue
    }
    if (quote) {
      if (c === quote) quote = ''
      continue
    }
    if (pairs[c] && (c !== "'" || !/\w/.test(text[i - 1] ?? ''))) {
      quote = pairs[c]
      continue
    }
    if (/[,，\n\r]/.test(c)) at = i + 1
    if (c === ':' && text[i + 1] === ':' && i + 1 < end) {
      at = i + 2
      i++
    }
  }
  if (quote || /[\p{L}\p{N}_]/u.test(text[end] ?? '')) return
  const prefix = text.slice(at, end).match(/^[\s{[]*(?:(?:artist:|source#|target#|mutual#)\s*)?/iu)?.[0] ?? ''
  at += prefix.length
  const query = text.slice(at, end).trim()
  if (!tagFragment(query) || (query.length < 2 && !/\p{Script=Han}/u.test(query))) return
  return { start: at, end, query }
}

export function replaceTag(value: string, token: Token, tag: string) {
  const head = value.slice(0, token.start) + tag.replaceAll('_', ' ')
  const rest = value.slice(token.end)
  if (/^(?:::|[}\]\n\r]|:[+-]?[\d.]+\))/.test(rest)) return { text: head + rest, caret: head.length }
  const nextComma = /^[ \t]*[,，][ \t]*/.exec(rest)
  if (nextComma) return { text: head + rest, caret: head.length + nextComma[0].length }
  const separator = /^[ \t]/.test(rest) ? ',' : ', '
  return {
    text: head + separator + rest,
    caret: head.length + separator.length + (rest.match(/^[ \t]*/)?.[0].length ?? 0)
  }
}
