/* At which page widths does the foot of a front-page tile fall between two
   lines of the page shown in it, rather than through one?

     node tools/fit_tiles.mjs URL [wide|phone] [from] [to]

   Prints WIDTH:ABOVE/BELOW, the clear pixels on either side of the cut, for
   the widths with at least ten above. Needs Playwright (npm i playwright) and
   its Chromium. README, "One readable thing per tile", has the arithmetic. */

import { chromium } from "playwright";

const [url, kind = "wide", from, to] = process.argv.slice(2);
if (!url) { console.error("usage: node tools/fit_tiles.mjs URL [wide|phone] [from] [to]"); process.exit(1); }
/* Where the tile ends, as a share of the page's width down the page. */
const CUT = kind === "phone" ? 1.431 : 0.986;
const lo = +(from || (kind === "phone" ? 360 : 540)), hi = +(to || (kind === "phone" ? 470 : 760));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: lo, height: 900 } });
await page.goto(url);
await page.waitForTimeout(1500);
const fits = [];
for (let w = lo; w <= hi; w += 5) {
  await page.setViewportSize({ width: w, height: 900 });
  await page.waitForTimeout(60);
  const room = await page.evaluate((y) => {
    let above = 0, below = 1e4, cut = false;
    const see = (r) => {
      if (r.width < 1 || r.height < 1) return;
      if (r.top < y && r.bottom > y) cut = true;
      else if (r.bottom <= y) above = Math.max(above, r.bottom);
      else below = Math.min(below, r.top);
    };
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      if (!texts.currentNode.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      for (const r of range.getClientRects()) see(r);
    }
    for (const e of document.querySelectorAll("button, [class*=btn], [class*=pill]")) see(e.getBoundingClientRect());
    return cut ? null : [Math.round(y - above), Math.round(below - y)];
  }, CUT * w);
  if (room && room[0] >= 10) fits.push(`${w}:${room.join("/")}`);
}
console.log(fits.join("  ") || "none");
await browser.close();
