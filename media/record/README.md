# Product tour recording

Records a screen-capture walkthrough of a running TurboPLM instance using
Playwright, writing `tour.webm` to `../out/`.

Credentials are **not** stored here. Supply an account on the target instance
through the environment:

```bash
docker run --rm --network turboplm_default \
  -v "$PWD/record:/work:ro" -v "$PWD/out:/out" \
  -e TOUR_BASE="http://turboplm-web:80" \
  -e TOUR_EMAIL="you@example.com" \
  -e TOUR_PASSWORD="…" \
  -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
  mcr.microsoft.com/playwright:v1.49.0-jammy \
  bash -lc 'mkdir -p /app && cp /work/tour.mjs /app/ && cd /app \
    && npm init -y >/dev/null && npm i playwright@1.49.0 --no-audit --no-fund >/dev/null \
    && node tour.mjs'
```

Set `TOUR_BASE` to point at a different instance (defaults to
`http://localhost:3010`). The public demo these were originally recorded against was
retired in October 2026; bring the self-hosted stack up with `docker compose up -d` and
record against that, or point at a SaaS org you have loaded the sample product into.

Any account on the instance works. The script only navigates, opens tabs and
scrolls — it never submits a form. A read-only account is therefore fine and
slightly preferable: `seed.ts` creates `viewer@turboplm.local`, alongside
`demo@turboplm.local` (engineer) and `admin@turboplm.local` (admin).

One caveat if you record as the viewer: item-level access is enforced per
account, so anything restricted to a group the viewer is not in — the seeded
`PAY-6001` among them — is invisible, and the access beat will be skipped. Record
as the engineer to capture that scene.

Every subject is discovered at runtime from the list page that leads to it, so
nothing has to exist for the recording to succeed — a caption whose content the
page cannot show is skipped, and the skipped titles are printed at the end. Four
optional variables pin a specific fixture when you have one; each falls back to
list discovery:

| Variable | Pins |
| --- | --- |
| `TOUR_TOP_PART` | part id whose eBOM has a level below its own children |
| `TOUR_CAD_DOC` | document id whose latest version is a STEP / IGES / BREP file |
| `TOUR_SIGNED_ECN` | ECN id carrying at least one executed signature |
| `TOUR_TRACE_UNIT` | build unit id — a lot — that ended up inside shipped units |

---

# README screenshots (`shots.mjs`)

`shots.mjs` captures the stills the README embeds, into `../screenshots/`. Same idea as the
tour, one process:

```bash
node media/record/shots.mjs
```

It signs in with `viewer@turboplm.local` / `viewer1234` — the read-only account `seed.ts`
creates, which is the right role for a screenshot — against `http://localhost:3010`, dark
theme, at 1440x900 and `deviceScaleFactor: 2`. `SHOTS_BASE`, `SHOTS_EMAIL`, `SHOTS_PASSWORD`,
`THEME` and `PART_PATH` override those. `SHOTS=part-bom.png,dashboard.png` captures a subset.

`ECAD_PATH` pins the board the KiCad import shot imports into. It has one requirement the
others do not: the revision must be **IN_WORK**, because the Import button is rendered only on
an editable revision — against an instance where that id is released, the shot comes back as a
correct picture of a dialog that never opened. The default is `ELE-3007`, the seed's only
IN_WORK electronics part. The file it uploads, `sample-kicad-bom.csv`, lives beside this README
and names parts the seed does *not* have, which is why that shot ticks "create the parts this
file mentions": a first import off a schematic always looks like that, and without it every row
is a problem and the image shows an error list instead of a bill of materials.

`SUPERSEDED_PATH`, `PHASED_IN_PATH` and `RELEASE_RECORD_PATH` pin the three release-management
shots. They are ids, like `PART_PATH`, and the defaults are the ones a database seeded from
empty by this repo's own `seed.ts` produces; against anything else, read the ids out of the
database and pass them in. `RELEASE_RECORD_PATH` wants the **top assembly's** released revision
in particular: the seed freezes only that one's BOM lines to the child revisions it went out
with, so on any other revision the record's "Revision as released" column is the
released-before-anything-was-frozen notice on every row — a correct screen and a useless
screenshot.

A shot may set:

| Field | What it does |
| --- | --- |
| `width` / `height` | Viewport for this shot. The consolidated BOM needs 1800 wide or its last column is cut off mid-header. |
| `tab` | Opens a tab on the part page by its visible name (`eBOM`, not "Bill of Materials"). |
| `click` | A control *inside* a tab. The Indented/Consolidated toggle is a Segmented, so the selector must name the `.ant-segmented-item-label` and not the visually hidden radio behind it. |
| `steps` | Ordered follow-ups for a view that has to be *built* before it can be photographed. A string is a selector to click; `{ upload, into }` puts a file on an input, resolved against this directory. `bom-import-kicad.png` needs all three: the dialog's profile selector does not exist until a file has been read, because it arrives with the preview the upload returns, so no single `click` could reach it. |
| `wait` | A selector or `text=…` to wait for before capturing. Prefer the text the shot is *about*: the part page carries several alerts, so waiting on `.ant-alert` can be satisfied by the wrong one. |
| `element` | Frames the capture on one node instead of the whole viewport. |
| `fullPage` | Captures the document's full scroll height — for the printable records, which render outside the app chrome and run as long as the revision's history makes them. Ignored if `element` is also set. It measures the *document*, so it does nothing for views that scroll inside a container; that is why `part-bom.png` still pairs a tall `height` with `element`. |
| `email` / `password` | Captures this one shot as somebody else. Setting `email` without `password` is an error rather than a silent fallback to the run's account — a wrong password surfaces twenty seconds later as a login that never redirected, which reads like a broken page rather than a missing field. |

The account belongs to the shot because the set deliberately mixes roles: most images should
show what a reader who clicks "Explore the demo" gets, but anything behind
`canEdit = user?.role !== 'VIEWER'` ([PartDetail.tsx:124](../../frontend/src/pages/PartDetail.tsx))
cannot exist under the viewer account at all — as the viewer those shots come back as a
correct-looking picture of a missing button, which is the kind of failure nobody notices. One
sign-in per change of account, not per shot, so keep same-account shots together in the list.

**Capture against a throwaway database, not your dev one.** A long-lived local database
accumulates real accounts — anyone who ever registered against it — and `dashboard.png` and
`changes.png` show who did what. Build a disposable one instead, seeded with nothing but the
demo product:

```bash
# $PGPW / $PGUSER are POSTGRES_PASSWORD and POSTGRES_USER from your .env.
psql -h localhost -p 5442 -U "$PGUSER" -d postgres -c 'CREATE DATABASE turboplm_shots;'

cd backend
npm run build
export DATABASE_URL="postgresql://$PGUSER:$PGPW@localhost:5442/turboplm_shots"
npx prisma db push --skip-generate --accept-data-loss   # see below for the flag
SEED_DEMO_DATA=true node dist/seed.js                   # demo product + the three accounts
PORT=8011 JWT_SECRET="anything-32-chars-or-longer-for-a-throwaway" node dist/index.js
```

`--accept-data-loss` is not optional and does not mean data is being lost: the schema carries
unique constraints Prisma will not add without it, **even to an empty table**. The same flag is
why `backend/Dockerfile`'s own `db push` needs the de-duplication step described in the root
README before an existing deployment upgrades.

Seed from **empty**. The release-management demo data — who released each revision, the top
assembly's frozen BOM lines, the phased-in motor mount, the retired GPS module — is written by
functions that run only when `seed()` finds no parts at all, because on a database that already
held parts the same statements would be editing somebody's real history. Re-running the seed
over existing data skips them and the three release shots then have nothing to photograph.

Then point the frontend at it. If 3010/8010 are already busy, copy `vite.config.ts` to an
untracked `vite.shots.config.ts` with a different `server.port` and proxy target, run
`npx vite --config vite.shots.config.ts`, and set `SHOTS_BASE` to match. Delete it afterwards.

**Playwright is not a dependency of this repo**, deliberately — it is a few hundred megabytes
for a tool used when the screenshots change. Install it wherever you like and run the script
with that install resolvable. Match the version to a browser build you already have rather than
downloading another: `~/Library/Caches/ms-playwright` (macOS) or `~/.cache/ms-playwright`
(Linux) lists them as `chromium-<revision>`, and a release's revision is the `chromium` entry in
`playwright-core@<version>/browsers.json`. A mismatch fails with "Executable doesn't exist",
which reads like a broken install rather than a version skew.

**Look at every image before committing it.** A capture that caught a spinner, a clipped
column or somebody's email address is worse than leaving the old one in place.

## The link-preview card (`landing/og.png`)

`node media/record/og-card.mjs` renders `og-card.html` to `landing/og.png` at exactly
1200x630. No server and no database — it is a static file rendered straight from disk.

Two things that are easy to get wrong:

- **Capture at `deviceScaleFactor: 1`.** `og:image:width` declares 1200, so the file must
  actually be 1200 wide. A 2x capture is a 2400px file declaring 1200, which some scrapers
  reject and others letterbox.
- **The card must not repeat `og:title`.** Every platform renders the title as text next to
  the image, so a card that says the same words again spends the only space on the preview
  that could show what the product is.

The card this replaced was drawn by hand with nothing recording how, so when the page's
positioning moved on, the image went on making the old claim — and the two alt texts
describing it drifted apart, one of them describing a bill of materials the image did not
contain. Regenerating it is now one command.
