import { PNG } from 'pngjs'
import { emptyRecipe } from '../dist/core/recipe.js'
import { Library } from '../dist/server/library.js'
import { Studio } from '../dist/server/service.js'
import { NovelAI } from '../dist/server/transport.js'

export const key = 'local-fixture-token-not-a-real-key'
export function png(w = 64, h = 64, c = 160) {
  const p = new PNG({ width: w, height: h })
  p.data.fill(c)
  for (let i = 3; i < p.data.length; i += 4) p.data[i] = 255
  return PNG.sync.write(p)
}
export const draft = (extra = {}) => ({
  ...emptyRecipe(),
  width: 64,
  height: 64,
  prompt: 'lighthouse at noon',
  ...extra
})
export const image = (index = 0, w = 64, h = 64) => ({
  image: png(w, h).toString('base64'),
  index,
  seed: 100 + index
})
export const respond = (images = [image()]) => Response.json({ images })
export async function setup(t, http = async () => respond(), options = {}) {
  const db = new Library(options.file ?? ':memory:')
  const calls = []
  const studio = new Studio(
    db,
    new NovelAI(async (url, init) => {
      calls.push({ url, init })
      return http(url, init)
    }),
    options.token ?? key
  )
  t.after(() => studio.close())
  const call = (action, session = 'A') => studio.dispatch(session, action)
  await call({ op: 'state' })
  const save = (changes = {}, rev = 0, locks = []) => call({ op: 'save', rev, draft: draft(changes), locks })
  const preview = (rev = 1, upscale) => call({ op: 'preview', rev, upscale })
  const confirm = (ticket) => call({ op: 'confirm', ticket })
  const submit = async (rev = 1, upscale) => {
    await confirm((await preview(rev, upscale)).ticket)
    await studio.settle()
    return (await call({ op: 'state' })).jobs[0]
  }
  return { db, studio, call, save, preview, confirm, submit, calls }
}
