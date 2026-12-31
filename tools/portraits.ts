// Photographs the characters for the leaderboard, from the same models and materials that sit at the table.
//   npm run portraits
// Run it again after a character changes. Needs Chrome on this machine.
import { mkdirSync, writeFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

const FOLDER = 'web/public/portraits';
const SIZE = 320;

const server = await createServer({ configFile: 'vite.config.ts', server: { port: 5198, strictPort: true, proxy: {} }, logLevel: 'error' });
await server.listen();
const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => { throw error; });
  // Any file will do that does not start the site: it only lends its canvas.
  await page.goto('http://localhost:5198/src/art/hills.ts', { waitUntil: 'domcontentloaded' });
  const pictures = await page.evaluate(async (size) => {
    // In a variable, so that nobody tries to resolve this outside the browser.
    const studio = '/src/stage/portrait.ts';
    const { portraits } = await import(/* @vite-ignore */ studio) as typeof import('../web/src/stage/portrait.ts');
    return portraits(size);
  }, SIZE);
  mkdirSync(FOLDER, { recursive: true });
  for (const [name, picture] of Object.entries(pictures)) {
    const bytes = Buffer.from(picture.split(',')[1], 'base64');
    writeFileSync(`${FOLDER}/${name}.webp`, bytes);
    console.log(`${name}.webp`, `${(bytes.length / 1024).toFixed(0)} KB`);
  }
} finally {
  await browser.close();
  await server.close();
}
