// After a deploy: waits until the site serves the new version, then checks that it works.
// Exit 0: fine. Exit 1: the new version is up but broken (roll back). Exit 2: it never appeared (leave it alone).
// Usage: node live.mjs <site url> <version> [minutes to wait]
const [, , base, version, minutes = '8'] = process.argv
const site = base.replace(/\/$/, '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const every = Number(process.env.POLL_MS ?? 10000)
const get = (url) => fetch(url, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(20000) })

const until = Date.now() + Number(minutes) * 60000
let seen = 'nothing'
while (true) {
  try { const r = await get(`${site}/version.json?t=${Date.now()}`); seen = r.ok ? (await r.json()).version : `HTTP ${r.status}` } catch (e) { seen = e.message }
  if (seen === version) break
  if (Date.now() > until) { console.log(`::error::${site} still serves ${seen}, not ${version}`); process.exit(2) }
  await sleep(every)
}
console.log(`${site} serves ${version}`)

// Three tries each: one dropped connection must not undo a good deploy
async function expect(url, status, test = () => true) {
  let last
  for (let i = 0; i < 3; i++) {
    try { const r = await get(url); const body = await r.text(); if (r.status === status && test(body)) return body; last = r.status === status ? 'unexpected content' : `HTTP ${r.status}` } catch (e) { last = e.message }
    await sleep(every / 2)
  }
  problems.push(`${url}: ${last}`)
  return ''
}
const problems = []
const isPage = (b) => /<title>[^<]*\S/.test(b) && b.length > 500
const home = await expect(site + '/', 200, isPage)
await expect(`${site}/no-such-page-${version.slice(0, 8)}`, 404)
const assets = [...new Set([...home.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="(\/[^"/][^"]*\.(?:js|css))"/g)].map((m) => m[1]))].slice(0, 15)
const pages = [...new Set([...home.matchAll(/<a\b[^>]*?href="(\/[^"/#?][^"#?.]*)"/g)].map((m) => m[1]))].slice(0, 15)
await Promise.all([...assets.map((a) => expect(site + a, 200)), ...pages.map((p) => expect(site + p, 200, isPage))])
for (const p of problems) console.log(`::error::${p}`)
console.log(`Checked home, 404, ${assets.length} assets, ${pages.length} pages: ${problems.length} problem(s)`)
process.exit(problems.length ? 1 : 0)
