// Checks the built site, file by file: every internal link, image, script and stylesheet must exist,
// every #anchor must be on the page it points to, and every page needs a title.
// Usage: node links.mjs <dist folder> [--warn-anchors] [--generated /a.json,/b.json]
// --generated names files that only exist after a deploy
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'

const dist = path.resolve(process.argv[2] ?? 'dist')
const warnAnchors = process.argv.includes('--warn-anchors')
const g = process.argv.indexOf('--generated')
const generated = g < 0 ? [] : (process.argv[g + 1] ?? '').split(',')
if (!existsSync(dist)) { console.error(`No built site at ${dist}`); process.exit(1) }

const pages = readdirSync(dist, { recursive: true }).map(String).filter((f) => f.endsWith('.html')).map((f) => f.split(path.sep).join('/'))
const isFile = (p) => existsSync(p) && statSync(p).isFile()
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"')
const unescape = (s) => { try { return decodeURIComponent(s) } catch { return s } }

// The same lookups GitHub Pages does: the file, the file with .html, the folder's index.html
function find(url) {
  const p = path.join(dist, unescape(url))
  return [p, p + '.html', path.join(p, 'index.html')].find(isFile)
}

const cache = new Map()
function read(file) {
  if (!cache.has(file)) {
    const raw = readFileSync(file, 'utf8')
    // Links inside comments, scripts and code listings are not links a reader can follow
    const html = raw.replace(/<!--[\s\S]*?-->/g, '').replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1</script>').replace(/<style\b[\s\S]*?<\/style>/gi, '')
    const ids = new Set([...html.matchAll(/\s(?:id|name)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((m) => decode(m[1] ?? m[2] ?? m[3])))
    cache.set(file, { raw, html, ids })
  }
  return cache.get(file)
}

const errors = new Map(), warnings = new Map()
const add = (to, msg, page) => to.set(msg, [...(to.get(msg) ?? []), page])
let links = 0

for (const page of pages) {
  const { raw, html } = read(path.join(dist, page))
  if (!/<title>[^<]*\S[^<]*<\/title>/i.test(raw)) add(errors, 'page has no title', page)
  for (const m of html.matchAll(/<(a|link|img|script|source|iframe|video|audio)\b([^>]*)>/gi)) {
    for (const a of m[2].matchAll(/(?:^|\s)(href|src|srcset)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const value = decode(a[2] ?? a[3] ?? a[4] ?? '').trim()
      const urls = a[1].toLowerCase() === 'srcset' ? value.split(/,\s+/).map((u) => u.trim().split(/\s+/)[0]) : [value]
      for (const url of urls) {
        if (!url || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) continue
        links++
        const [beforeHash, hash] = url.split('#')
        const target = beforeHash.split('?')[0]
        const full = target === '' ? '/' + page : target.startsWith('/') ? target : path.posix.join('/', path.posix.dirname(page), target)
        if (generated.includes(full)) continue
        const file = target === '' ? path.join(dist, page) : find(full)
        if (!file) { add(errors, `broken: ${target}`, page); continue }
        if (hash && hash !== 'top' && !hash.startsWith(':~:') && !hash.includes('=') && file.endsWith('.html') && !read(file).ids.has(unescape(hash)))
          add(warnAnchors ? warnings : errors, `missing anchor: ${target || '(same page)'}#${unescape(hash)}`, page)
      }
    }
  }
}
for (const need of ['index.html', '404.html']) if (!isFile(path.join(dist, need))) add(errors, `missing ${need}`, need)

const show = (map, kind) => { for (const [msg, on] of map) console.log(`::${kind}::${msg}  (on ${[...new Set(on)].slice(0, 3).join(', ')}${new Set(on).size > 3 ? ` and ${new Set(on).size - 3} more pages` : ''})`) }
show(warnings, 'warning'); show(errors, 'error')
console.log(`${pages.length} pages, ${links} internal links: ${errors.size} problem(s), ${warnings.size} warning(s)`)
process.exit(errors.size ? 1 : 0)
