/**
 * Capture README screenshots from a running instance.
 *
 * The public demo it used to drive was retired in October 2026, so this now points at a
 * local instance by default. Set DEMO_URL to override. The README
 * points people at that URL, so a screenshot taken anywhere else is a promise the demo may
 * not keep. If the shot looks right, the thing the reader clicks through to looks the same.
 *
 * Signs in through the shared read-only account, which is the same door the "Explore the
 * demo" button uses — so this also fails loudly if that path ever breaks. A shot that has to
 * show something a read-only account cannot see names its own account, and the run signs in
 * again for it.
 *
 *   node media/record/shots.mjs
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Defaults match what `backend/src/seed.ts` actually creates (viewer@turboplm.local, a
// VIEWER — read-only is exactly right for screenshots). They used to point at the public
// demo's account, which was retired in October 2026: after the BASE moved to a local
// seeded stack the credentials were left behind, so the script signed in with an account
// that instance never creates and died at the form. SHOTS_* overrides; TOUR_* is accepted
// for continuity with tour.mjs.
const BASE = process.env.SHOTS_BASE || process.env.TOUR_BASE || 'http://localhost:3010';
const EMAIL = process.env.SHOTS_EMAIL || process.env.TOUR_EMAIL || 'viewer@turboplm.local';
const PASSWORD = process.env.SHOTS_PASSWORD || process.env.TOUR_PASSWORD || 'viewer1234';

// 'dark' or 'light'. Written to localStorage before the app boots, which is where
// ThemeContext reads it from; otherwise the app would follow the runner's system setting.
const THEME = process.env.THEME || 'dark';
// The part the two part shots use. Not every instance numbers its parts the same way.
const PART_PATH = process.env.PART_PATH || '/parts/1';
/*
 * The three release-management shots, each overridable for the same reason PART_PATH is: these
 * are ids, and only a database seeded from empty by this repo's own seed numbers them this way.
 *
 * They are ids rather than part numbers because that is what the app's own URLs take — the part
 * page reads `?rev=<revision id>` (frontend/src/pages/PartDetail.tsx:200-208) and the record is
 * mounted at /revisions/:id. Against any other instance, read the ids out of the database and
 * pass them in; a wrong id is a 404 and the run says so rather than capturing the wrong part.
 *
 * RELEASE_RECORD_PATH is the TOP assembly's released revision specifically, because the seed
 * freezes only that one's lines to the child revisions it went out with: on any other revision
 * the record's "Revision as released" column is the "released before anything was frozen"
 * notice on every row, which is a correct screen and a useless screenshot.
 *
 * PHASED_IN_PATH names its revision explicitly even though the page would probably default to
 * it: the point of the shot is the revision that is NOT in force, and "probably the first one
 * in the list" is not a thing to leave a screenshot resting on.
 */
const SUPERSEDED_PATH = process.env.SUPERSEDED_PATH || '/parts/28';
const PHASED_IN_PATH = process.env.PHASED_IN_PATH || '/parts/11?rev=30';
const RELEASE_RECORD_PATH = process.env.RELEASE_RECORD_PATH || '/revisions/1/release-record';
/*
 * The board the KiCad import shot imports INTO. An id for the same reason the three above are,
 * and this one must additionally be a revision the signed-in account may edit: the import button
 * is rendered only on an IN_WORK revision, so against an instance where this id is a released
 * part the shot comes back as a correct picture of a dialog that never opened. ELE-3007 is the
 * seed's only IN_WORK electronics part, which is why it is this one and not a nicer-sounding
 * board.
 */
const ECAD_PATH = process.env.ECAD_PATH || '/parts/27';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../screenshots');
mkdirSync(OUT, { recursive: true });

/** Wide enough that the grouped sidebar and a full BOM table both fit without scrolling. */
const VIEWPORT = { width: 1440, height: 900 };

/*
 * A shot may carry `email` / `password` to be captured as somebody other than the account the
 * run signed in with; everything that names neither stays on the read-only default.
 *
 * The account belongs to the shot rather than to the run because the README's images are one
 * set that deliberately mixes roles. Most of them should show exactly what a reader who clicks
 * "Explore the demo" gets, but the ones worth taking of in-place BOM editing, release readiness
 * and recall cannot exist at all under that account: `canEdit = user?.role !== 'VIEWER'`
 * (frontend/src/pages/PartDetail.tsx:124) is what gates every edit affordance on the part page,
 * so as the viewer those shots come back as a correct-looking picture of a missing button — not
 * as a failure anyone would notice. Splitting the set across two runs with different SHOTS_EMAIL
 * values would work only for as long as somebody remembers which file belongs to which run.
 * Naming the account beside the selector that depends on it makes it part of the shot.
 *
 * It costs one sign-in per change of account, not one per shot, so a block of shots that share
 * an account is as cheap as it was before. The list is captured in the order it is written, so
 * keeping same-account shots together is what keeps that to a minimum.
 */
const SHOTS = [
  { file: 'part-overview.png', path: PART_PATH, wait: null, tab: 'eBOM' },
  // eBOM, not "Bill of Materials" — the tabs are cBOM / eBOM / mBOM, and a name that does
  // not match silently captures whatever tab was already open.
  // Taller viewport: the part header, signature gate and access panel sit above the tab
  // strip, so at 900px the BOM tree is off-screen no matter how it is scrolled — the app
  // scrolls an inner container, not the window.
  { file: 'part-bom.png', path: PART_PATH, wait: '.bom-tree tr.ant-table-row', tab: 'eBOM', height: 2600, element: '.ant-tabs-tabpane-active' },
  // The consolidated roll-up sits behind a Segmented toggle on the SAME tab, so this shot is
  // the eBOM plus one click. It is its own file rather than a replacement for part-bom.png:
  // the README shows the indented tree first because that is the structure people recognise,
  // and the roll-up second as the question the tree cannot answer. Shorter viewport than the
  // tree shot — one row per distinct part is a shorter table than the same product indented.
  {
    file: 'bom-consolidated.png',
    path: PART_PATH,
    tab: 'eBOM',
    // The LABEL, not the radio: antd's Segmented keeps a visually hidden input behind it, and
    // a click driven at the input is refused as not visible.
    click: '.ant-segmented-item-label:has-text("Consolidated")',
    wait: 'th:has-text("Qty / assembly")',
    // Wider than the default: this table carries nine columns and at 1440 the last one,
    // "Used under", is cut off mid-header — which is the column that answers "where does
    // this part actually go", so losing it loses the point of the view.
    width: 1800,
    height: 2000,
    element: '.ant-tabs-tabpane-active',
  },
  { file: 'dashboard.png', path: '/', wait: null, tab: null },
  { file: 'changes.png', path: '/ecns', wait: null, tab: null },
  /*
   * The retired part. Waits on the banner's own text rather than on `.ant-alert`, because the
   * part page has other alerts — an unreleased-children warning, a checkout notice — and a
   * capture that waited on the class would be satisfied by whichever rendered first and could
   * photograph a page whose supersession banner had not arrived.
   */
  {
    file: 'part-superseded.png',
    path: SUPERSEDED_PATH,
    wait: 'text=This part number is superseded',
    tab: null,
  },
  // The released revision the floor has NOT reached yet. The orange tag is the whole subject of
  // the shot, so it is also what the capture waits for.
  {
    file: 'part-release-header.png',
    path: PHASED_IN_PATH,
    wait: 'text=in force from',
    tab: null,
  },
  // The printable record. `fullPage` for the reason given at the capture itself: it is a sheet
  // of paper rendered outside the app's chrome, as long as the revision's history makes it.
  {
    file: 'release-record.png',
    path: RELEASE_RECORD_PATH,
    wait: 'text=Release record',
    tab: null,
    fullPage: true,
  },
  /*
   * The stage panel of a part that has moved at least once, so there is a history to show. The
   * seed defines no stages: use the standard track under Admin > Workflows, add the existing
   * parts to it and move the part before running this one.
   */
  {
    file: 'part-stages.png',
    path: PART_PATH,
    tab: null,
    email: 'admin@turboplm.local',
    password: 'admin1234',
    click: 'button:has-text("Details")',
    wait: '.ant-drawer-open >> text=History',
  },
  /*
   * The KiCad import, mid-preview. Framed on the dialog rather than the page because the dialog
   * IS the subject and the part page behind it is dimmed to nothing anyway.
   *
   * Captured as the engineer: the Import button is rendered only when the revision is IN_WORK
   * and the account can edit, so under the read-only default this is a photograph of a button
   * that is not there.
   *
   * The three steps are the whole flow, and the reason this shot needed `steps` at all: the
   * profile control does not exist until a file has been read, because it lives in the preview
   * the upload returns. The checkbox is ticked because none of the components exist yet, which
   * is what a first import off a schematic always looks like — without it every row is a problem
   * and the shot shows an error list instead of a bill of materials.
   */
  {
    file: 'bom-import-kicad.png',
    path: ECAD_PATH,
    tab: 'eBOM',
    email: 'demo@turboplm.local',
    password: 'demo1234',
    click: 'button:has-text("Import from spreadsheet")',
    steps: [
      { upload: 'sample-kicad-bom.csv', into: '.ant-modal input[type=file]' },
      'label:has-text("KiCad")',
      'text=Create the parts this file mentions that do not exist yet',
    ],
    // The count, not the tag's class: it is the one thing on screen that proves the DNP rows
    // were read and dropped rather than the file being half-parsed.
    wait: 'text=3 not fitted, left out',
    /*
     * `.ant-modal-content`, not `.ant-modal`: the outer node carries the footer's bottom
     * padding outside the white card, so framing on it leaves a strip of dimmed page along the
     * bottom edge of the image that reads as part of the dialog.
     *
     * `:visible` because antd keeps every dialog the page has opened mounted; without it the
     * locator matches several nodes and Playwright refuses the screenshot outright.
     */
    element: '.ant-modal-content:visible',
    // Taller than the default so the dialog lays out at full height rather than against a 900px
    // window, where it would cap itself and render an inner scrollbar.
    height: 1300,
  },
];

// SHOTS=part-bom.png,dashboard.png captures only those files.
const ONLY = process.env.SHOTS ? process.env.SHOTS.split(',') : null;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2, colorScheme: THEME });
await page.addInitScript((theme) => {
  try { localStorage.setItem('turboplm.theme', theme); } catch { /* private mode */ }
}, THEME);
page.setDefaultTimeout(20000);

/** Who the page is currently signed in as, so a run of shots on one account signs in once. */
let signedInAs = null;

/**
 * Put the page on `email`, signing out of whoever was there first.
 *
 * The session is dropped by clearing cookies rather than by using the app's own "Sign out": the
 * session is an httpOnly cookie (backend/src/middleware/auth.ts:50-57), so no script the page
 * runs can remove it, and the menu item that would is behind an avatar dropdown in AppLayout —
 * chrome the printable records are deliberately rendered outside of, so the previous shot may
 * have left the page somewhere that has no such menu.
 *
 * It has to go before the form is loaded, not after. Login sends an authenticated visitor
 * straight back out — `if (user) return <Navigate to="/" replace />`
 * (frontend/src/pages/Login.tsx:83) — so with the old session still live the sign-in form never
 * renders, and the run dies filling a placeholder that is not on the page rather than switching
 * account.
 */
async function signIn(email, password) {
  if (signedInAs === email) return;
  await page.context().clearCookies();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByPlaceholder('you@company.com').fill(email);
  await page.getByPlaceholder('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  signedInAs = email;
  console.log('signed in as', email);
}

try {
  for (const shot of SHOTS.filter((s) => !ONLY || ONLY.includes(s.file))) {
    // A shot that names an account has to name its password too. Falling back to the run's
    // would post the viewer's password against somebody else's email, and a wrong password
    // arrives twenty seconds later as a sign-in that never redirected — which reads like a
    // broken login page, not like the field that was left out.
    if (shot.email && !shot.password) throw new Error(`${shot.file} sets 'email' without 'password'`);
    // The account before anything else: signing in navigates, so it cannot be done after the
    // shot's own `goto` without landing back on the dashboard.
    await signIn(shot.email || EMAIL, shot.password || PASSWORD);
    await page.setViewportSize({
      width: shot.width || VIEWPORT.width,
      height: shot.height || VIEWPORT.height,
    });
    await page.goto(`${BASE}${shot.path}`, { waitUntil: 'networkidle' });
    if (shot.tab) {
      const tab = page.getByRole('tab', { name: shot.tab });
      await tab.click().catch(() => {});
      // Scroll the tab STRIP to the top of the viewport. The part header, signatures and
      // access panels sit above it, so without this the selected tab is visible but its
      // content — the actual bill of materials — is entirely below the fold.
      await tab.scrollIntoViewIfNeeded().catch(() => {});
      await page.mouse.wheel(0, 120);
      // The tree renders after the tab's fetch resolves; without this the shot catches a
      // spinner, which is a worse advertisement than no screenshot at all.
      await page.waitForTimeout(1200);
    }
    // A control to press once the tab is open — the view toggles that live inside a tab
    // rather than being tabs themselves. Done before `wait`, so `wait` can name something
    // only the post-click view renders and the shot cannot catch the previous one.
    if (shot.click) {
      await page.locator(shot.click).first().click();
      // The toggled view fetches its own data; without this the capture catches the table's
      // loading state rather than the totals it exists to show.
      await page.waitForTimeout(1200);
    }
    /*
     * Ordered follow-ups, for a view that has to be BUILT before it can be photographed rather
     * than just switched to. `click` above is one control on a view that is already there; a
     * step may instead put a file on an input, and a later step may name a control that does
     * not exist until an earlier one has been answered — the import dialog's profile selector
     * arrives with the preview the upload returns, so no single `click` could reach it.
     *
     * An uploaded file resolves against this directory, so a fixture lives beside the script
     * that feeds it rather than somewhere a reader has to go looking for.
     */
    for (const step of shot.steps || []) {
      if (typeof step === 'string') await page.locator(step).first().click();
      else await page.locator(step.into).first().setInputFiles(resolve(HERE, step.upload));
      // Each step hits the server — the upload returns a parsed preview, and naming the tool
      // re-reads the file under that profile. Without the settle the next step aims at controls
      // the previous response has not rendered yet.
      await page.waitForTimeout(1200);
    }
    if (shot.wait) await page.locator(shot.wait).first().waitFor();
    await page.waitForTimeout(600);
    const out = `${OUT}/${shot.file}`;
    // The eBOM is framed on its own tab so the tree fills the image instead of the part header.
    if (shot.element) await page.locator(shot.element).screenshot({ path: out });
    // For the printable records. A release record is one document column on a white page,
    // rendered outside AppLayout so nothing prints down its side (frontend/src/App.tsx:82-93),
    // and it runs for as many sections as the revision has history — so there is no inner node
    // to frame on that would not also crop away the sheet's own margins, and no `height` worth
    // picking, since one tall enough for the longest record pads every shorter one with blank
    // paper. `fullPage` asks the page how tall it is instead of guessing.
    //
    // A field rather than the default because it measures the DOCUMENT's scroll height: where
    // the content scrolls inside a container instead of with the document it returns the same
    // viewport-sized image it would have returned without it, which is why part-bom.png still
    // pairs a tall `height` with `element`. `element` wins if a shot sets both — an element
    // capture already extends past the fold on its own.
    else if (shot.fullPage) await page.screenshot({ path: out, fullPage: true });
    else await page.screenshot({ path: out });
    console.log('captured', shot.file);
  }
} finally {
  await browser.close();
}
