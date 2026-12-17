/*
 * Renders og-card.html to landing/og.png at exactly 1200x630 — the link-preview image for
 * turboplm.com.
 *
 * The card it replaces was drawn by hand and nothing recorded how, so when the page's
 * positioning changed the image kept making the old claim for weeks. This script is the
 * answer to that: the card is HTML, it uses the site's own colours and font stack, and
 * regenerating it is one command.
 *
 *   node media/record/og-card.mjs
 *
 * Playwright is not a dependency of this repository — see README.md in this directory for
 * the version-to-browser-revision rule before installing it.
 */
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, 'og-card.html');
const OUT = resolve(here, '../../landing/og.png');

const browser = await chromium.launch();
// deviceScaleFactor 1: og:image:width says 1200 and the file must actually BE 1200 wide.
// A 2x capture would be a 2400px file declared as 1200, which some scrapers reject outright
// and others letterbox.
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto('file://' + SRC);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: OUT });
await browser.close();
console.log('wrote', OUT);
