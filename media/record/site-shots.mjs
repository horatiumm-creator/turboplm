/**
 * Capture the product stills that `landing/index.html` embeds.
 *
 * SEPARATE FROM shots.mjs, AND NOT A DUPLICATE OF IT.
 *
 * `shots.mjs` photographs THIS repository's build for the README, signed in as the read-only
 * demo account. This script photographs the HOSTED build — the multi-tenant one at
 * `saas-turboplm`, which is what turboplm.com sells — because two of the three screens here
 * only exist there, and because a marketing page that shows a feature the hosted plans do not
 * have is the one kind of error this page cannot afford.
 *
 * It therefore points at a DIFFERENT instance: run the hosted build locally (see
 * media/record/README.md), not this repo's stack. SITE_BASE must be that instance.
 *
 *   SITE_BASE=http://localhost:3012 node media/record/site-shots.mjs
 *
 * The images land in ../../landing/ as PNG. They are NOT what the page serves — convert them
 * to WebP first; the conversion command is in media/record/README.md. The PNGs are kept out of
 * git for the same reason the page does not serve them: they are 5 to 8 times the bytes.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.SITE_BASE || 'http://localhost:3012';
const EMAIL = process.env.SITE_EMAIL || 'dana@turboplm.local';
const PASSWORD = process.env.SITE_PASSWORD;
if (!PASSWORD) throw new Error('SITE_PASSWORD must be set — this script does not carry a default password');

/*
 * The PNGs land in media/, NOT in landing/. Everything under landing/ is uploaded to
 * Cloudflare Pages verbatim, and these are 400 KB intermediates that the page never serves —
 * the WebP conversions beside index.html are what it serves. They are also not committed; the
 * capture is reproducible and the originals are worth less than the repository weight.
 */
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../screenshots/site');
mkdirSync(OUT, { recursive: true });

/*
 * Ids, not part numbers, because that is what the app's URLs take. They are the ids a freshly
 * seeded capture org gets from the in-product worked example (POST /api/sample-data) plus the
 * change notice described in media/record/README.md. Against any other instance, read them out
 * of the database and pass them in — a wrong id is a 404 and the run says so.
 */
const TOP_ASSEMBLY = process.env.SITE_TOP_ASSEMBLY || '1';
const CHANGE_NOTICE = process.env.SITE_CHANGE_NOTICE || '2';

/*
 * 1280 rather than 1440. The page serves these inside a 1072 CSS-pixel column, so a 1440-wide
 * capture is scaled down by a quarter and every label in it goes with it. At 1280 and DPR 2 the
 * image is 2560 wide, serves at 1072, and the text is still being downscaled — but by little
 * enough to stay crisp on a retina screen, which is what a buyer evaluates on.
 */
const VIEWPORT = { width: 1280, height: 800 };

const SHOTS = [
  /*
   * The consolidated BOM, with a build quantity typed in.
   *
   * The card above it on the page asks the reader to picture a table — occurrences, lowest
   * level, used-under, a labelled unknown instead of a zero. Column headers answer in a glance
   * what 120 words cannot, and this is the only still on the page showing arithmetic the
   * reader can check: type 50, every total multiplies by 50, and the sum is theirs to verify.
   *
   * Rev A deliberately — the released one, so the roll-up is a complete account. A working
   * revision carries unreleased children and the view says so, which is honest and is not what
   * this particular image is arguing.
   */
  {
    file: 'consolidated-bom.png',
    path: `/parts/${TOP_ASSEMBLY}`,
    tab: 'eBOM',
    // The LABEL, not the radio: antd's Segmented keeps a visually hidden input behind it and a
    // click driven at the input is refused as not visible.
    click: '.ant-segmented-item-label:has-text("Consolidated")',
    // Typed, not set: the field is debounced (BUILD_QUANTITY_DEBOUNCE_MS) and refetches from
    // the server, so the wait after it is waiting on a round trip, not on a render.
    fill: { selector: '.ant-input-number-input', value: '50' },
    wait: 'th:has-text("Used under")',
    settle: 1800,
    /*
     * The whole window, not just the tab pane, and 1800 wide rather than 1280.
     *
     * Wide because the table carries nine columns and at 1280 the last one — "Used under",
     * which answers "where does this part actually go" — is off the right edge. A capture that
     * silently loses the column the caption is about is worse than no capture.
     *
     * The whole window because this is the only screenshot of the application itself on the
     * page, and an engineer reads a product from its chrome as much as its table: the
     * navigation tells them what else is in there. The tab pane alone photographs as a
     * spreadsheet, which is the thing they are trying to stop using.
     */
    width: 1800,
    height: 1100,
    /*
     * Pushes the part header — a seven-line description on this part — up and out, so the
     * frame is the tab, the toggle, the build quantity and a dozen rows rather than mostly
     * prose the reader cannot act on. Applied after the fill, because scrolling first and
     * then typing scrolls the field back into view and undoes it.
     */
    scroll: 430,
  },
  /*
   * The printable change notice.
   *
   * The only artefact in the product that LEAVES the product: what a contract manufacturer
   * receives and what a quality manager files. For a reader comparing against Arena or
   * Windchill, "what does the output document look like" is a real purchase question, and this
   * is the one screen that answers it without a word of marketing attached.
   *
   * Chosen over the release record, which is the other printable: that one prints
   * "Released by: name · email", and an address on an image that is going to be shared is a
   * liability for no gain. The change notice prints names only.
   *
   * The route sits outside AppLayout by design, so there is no navigation rail to crop away.
   */
  {
    file: 'change-notice.png',
    path: `/ecns/${CHANGE_NOTICE}/report`,
    wait: 'text=Engineering Change Notice',
    settle: 800,
    fullPage: true,
    width: 1000,
    // The toolbar is marked no-print because it is not part of the document. Hiding it here
    // for the same reason: the shot is of the artefact, not of the screen it was printed from.
    hide: '.no-print',
  },
];

const ONLY = process.env.SHOTS ? process.env.SHOTS.split(',') : null;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2, colorScheme: 'dark' });
await page.addInitScript(() => {
  try { localStorage.setItem('turboplm.theme', 'dark'); } catch { /* private mode */ }
});
page.setDefaultTimeout(25000);

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
await page.getByPlaceholder('you@company.com').fill(EMAIL);
await page.getByPlaceholder('Password').fill(PASSWORD);
await page.getByRole('button', { name: 'Sign in', exact: true }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/login'));
console.log('signed in as', EMAIL);

try {
  for (const shot of SHOTS.filter((s) => !ONLY || ONLY.includes(s.file))) {
    await page.setViewportSize({
      width: shot.width || VIEWPORT.width,
      height: shot.height || VIEWPORT.height,
    });
    await page.goto(`${BASE}${shot.path}`, { waitUntil: 'networkidle' });
    if (shot.tab) {
      // The tab is not addressable — PartDetail sets defaultActiveKey and reads only ?rev from
      // the URL — so it has to be clicked, and then scrolled to, because the part header and
      // the access panel sit above it and the app scrolls an inner container, not the window.
      const tab = page.getByRole('tab', { name: shot.tab });
      await tab.click();
      await tab.scrollIntoViewIfNeeded().catch(() => {});
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(1200);
    }
    if (shot.click) {
      await page.locator(shot.click).first().click();
      await page.waitForTimeout(1200);
    }
    if (shot.fill) {
      const field = page.locator(shot.fill.selector).first();
      await field.click();
      await field.fill(shot.fill.value);
      // Blur, so the debounce fires from a settled value rather than mid-keystroke.
      await page.keyboard.press('Tab');
    }
    if (shot.wait) await page.locator(shot.wait).first().waitFor();
    if (shot.scroll) {
      // The app scrolls an inner container, not the document, so this has to be a wheel event
      // over the content rather than window.scrollTo — which would do nothing at all here.
      await page.mouse.move(900, 500);
      await page.mouse.wheel(0, shot.scroll);
      await page.waitForTimeout(400);
    }
    if (shot.hide) {
      await page.locator(shot.hide).first().evaluate((el) => { el.style.display = 'none'; })
        .catch(() => {});
    }
    await page.waitForTimeout(shot.settle ?? 600);
    const out = `${OUT}/${shot.file}`;
    if (shot.element) await page.locator(shot.element).screenshot({ path: out });
    else if (shot.fullPage) await page.screenshot({ path: out, fullPage: true });
    else await page.screenshot({ path: out });
    console.log('captured', shot.file);
  }
} finally {
  await browser.close();
}
