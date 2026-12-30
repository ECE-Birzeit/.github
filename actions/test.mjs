// Tests the pipeline's own checks: a good site passes, and each kind of damage is caught.
// Run: npm ci --prefix actions/check-site && node --test actions/test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const here = import.meta.dirname
const run = (cmd, args, env = {}) => new Promise((done) => {
  const p = spawn(cmd, args, { env: { ...process.env, ...env } })
  let out = ''
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d))
  p.on('close', (code) => done({ code, out }))
})
const page = (body, head = '') => `<!doctype html><html><head><title>Test page</title><link rel="stylesheet" href="/s.css">${head}</head><body><h1 id="top-of-page">A page with enough text on it</h1>${body}${' '.repeat(500)}</body></html>`
function site(files = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'site-'))
  const all = { 'index.html': page('<a href="/a#part">A</a> <a href="#top">Top</a> <a href="https://example.com/x">Out</a>'), 'a.html': page('<p id="part">Part</p><img src="/i.svg">'), '404.html': page('Not found'), 's.css': 'body{margin:0}', 'i.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', ...files }
  for (const [f, c] of Object.entries(all)) if (c !== null) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), c) }
  return dir
}

const links = (files, ...more) => run('node', [`${here}/check-site/links.mjs`, site(files), ...more])
test('links: a good site passes', async () => { const r = await links(); assert.equal(r.code, 0, r.out) })
for (const [name, files, says] of [
  ['a dead link', { 'a.html': page('<p id="part"></p><a href="/gone">x</a>') }, /broken: \/gone/],
  ['a missing image', { 'i.svg': null }, /broken: \/i\.svg/],
  ['a missing anchor', { 'a.html': page('') }, /missing anchor: \/a#part/],
  ['a page with no title', { 'b.html': '<p>hello</p>' }, /no title/],
  ['no 404 page', { '404.html': null }, /missing 404\.html/],
]) test(`links: catches ${name}`, async () => { const r = await links(files); assert.equal(r.code, 1, r.out); assert.match(r.out, says) })
test('links: skips files made at deploy time', async () => { const r = await links({ 'b.html': page('<a href="/stats.json">x</a>') }, '--generated', '/stats.json'); assert.equal(r.code, 0, r.out) })

const browser = (files) => run('node', [`${here}/check-site/browser.mjs`, site(files)])
test('browser: a good site passes', async () => { const r = await browser(); assert.equal(r.code, 0, r.out) })
for (const [name, files, says] of [
  ['a script crash', { 'a.html': page('<script>nope()</script>') }, /script error: nope is not defined/],
  ['a component crash that is only logged', { 'a.html': page('<script>try { nope() } catch (e) { console.error(e) }</script>') }, /script error: nope is not defined/],
  ['a file a script asks for and misses', { 'a.html': page('<script>fetch("/data.json")</script>') }, /404 for \/data\.json/],
  ['an empty page', { 'a.html': '<title>x</title><body></body>' }, /page is empty/],
  ['sideways scrolling on phones', { 'a.html': page('<div style="width:900px">wide</div>') }, /\(phone\): scrolls sideways/],
]) test(`browser: catches ${name}`, async () => { const r = await browser(files); assert.equal(r.code, 1, r.out); assert.match(r.out, says) })

async function live(answer) {
  const server = createServer((q, s) => { const [code, body] = answer(new URL(q.url, 'http://x').pathname); s.writeHead(code); s.end(body) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const r = await run('node', [`${here}/verify-live/live.mjs`, `http://127.0.0.1:${server.address().port}`, 'abc', '0.02'], { POLL_MS: '100' })
  server.close(); return r
}
const home = page('<a href="/a">A</a>')
const good = (p) => p === '/version.json' ? [200, '{"version":"abc"}'] : p === '/' || p === '/a' ? [200, home] : p === '/s.css' ? [200, ''] : [404, 'no']
test('live: a good deploy is accepted', async () => { const r = await live(good); assert.equal(r.code, 0, r.out) })
test('live: a broken page asks for a rollback', async () => { const r = await live((p) => p === '/a' ? [500, ''] : good(p)); assert.equal(r.code, 1, r.out) })
test('live: a missing stylesheet asks for a rollback', async () => { const r = await live((p) => p === '/s.css' ? [404, ''] : good(p)); assert.equal(r.code, 1, r.out) })
test('live: a deploy that never appears does not', async () => { const r = await live((p) => p === '/version.json' ? [200, '{"version":"old"}'] : good(p)); assert.equal(r.code, 2, r.out) })
test('live: one dropped request does not', async () => { let n = 0; const r = await live((p) => p === '/a' && n++ === 0 ? [503, ''] : good(p)); assert.equal(r.code, 0, r.out) })

// A stand-in for gh: run 30 is current, 20's built site has expired, 10 is good
function restore(env = {}) {
  const bin = mkdtempSync(path.join(tmpdir(), 'gh-'))
  writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
case "$2" in
  */workflows/deploy.yml/runs*) printf '30 ccc\\n20 bbb\\n10 aaa\\n5 zzz\\n' ;;
  */runs/20/artifacts*) echo 0 ;;
  */artifacts*) echo 1 ;;
  */runs/5) echo zzz ;;
  */runs/99) ;;
esac`); chmodSync(path.join(bin, 'gh'), 0o755)
  return run('bash', [`${here}/restore/find-run.sh`], { PATH: `${bin}:${process.env.PATH}`, REPO: 'o/r', CURRENT: '30', RUN: '', LIVE: '', ...env })
}
test('restore: takes the newest good version that is still kept', async () => { const r = await restore(); assert.equal(r.out.trim(), '10 aaa-10') })
test('restore: a broken deploy goes back to the last good one', async () => { const r = await restore({ LIVE: 'ddd-40', CURRENT: '40' }); assert.equal(r.out.trim(), '30 ccc-30') })
test('restore: by hand, goes to the one before the live version', async () => { const r = await restore({ LIVE: 'ccc-30', CURRENT: '40' }); assert.equal(r.out.trim(), '10 aaa-10') })
test('restore: a second time goes further back, never forward', async () => { const r = await restore({ LIVE: 'aaa-10', CURRENT: '41' }); assert.equal(r.out.trim(), '5 zzz-5') })
test('restore: says so when nothing older is kept', async () => { const r = await restore({ LIVE: 'zzz-5', CURRENT: '42' }); assert.equal(r.code, 1, r.out); assert.match(r.out, /No earlier version/) })
test('restore: goes to a chosen run', async () => { const r = await restore({ RUN: '5' }); assert.equal(r.out.trim(), '5 zzz-5') })
test('restore: refuses a run that was not a good deploy', async () => { const r = await restore({ RUN: '99' }); assert.equal(r.code, 1, r.out) })
test('restore: refuses anything but a number', async () => { const r = await restore({ RUN: '5; ls' }); assert.equal(r.code, 1, r.out) })
