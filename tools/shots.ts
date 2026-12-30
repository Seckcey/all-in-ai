// Takes a desktop and a phone screenshot of the same moment from a running copy of the app.
//   node tools/shots.ts "https://poker.example.com/match/0001-abc?event=7&at=0.9" docs
// The address comes from the "Copy a link to this moment" button. Needs Chrome on this machine.
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const [url, folder = 'docs'] = process.argv.slice(2);
if (!url) throw new Error('Which moment? Pass its address.');
mkdirSync(folder, { recursive: true });

const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--hide-scrollbars', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const [name, width, height, phone] of [['desktop-1440x900', 1440, 900, false], ['phone-390x844', 390, 844, true]] as const) {
    for (const sharp of [1, 2]) {
      const page = await browser.newPage();
      page.on('pageerror', (error) => { throw error; });
      await page.setViewport({ width, height, deviceScaleFactor: sharp, isMobile: phone, hasTouch: phone });
      // Without idle movements and passing scenery, a moment gives the same picture every time.
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await page.goto(url, { waitUntil: 'load' });
      await page.waitForFunction(() => document.documentElement.dataset.ready === '1', { timeout: 30_000 });
      // Let the blind roll up and the letters on the board settle.
      await new Promise((done) => setTimeout(done, 2500));
      const path = `${folder}/${name}${sharp > 1 ? `@${sharp}x` : ''}.png`;
      await page.screenshot({ path: path as `${string}.png` });
      await page.close();
      console.log(path);
    }
  }
} finally {
  await browser.close();
}
