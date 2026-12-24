# scripts

## Documentation

The 39 help articles under `frontend/src/help/articles` are the reference documentation for
TurboPLM. They are written once, as TSX, and published three ways from that single source so
the in-app help, the repository docs and turboplm.com can never disagree:

| Where | What generates it |
|---|---|
| In the app, behind the **?** button | the articles themselves, rendered by `frontend/src/help` |
| [`docs/`](../docs) — Markdown, readable on GitHub | `node scripts/build-docs.mjs` |
| `turboplm.com/docs` — static HTML | `node scripts/build-docs-html.mjs` (reads `docs/`) |

Regenerate both after editing any article:

```sh
node scripts/build-docs.mjs && node scripts/build-docs-html.mjs
```

Both are plain Node with no dependencies of their own — `build-docs.mjs` borrows the
TypeScript compiler already installed under `frontend/node_modules` to parse the JSX, so run
`npm install` in `frontend/` first if you have not.

**The generated files are committed.** `docs/` has to be readable on GitHub without a build
step, and `landing/` is served as static files with no build pipeline, so there is nowhere for
a generated artefact to be produced on the way to being served. The cost is that editing an
article means committing the article and the two generated copies together; `build-docs.mjs`
throws on any prose component it does not recognise, so a new component cannot silently
produce a published page that is missing content the app shows.
