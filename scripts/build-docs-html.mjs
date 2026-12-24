/*
 * Publishes docs/*.md as static pages for turboplm.com/docs.
 *
 * WHY THIS READS MARKDOWN RATHER THAN THE TSX. build-docs.mjs already walks the article AST
 * and its output is verified; converting that Markdown is a second, much smaller problem than
 * walking the AST twice with two emitters that can drift apart. The Markdown it reads is not
 * arbitrary — this script and build-docs.mjs are the only producer and consumer, so the set of
 * constructs is closed and enumerated in BLOCKS below. That is the whole reason a general
 * Markdown library is not needed, and also the reason an unrecognised construct must throw
 * rather than pass through: it would mean the two scripts have drifted.
 *
 * The pages are deliberately plain: no framework, no build step, no client JavaScript. They
 * inherit the landing page's own design tokens (copied below, light and dark) so docs and
 * marketing cannot look like two different products.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GROUPS } from './docs-groups.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'docs')
const OUT = join(ROOT, 'landing/docs')
const SITE = 'https://turboplm.com'

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Inline Markdown → HTML. Code spans are taken first so their contents are never re-parsed. */
function inline(s) {
  const code = []
  s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000${code.push(c) - 1}\u0000`)
  /*
   * Backslash escapes come out BEFORE the emphasis passes, not after.
   *
   * `\*` is a literal asterisk, but it still looks like one to the `[^*]+` inside the bold
   * pattern — so a bold run that contained an escaped asterisk never matched, and the page
   * shipped the `**` as visible text. That is exactly what build-docs.mjs produces for a step
   * titled "... STEP with colors (*.step *.stp)": it escapes the globs, correctly, and the
   * bold around them then failed to close. Parking each escape under a placeholder keeps it
   * out of the way of both passes; it is restored, escaped for HTML, at the end.
   */
  const lit = []
  s = s.replace(/\\([*_`[\]<>&])/g, (_, c) => `\u0001${lit.push(c) - 1}\u0001`)
  s = esc(s)
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, text, href) => {
    const external = /^https?:/.test(href)
    // Extensionless: Cloudflare Pages serves /docs/x and 308-redirects /docs/x.html to it.
    // Emitting .html would make every internal link a redirect — slower, and it splits the
    // ranking signals across two URLs for one page, which is the same reason landing's
    // sitemap.xml lists extensionless URLs only.
    const to = external ? href : href.replace(/\.md$/, '')
    return `<a href="${esc(to)}"${external ? ' rel="noopener"' : ''}>${text}</a>`
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => esc(lit[Number(i)]))
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(code[Number(i)])}</code>`)
}

/** The closed set of block constructs build-docs.mjs emits. */
const BLOCKS = ['h2', 'h3', 'ul', 'ol', 'note', 'warning', 'p']

function toHtml(md) {
  const lines = md.split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    if (line.startsWith('### ')) { out.push(`<h3>${inline(line.slice(4))}</h3>`); i++; continue }
    if (line.startsWith('## ')) {
      const text = line.slice(3)
      // A stable id so a section can be linked to directly from elsewhere.
      const id = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      out.push(`<h2 id="${id}">${inline(text)}</h2>`); i++; continue
    }
    if (line.startsWith('> [!NOTE]') || line.startsWith('> [!WARNING]')) {
      const kind = line.includes('NOTE') ? 'note' : 'warn'
      const buf = []
      i++
      while (i < lines.length && lines[i].startsWith('> ')) { buf.push(lines[i].slice(2)); i++ }
      out.push(`<aside class="callout ${kind}">${inline(buf.join(' '))}</aside>`)
      continue
    }
    if (/^- /.test(line)) {
      const buf = []
      while (i < lines.length && /^- /.test(lines[i])) { buf.push(lines[i].slice(2)); i++ }
      out.push(`<ul>${buf.map((b) => `<li>${inline(b)}</li>`).join('')}</ul>`)
      continue
    }
    if (/^\d+\. /.test(line)) {
      const buf = []
      while (i < lines.length && (/^\d+\. /.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) {
        if (/^\d+\. /.test(lines[i])) buf.push(lines[i].replace(/^\d+\. /, ''))
        // A continuation line is the `detail` of a Steps entry: it belongs to the item above.
        else buf[buf.length - 1] += ` ${lines[i].trim()}`
        i++
      }
      out.push(`<ol>${buf.map((b) => `<li>${inline(b)}</li>`).join('')}</ol>`)
      continue
    }
    out.push(`<p>${inline(line)}</p>`)
    i++
  }
  return out.join('\n')
}

// ---- collect every page ----
const pages = []
for (const [group] of GROUPS) {
  const dir = join(SRC, group)
  if (!existsSync(dir)) continue
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    const raw = readFileSync(join(dir, f), 'utf8')
    const title = (raw.match(/^# (.+)$/m) || [, f])[1]
    const afterTitle = raw.slice(raw.indexOf('\n', raw.indexOf('# ')) + 1)
    const summary = (afterTitle.match(/^\s*([^\n*#][^\n]*)$/m) || [, ''])[1].trim()
    const appRoutes = (raw.match(/^\*In the app: (.+)\*$/m) || [, ''])[1]
    const body = raw.slice(raw.indexOf('\n---\n') + 5)
    pages.push({ group, slug: f.replace(/\.md$/, ''), title, summary, appRoutes, body })
  }
}

const STYLE = `
:root{
  --bg:#ffffff; --bg-alt:#f6f8fb; --text:#111a28; --muted:#5b6a80; --line:#e3e8ef;
  --accent:#1e6fd9; --accent-soft:#e8f1fd; --ok:#1f9d55; --warn:#c47f0a;
  --radius:12px; --max:1180px;
  --font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
}
@media (prefers-color-scheme: dark){
  :root{ --bg:#0b1220; --bg-alt:#111a2b; --text:#e8edf5; --muted:#93a2b8; --line:#1e2a3d;
         --accent:#4d94f0; --accent-soft:#12233c; }
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font);line-height:1.65;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none} a:hover{text-decoration:underline}
header{position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.nav{max-width:var(--max);margin:0 auto;padding:0 24px;display:flex;align-items:center;justify-content:space-between;height:64px;gap:24px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:1.12rem;color:var(--text)}
.brand:hover{text-decoration:none}
.mark{width:28px;height:28px;border-radius:8px;background:var(--accent);color:#fff;display:grid;place-items:center;font-weight:800;font-size:15px}
.nav-links{display:flex;gap:22px;align-items:center;font-size:.94rem}
.nav-links a{color:var(--muted)} .nav-links a:hover{color:var(--text);text-decoration:none}
.layout{max-width:var(--max);margin:0 auto;padding:0 24px;display:grid;grid-template-columns:260px 1fr;gap:48px;align-items:start}
.side{position:sticky;top:88px;max-height:calc(100vh - 110px);overflow:auto;padding:28px 0;font-size:.9rem}
.side h4{margin:18px 0 6px;font-size:.74rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.side a{display:block;padding:3px 0;color:var(--muted);line-height:1.45}
.side a:hover{color:var(--text);text-decoration:none}
.side a.on{color:var(--accent);font-weight:600}
main{padding:34px 0 80px;min-width:0;max-width:760px}
h1{font-size:clamp(1.7rem,3.6vw,2.3rem);line-height:1.2;letter-spacing:-0.02em;margin:0 0 .4em}
h2{font-size:1.38rem;line-height:1.25;letter-spacing:-0.01em;margin:2.1em 0 .5em}
h3{font-size:1.06rem;margin:1.7em 0 .4em}
.lede{font-size:1.1rem;color:var(--muted);margin:0 0 1.4em}
code{background:var(--bg-alt);border:1px solid var(--line);border-radius:5px;padding:1px 5px;font-size:.88em}
.callout{border-left:3px solid var(--accent);background:var(--accent-soft);padding:12px 16px;border-radius:0 var(--radius) var(--radius) 0;margin:1.2em 0}
.callout.warn{border-left-color:var(--warn);background:color-mix(in srgb,var(--warn) 10%,transparent)}
ul,ol{padding-left:22px} li{margin:.3em 0}
.crumb{font-size:.86rem;color:var(--muted);margin-bottom:.9em}
.approutes{font-size:.86rem;color:var(--muted);border:1px solid var(--line);border-radius:var(--radius);padding:8px 12px;margin:0 0 1.6em;background:var(--bg-alt)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;margin:1em 0 2.4em}
.card{border:1px solid var(--line);border-radius:var(--radius);padding:14px 16px;background:var(--bg-alt)}
.card a{font-weight:600} .card p{margin:.35em 0 0;font-size:.9rem;color:var(--muted);line-height:1.5}
footer{border-top:1px solid var(--line);margin-top:40px;padding:26px 0;color:var(--muted);font-size:.88rem}
@media (max-width:900px){ .layout{grid-template-columns:1fr;gap:0} .side{position:static;max-height:none;border-bottom:1px solid var(--line)} }
`

function sidebar(currentGroup, currentSlug, depth) {
  const up = '../'.repeat(depth)
  let h = `<a href="${up}${up ? '' : './'}"${!currentSlug ? ' class="on"' : ''}>Documentation home</a>`
  for (const [g, label] of GROUPS) {
    const list = pages.filter((p) => p.group === g).sort((a, b) => a.title.localeCompare(b.title))
    if (!list.length) continue
    h += `<h4>${esc(label)}</h4>`
    for (const p of list) {
      const on = p.group === currentGroup && p.slug === currentSlug ? ' class="on"' : ''
      h += `<a href="${up}${p.group}/${p.slug}"${on}>${esc(p.title)}</a>`
    }
  }
  return h
}

function shell({ title, description, canonical, depth, group, slug, body }) {
  const up = '../'.repeat(depth)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(title)} · TurboPLM documentation</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${canonical}" />
<meta property="og:type" content="article" />
<meta property="og:title" content="${esc(title)} · TurboPLM documentation" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${canonical}" />
<meta property="og:image" content="${SITE}/og.png" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#ffffff" />
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0b1220" />
<style>${STYLE}</style>
</head>
<body>
<header><div class="nav">
  <a class="brand" href="${SITE}/"><span class="mark">T</span> TurboPLM</a>
  <nav class="nav-links">
    <a href="${SITE}/docs/">Docs</a>
    <a href="${SITE}/#pricing">Pricing</a>
    <a href="${SITE}/#selfhosted">Self-hosted</a>
    <a href="https://github.com/horatiumm-creator/turboplm" rel="noopener">GitHub</a>
    <a href="https://saas.turboplm.com/register" rel="noopener">Start free</a>
  </nav>
</div></header>
<div class="layout">
  <aside class="side">${sidebar(group, slug, depth)}</aside>
  <main>${body}</main>
</div>
<footer><div class="nav" style="height:auto;display:block">
  These pages are generated from TurboPLM's in-app help, so they are the same text the
  application shows. Source: <a href="https://github.com/horatiumm-creator/turboplm" rel="noopener">github.com/horatiumm-creator/turboplm</a>.
</div></footer>
</body>
</html>
`
}

// ---- article pages ----
let n = 0
for (const p of pages) {
  const groupLabel = (GROUPS.find(([g]) => g === p.group) || [, p.group])[1]
  const body =
    `<div class="crumb"><a href="../">Documentation</a> › ${esc(groupLabel)}</div>` +
    `<h1>${esc(p.title)}</h1>` +
    (p.summary ? `<p class="lede">${inline(p.summary)}</p>` : '') +
    (p.appRoutes ? `<p class="approutes">In the app: ${inline(p.appRoutes)}</p>` : '') +
    toHtml(p.body)
  const out = join(OUT, p.group, `${p.slug}.html`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, shell({
    title: p.title, description: p.summary || p.title,
    canonical: `${SITE}/docs/${p.group}/${p.slug}`,
    depth: 1, group: p.group, slug: p.slug, body,
  }))
  n++
}

// ---- index ----
let idx = `<h1>TurboPLM documentation</h1>
<p class="lede">How to use TurboPLM: the vocabulary, the screens, and the rules the server
enforces. Generated from the help built into the application, so these pages and the product
cannot drift apart.</p>`
for (const [g, label, blurb] of GROUPS) {
  const list = pages.filter((p) => p.group === g).sort((a, b) => a.title.localeCompare(b.title))
  if (!list.length) continue
  idx += `<h2 id="${g}">${esc(label)}</h2><p>${esc(blurb)}</p><div class="cards">`
  for (const p of list) {
    idx += `<div class="card"><a href="${p.group}/${p.slug}">${esc(p.title)}</a><p>${esc(p.summary)}</p></div>`
  }
  idx += `</div>`
}
mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, 'index.html'), shell({
  title: 'Documentation',
  description: 'How to use TurboPLM: parts, bills of materials, revisions, engineering change control, manufacturing and traceability.',
  canonical: `${SITE}/docs/`, depth: 0, group: null, slug: null, body: idx,
}))

console.log(`  wrote ${n} HTML pages + landing/docs/index.html`)
