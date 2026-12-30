// Opens the built site's pages in Chrome, on a desktop and a phone screen, and fails on what a reader
// would notice: a script crash, a missing file, an empty page, or a phone page that scrolls sideways.
// Outside requests are blocked (so tests never count as visits) unless --allow names their host.
// Usage: node browser.mjs <dist folder> [--allow host,host] [--per-folder 60] [--generated /a.json]
// --generated names files that only exist after a deploy
import { createServer } from 'node:http'
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const arg = (name, or) => { const i = process.argv.indexOf(name); return i < 0 ? or : process.argv[i + 1] }
const dist = path.resolve(process.argv[2] ?? 'dist')
const allow = (arg('--allow', '') || '').split(',').filter(Boolean)
const generated = (arg('--generated', '') || '').split(',')
const perFolder = Number(arg('--per-folder', 60))
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2', pdf: 'application/pdf', wasm: 'application/wasm', ics: 'text/calendar' }
const isFile = (p) => existsSync(p) && statSync(p).isFile()

const server = createServer((req, res) => {
  let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { p = '/404' }
  const full = path.join(dist, path.posix.normalize(p))
  const file = [full, full + '.html', path.join(full, 'index.html')].find(isFile)
  res.writeHead(file ? 200 : 404, { 'content-type': TYPES[path.extname(file ?? '.html').slice(1)] ?? 'application/octet-stream' })
  res.end(readFileSync(file ?? path.join(dist, '404.html')))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`

// Every page, except those that only send the visitor elsewhere; very large folders of generated pages are sampled
const folders = {}
let redirects = 0, skipped = 0
for (const f of readdirSync(dist, { recursive: true }).map(String).filter((f) => f.endsWith('.html')).sort()) {
  const html = readFileSync(path.join(dist, f), 'utf8')
  if (/http-equiv=["']?refresh/i.test(html) || /location\.replace\(/.test(html) && html.length < 5000) { redirects++; continue }
  const url = '/' + f.split(path.sep).join('/').replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')
  ;(folders[url.split('/').slice(0, 3).join('/').replace(/\/[^/]*$/, '')] ??= []).push(url)
}
const urls = Object.values(folders).flatMap((list) => { skipped += Math.max(0, list.length - perFolder); return list.slice(0, perFolder) })

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
const problems = []
const queue = urls.flatMap((url) => [{ url, name: 'desktop', width: 1280, height: 800 }, { url, name: 'phone', width: 375, height: 812 }])
const total = queue.length

async function visit({ url, name, width, height }) {
  const found = new Set()
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })
  // No offline copies: every page must come from the build. Hidden, as in a browser without the feature
  await context.addInitScript(() => { delete Navigator.prototype.serviceWorker })
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url())
    return u.origin === origin || !u.protocol.startsWith('http') || allow.includes(u.hostname) ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => found.add(`script error: ${e.message.split('\n')[0]}`))
  // On a built site Vue catches a component's crash and only logs it, so look for errors in the console too
  const logged = []
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    for (const a of m.args()) logged.push(a.evaluate((x) => x instanceof Error ? x.message : '').then((e) => { if (e) found.add(`script error: ${e.split('\n')[0]}`) }, () => {}))
  })
  page.on('response', (r) => { if (r.url().startsWith(origin) && r.status() >= 400 && !url.startsWith('/404') && !generated.includes(new URL(r.url()).pathname)) found.add(`${r.status()} for ${r.url().slice(origin.length)}`) })
  try {
    await page.goto(origin + url, { waitUntil: 'load', timeout: 30000 })
    await page.waitForTimeout(300)
    const s = await page.evaluate(() => ({ text: document.body.innerText.trim().length, frames: document.querySelectorAll('iframe, canvas, svg').length, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }))
    if (s.text < 20 && !s.frames) found.add('page is empty')
    if (name === 'phone' && s.over > 2) found.add(`scrolls sideways by ${s.over}px`)
  } catch (e) { found.add(`did not load: ${e.message.split('\n')[0]}`) }
  await Promise.all(logged)
  await context.close()
  return [...found]
}
async function worker() {
  for (let job; (job = queue.shift());) {
    let found = await visit(job)
    if (found.length) found = await visit(job) // once more, so a slow moment on the test machine is not a failure
    for (const f of found) problems.push(`${job.url} (${job.name}): ${f}`)
  }
}
await Promise.all(Array.from({ length: 4 }, worker))
await browser.close(); server.close()
for (const p of problems.sort()) console.log(`::error::${p}`)
console.log(`${total} page views of ${urls.length} pages: ${problems.length} problem(s). Not opened: ${redirects} redirects, ${skipped} beyond ${perFolder} per folder`)
process.exit(problems.length ? 1 : 0)
