import React from 'react'
import { createRoot } from 'react-dom/client'
import { Session } from './session.js'
import { App } from './App.js'
import type { Rpc } from '../core/recipe.js'
import css from './style.css'
import comicCss from './comic/comic.css'

const style = document.createElement('style')
style.textContent = css + comicCss
document.head.append(style)
const token = document.querySelector('meta[name=studio]')!.getAttribute('content')!
const rpc: Rpc = async (action) => {
  const res = await fetch('./api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio': token },
    body: JSON.stringify(action)
  })
  if (!res.ok) throw Error('无法连接本地画台，请重新加载')
  const result = await res.json()
  if (result.error) throw Error(result.error)
  return result.data
}
createRoot(document.getElementById('root')!).render(<App session={new Session({ rpc, demo: true })} />)
