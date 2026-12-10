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

A shot may set `width` / `height` (the consolidated BOM needs 1800 wide or its last column is
cut off mid-header), `tab` to open a tab on the part page, `click` for a control *inside* a
tab — the Indented/Consolidated toggle is a Segmented, so the selector must name the
`.ant-segmented-item-label` and not the visually hidden radio behind it — and `element` to
frame the capture on one node instead of the whole viewport.

**Capture against a throwaway database, not your dev one.** A long-lived local database
accumulates real accounts — anyone who ever registered against it — and `dashboard.png` and
`changes.png` show who did what. Build a disposable one instead, seeded with nothing but the
demo product:

```bash
cd backend
export DATABASE_URL="postgresql://turboplm:turboplm@localhost:5442/turboplm_shots"
npx prisma db push --skip-generate   # creates the database
node dist/seed.js                    # demo product + the three seeded accounts, nothing else
PORT=8011 node dist/index.js
```

Then point the frontend at it. If 3010/8010 are already busy, copy `vite.config.ts` to an
untracked `vite.shots.config.ts` with a different `server.port` and proxy target, run
`npx vite --config vite.shots.config.ts`, and set `SHOTS_BASE` to match. Delete it afterwards.

**Look at every image before committing it.** A capture that caught a spinner, a clipped
column or somebody's email address is worse than leaving the old one in place.
