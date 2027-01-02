/*
 * Turns the in-app help centre into public documentation.
 *
 * The 42 articles under frontend/src/help/articles are the best writing in this project and
 * until now they could only be read by someone who had already installed and signed in to the
 * software — invisible to search engines, to anyone evaluating TurboPLM, and to the AI
 * assistants that are currently the single largest source of referrals to this repository.
 * This script publishes them, from the same source, so the two can never drift:
 *
 *   docs/<group>/<slug>.md   — Markdown, readable on GitHub and ingested by crawlers
 *   landing/docs/...         — static HTML for turboplm.com/docs (build-docs-html.mjs)
 *
 * WHY IT PARSES RATHER THAN PATTERN-MATCHES. The articles are TSX, and a regex over JSX
 * breaks on the first nested element — which is most of them, because the prose DSL is built
 * from inline components (Term inside UL inside P). This walks the real TypeScript AST, so
 * nesting, fragments and expression containers are handled by the compiler rather than by
 * hopeful string surgery. The project already depends on typescript, so this adds nothing.
 *
 * The DSL is a closed set (frontend/src/help/prose.tsx). Every component is mapped below. An
 * UNKNOWN component is a hard error, not a silent skip: a new prose component must be given a
 * Markdown spelling deliberately, or the published page quietly loses content that the in-app
 * page shows.
 */
import ts from '../frontend/node_modules/typescript/lib/typescript.js'
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GROUPS } from './docs-groups.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ARTICLES = join(ROOT, 'frontend/src/help/articles')
const OUT = join(ROOT, 'docs')


const txt = (s) => s.replace(/\s+/g, ' ')

/*
 * The parser hands JSX text over as it is written, entities included. Left alone they reach
 * turboplm.com escaped a second time, and the reader sees `part&rsquo;s`.
 */
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…',
  rsaquo: '›', rarr: '→', harr: '↔', times: '×',
}
const decode = (s) =>
  s.replace(/&(?:#(\d+)|([a-zA-Z]+));/g, (whole, code, name) => {
    if (code) return String.fromCodePoint(Number(code))
    if (ENTITIES[name] === undefined) throw new Error(`unknown entity ${whole} — add it to build-docs.mjs`)
    return ENTITIES[name]
  })

/** Escape the characters that would otherwise be read as Markdown syntax in running prose. */
const esc = (s) => s.replace(/([*_`[\]<>])/g, '\\$1')

/**
 * Render one JSX node to Markdown.
 *
 * `inline` matters: the same component renders differently in running text than as a block.
 * A UL inside a P has to stay on one line or the list swallows the paragraph.
 */
function render(node, ctx) {
  const { inline = false } = ctx

  // `.text`, NOT `.getText()`: getText() starts at getStart(), which skips leading trivia,
  // and for JsxText the leading whitespace IS the space between an inline element and the
  // word after it. Using getText() silently welds `<Path>cBOM</Path> tab` into `cBOM`tab.
  if (ts.isJsxText(node)) {
    const t = node.text
    // JSX collapses whitespace; a run that is only whitespace but spans a newline is a
    // formatting break in the source, not a space in the output.
    if (!t.trim()) return /\n/.test(t) ? '' : ' '
    return esc(decode(txt(t)))
  }

  // An `items` entry, or a child, may be a plain string rather than JSX.
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return esc(node.text)

  if (ts.isJsxExpression(node)) {
    if (!node.expression) return ''
    // The {' '} idiom: a deliberate space the formatter would otherwise eat.
    if (ts.isStringLiteral(node.expression)) return node.expression.text
    return renderChildren(node.expression, ctx)
  }

  if (ts.isJsxFragment(node)) return renderList(node.children, ctx)

  if (ts.isParenthesizedExpression(node)) return render(node.expression, ctx)

  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const open = ts.isJsxElement(node) ? node.openingElement : node
    const name = open.tagName.getText(ctx.src)
    const kids = ts.isJsxElement(node) ? renderList(node.children, ctx) : ''
    const attr = (n) => {
      const a = open.attributes.properties.find(
        (p) => ts.isJsxAttribute(p) && p.name.getText(ctx.src) === n,
      )
      if (!a || !a.initializer) return undefined
      if (ts.isStringLiteral(a.initializer)) return a.initializer.text
      if (ts.isJsxExpression(a.initializer)) return a.initializer.expression
      return undefined
    }

    switch (name) {
      // ---- inline ----
      case 'Em': return `*${kids.trim()}*`
      case 'Strong': return `**${kids.trim()}**`
      // Path/Field/Msg are UI locations and literal strings: code is the honest spelling.
      case 'Path': case 'Field': case 'Msg': return `\`${kids.trim().replace(/\\([*_`[\]<>])/g, '$1')}\``
      case 'Btn': return `**${kids.trim()}**`
      case 'Role': return `**${kids.trim()}**`
      case 'Term': {
        const word = attr('word')
        const body = kids.trim()
        return body ? `**${word}** — ${body}` : `**${word}**`
      }
      case 'Link': {
        const to = attr('to')
        const href = typeof to === 'string' ? to : '#'
        return `[${kids.trim()}](${docHref(href, ctx)})`
      }

      // ---- block ----
      case 'P': return block(kids.trim(), ctx)
      case 'H2': return block(`## ${kids.trim()}`, ctx)
      case 'H3': return block(`### ${kids.trim()}`, ctx)
      case 'UL': return block(items(attr('items'), ctx).map((i) => `- ${i}`).join('\n'), ctx)
      case 'OL': return block(items(attr('items'), ctx).map((i, n) => `${n + 1}. ${i}`).join('\n'), ctx)
      case 'Steps': return block(steps(attr('items'), ctx), ctx)
      // GitHub renders these callouts natively; they degrade to plain blockquotes elsewhere.
      case 'Note': return block(`> [!NOTE]\n> ${kids.trim().replace(/\n/g, '\n> ')}`, ctx)
      case 'Warn': return block(`> [!WARNING]\n> ${kids.trim().replace(/\n/g, '\n> ')}`, ctx)
      case 'SeeAlso': {
        const slugs = attr('slugs')
        const list = (slugs && ts.isArrayLiteralExpression(slugs) ? slugs.elements : [])
          .filter(ts.isStringLiteral)
          .map((s) => s.text)
        ctx.seeAlso.push(...list)
        return ''
      }
      default:
        throw new Error(
          `${ctx.file}: unmapped prose component <${name}>. Add it to build-docs.mjs — ` +
            `silently dropping it would publish a page that is missing content the app shows.`,
        )
    }
  }

  return ''
}

const block = (s, ctx) => (ctx.inline ? s.replace(/\n+/g, ' ') : `\n\n${s}`)

function renderList(nodes, ctx) {
  return nodes.map((n) => render(n, ctx)).join('')
}
function renderChildren(expr, ctx) {
  if (ts.isJsxFragment(expr) || ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr))
    return render(expr, ctx)
  if (ts.isParenthesizedExpression(expr)) return renderChildren(expr.expression, ctx)
  return ''
}

/** `items={[<>…</>, <>…</>]}` → one Markdown string per entry, forced inline. */
function items(expr, ctx) {
  if (!expr || !ts.isArrayLiteralExpression(expr)) return []
  return expr.elements.map((el) => render(el, { ...ctx, inline: true }).trim().replace(/\s+/g, ' '))
}

/** `Steps items={[{title, detail?}]}` → a numbered list with the detail indented under it. */
function steps(expr, ctx) {
  if (!expr || !ts.isArrayLiteralExpression(expr)) return ''
  return expr.elements
    .map((el, n) => {
      if (!ts.isObjectLiteralExpression(el)) return ''
      const get = (k) => {
        const p = el.properties.find(
          (q) => ts.isPropertyAssignment(q) && q.name.getText(ctx.src) === k,
        )
        return p ? render(p.initializer, { ...ctx, inline: true }).trim().replace(/\s+/g, ' ') : ''
      }
      // The step title is rendered bold as a whole. Anything inside it that is ALSO bold —
      // a <Btn>, a <Role>, a <Term> — would produce `**Click **Add part****`, which is not
      // nested emphasis in Markdown, it is a broken run that leaves stray asterisks in the
      // page and mis-pairs every <strong> after it. Inner bold is meaningless inside an
      // already-bold heading, so flatten it and emphasise once.
      const title = get('title').replace(/\*\*/g, '')
      const detail = get('detail')
      return `${n + 1}. **${title}**` + (detail ? `\n   ${detail}` : '')
    })
    .join('\n')
}

/** In-app routes are not doc pages; keep them as absolute app links against the hosted copy. */
function docHref(to, ctx) {
  if (/^https?:/.test(to)) return to
  if (to.startsWith('/help/')) {
    const slug = to.slice('/help/'.length)
    const g = ctx.index.get(slug)
    return g ? `../${g}/${slug}.md` : `../${slug}.md`
  }
  return `https://saas.turboplm.com${to}`
}

// ---- read every article, twice: once to learn slug→group, once to render cross-links ----
const files = []
for (const group of readdirSync(ARTICLES)) {
  for (const f of readdirSync(join(ARTICLES, group))) {
    if (f.endsWith('.tsx')) files.push({ group, file: join(ARTICLES, group, f) })
  }
}

const index = new Map()
const parsed = []
for (const { group, file } of files) {
  const text = readFileSync(file, 'utf8')
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let obj = null
  const find = (n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText(src) === 'article' && n.initializer) {
      let init = n.initializer
      if (ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression
      if (ts.isObjectLiteralExpression(init)) obj = init
    }
    ts.forEachChild(n, find)
  }
  find(src)
  if (!obj) throw new Error(`${file}: no exported \`article\` object literal found`)

  const prop = (k) => obj.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(src) === k)
  const str = (k) => {
    const p = prop(k)
    if (!p) return ''
    const v = p.initializer
    if (ts.isStringLiteral(v) || ts.isNoSubstitutionTemplateLiteral(v)) return v.text
    return ''
  }
  const arr = (k) => {
    const p = prop(k)
    if (!p || !ts.isArrayLiteralExpression(p.initializer)) return []
    return p.initializer.elements.filter(ts.isStringLiteral).map((s) => s.text)
  }
  const slug = str('slug') || basename(file, '.tsx')
  index.set(slug, group)
  parsed.push({ group, file, src, obj, slug, prop,
    title: str('title'), summary: str('summary'),
    keywords: arr('keywords'), appRoutes: arr('appRoutes') })
}

let written = 0
const bySlug = new Map()
for (const a of parsed) {
  const bodyProp = a.prop('body')
  if (!bodyProp) throw new Error(`${a.file}: article has no \`body\``)
  let body = bodyProp.initializer
  if (ts.isArrowFunction(body)) body = body.body
  const ctx = { src: a.src, file: a.file, inline: false, seeAlso: [], index }
  let md = render(body, ctx).trim()

  if (ctx.seeAlso.length) {
    const links = ctx.seeAlso
      .map((s) => {
        const g = index.get(s)
        const t = parsed.find((p) => p.slug === s)
        return g && t ? `- [${t.title}](../${g}/${s}.md)` : null
      })
      .filter(Boolean)
    if (links.length) md += `\n\n## See also\n\n${links.join('\n')}`
  }

  const header =
    `# ${a.title}\n\n` +
    `${a.summary}\n\n` +
    (a.appRoutes.length
      ? `*In the app: ${a.appRoutes.map((r) => `\`${r}\``).join(', ')}*\n\n`
      : '') +
    `---\n`

  const outPath = join(OUT, a.group, `${a.slug}.md`)
  mkdirSync(dirname(outPath), { recursive: true })
  const clean = `${header}\n${md}\n`
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
  writeFileSync(outPath, clean)
  bySlug.set(a.slug, a)
  written++
}

// ---- the index ----
// The docs front door. Alphabetical order puts "Comments, mentions and follows" first,
// which is a poor first page for someone who has never opened the tool — so name the
// preferred entry points, and fall back to alphabetical only if none of them exist. The
// fallback matters: a hardcoded filename here is a broken link on the index page.
const START_PREFERENCE = ['finding-your-way-around', 'signing-in-and-your-account']
const gettingStarted = parsed
  .filter((p) => p.group === 'getting-started')
  .sort((a, b) => a.title.localeCompare(b.title))
const first =
  START_PREFERENCE.map((s) => gettingStarted.find((a) => a.slug === s)).find(Boolean) ||
  gettingStarted[0]
let idx =
  `# TurboPLM documentation\n\n` +
  `How to use TurboPLM: the vocabulary, the screens, and the rules the server enforces.\n` +
  `These pages are generated from the in-app help centre, so they are the same text the\n` +
  `application shows — see \`scripts/build-docs.mjs\`.\n\n` +
  `${first ? `New here? Start with **[${first.title}](getting-started/${first.slug}.md)**.\n` : ''}`

for (const [g, title, blurb] of GROUPS) {
  const list = parsed.filter((p) => p.group === g).sort((a, b) => a.title.localeCompare(b.title))
  if (!list.length) continue
  idx += `\n## ${title}\n\n${blurb}\n\n`
  for (const a of list) idx += `- **[${a.title}](${g}/${a.slug}.md)** — ${a.summary}\n`
}
const ungrouped = parsed.filter((p) => !GROUPS.some(([g]) => g === p.group))
if (ungrouped.length) throw new Error(`unknown group(s): ${[...new Set(ungrouped.map((u) => u.group))].join(', ')}`)

writeFileSync(join(OUT, 'README.md'), idx)
console.log(`  wrote ${written} article pages + docs/README.md`)
