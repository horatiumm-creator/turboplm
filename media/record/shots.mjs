/**
 * Capture README screenshots from a running instance.
 *
 * The public demo it used to drive was retired in October 2026, so this now points at a
 * local instance by default. Set DEMO_URL to override. The README
 * points people at that URL, so a screenshot taken anywhere else is a promise the demo may
 * not keep. If the shot looks right, the thing the reader clicks through to looks the same.
 *
 * Signs in through the shared read-only account, which is the same door the "Explore the
 * demo" button uses — so this also fails loudly if that path ever breaks.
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

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../screenshots');
mkdirSync(OUT, { recursive: true });

/** Wide enough that the grouped sidebar and a full BOM table both fit without scrolling. */
const VIEWPORT = { width: 1440, height: 900 };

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
];

// SHOTS=part-bom.png,dashboard.png captures only those files.
const ONLY = process.env.SHOTS ? process.env.SHOTS.split(',') : null;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2, colorScheme: THEME });
await page.addInitScript((theme) => {
  try { localStorage.setItem('turboplm.theme', theme); } catch { /* private mode */ }
}, THEME);
page.setDefaultTimeout(20000);

try {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.getByPlaceholder('you@company.com').fill(EMAIL);
  await page.getByPlaceholder('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  console.log('signed in as', EMAIL);

  for (const shot of SHOTS.filter((s) => !ONLY || ONLY.includes(s.file))) {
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
    if (shot.wait) await page.locator(shot.wait).first().waitFor();
    await page.waitForTimeout(600);
    const out = `${OUT}/${shot.file}`;
    // The eBOM is framed on its own tab so the tree fills the image instead of the part header.
    if (shot.element) await page.locator(shot.element).screenshot({ path: out });
    else await page.screenshot({ path: out });
    console.log('captured', shot.file);
  }
} finally {
  await browser.close();
}
