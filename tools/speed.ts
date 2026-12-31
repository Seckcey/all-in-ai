// Measures how fast the table is drawn, on a desktop and as a phone would draw it.
//   npm run speed -- "https://poker.example.com/match/0001-abc?event=7&at=0.9" [the same moment in another copy] [--rounds=3]
// The address comes from the "Copy a link to this moment" button. The match plays on from there. Pass two addresses to
// compare two versions: they take turns, so that whatever else the machine is doing hits both. Needs Chrome on this machine.
//
// There is no real phone here. It is the phone's own version of the page, at a phone's size and sharpness, with the
// processor slowed down to a quarter. The graphics chip is this machine's own.
import puppeteer, { type Browser } from 'puppeteer-core';

const words = process.argv.slice(2), addresses = words.filter((w) => !w.startsWith('--'));
const option = (name: string, or: number) => Number(words.find((w) => w.startsWith(`--${name}=`))?.split('=')[1] ?? or);
const rounds = option('rounds', 3), seconds = option('seconds', 6);
if (!addresses.length) throw new Error('Which moment? Pass its address.');

const DEVICES = [
  { name: 'desktop', width: 1440, height: 900, sharp: 1, phone: false, slowdown: 1 },
  { name: 'phone', width: 390, height: 844, sharp: 3, phone: true, slowdown: 4 },
];
interface Reading { frame: number; worst: number; script: number; ready: number; loaded: number; pixels: number }

async function measure(browser: Browser, address: string, { width, height, sharp, phone, slowdown }: (typeof DEVICES)[number]): Promise<Reading> {
  const context = await browser.createBrowserContext(), page = await context.newPage();
  page.on('pageerror', (error) => { throw error; });
  await page.setViewport({ width, height, deviceScaleFactor: sharp, isMobile: phone, hasTouch: phone });
  // Notes when every picture was asked for, and how long the page worked on it. The page draws fewer pixels when pictures
  // come late, which would make two versions impossible to compare, so it is told that they never do.
  await page.evaluateOnNewDocument(() => {
    const log = { at: [] as number[], script: [] as number[] }, ask = window.requestAnimationFrame.bind(window);
    let real = 0, told = 0;
    Object.assign(window, { speedLog: log });
    window.requestAnimationFrame = (draw) => ask((now) => {
      if (now !== real) { told = real ? told + Math.min(30, now - real) : now; real = now; }
      const start = performance.now();
      draw(told);
      log.at.push(start); log.script.push(performance.now() - start);
    });
  });
  const cdp = await page.createCDPSession();
  let loaded = 0;
  await cdp.send('Network.enable');
  cdp.on('Network.loadingFinished', (e) => { loaded += e.encodedDataLength; });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  const start = performance.now();
  await page.goto(address, { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.ready === '1', { timeout: 60_000 });
  const ready = performance.now() - start, size = loaded;
  await new Promise((done) => setTimeout(done, 2000));
  await page.keyboard.press('Space');
  await new Promise((done) => setTimeout(done, 500));
  const reading = await page.evaluate(async (ms) => {
    const { speedLog: log } = window as unknown as { speedLog: { at: number[]; script: number[] } };
    log.at.length = log.script.length = 0;
    await new Promise((done) => setTimeout(done, ms));
    const gaps = log.at.slice(1).map((t, i) => t - log.at[i]).sort((a, b) => a - b), script = [...log.script].sort((a, b) => a - b);
    const canvas = document.querySelector('canvas')!;
    return { frame: gaps.reduce((a, b) => a + b, 0) / gaps.length, worst: gaps[Math.floor(gaps.length * 0.99)], script: script[script.length >> 1], pixels: canvas.width * canvas.height };
  }, seconds * 1000);
  await context.close();
  return { ...reading, ready, loaded: size };
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];
// Without the screen's own rhythm a new picture starts as soon as the last one is done, so the time between them is what one costs.
const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
try {
  for (const device of DEVICES) {
    const found = addresses.map(() => [] as Reading[]);
    for (let i = 0; i < rounds; i++) for (const [n, address] of addresses.entries()) found[n].push(await measure(browser, address, device));
    found.forEach((readings, n) => {
      const of = (key: keyof Reading) => middle(readings.map((r) => r[key]));
      console.log(`${device.name.padEnd(8)} ${addresses.length > 1 ? `address ${n + 1}  ` : ''}${of('frame').toFixed(1)} ms a picture (${Math.round(1000 / of('frame'))} a second), slowest 1% ${of('worst').toFixed(0)} ms, `
        + `processor ${of('script').toFixed(1)} ms, ${(of('pixels') / 1e6).toFixed(2)} million pixels, ready after ${(of('ready') / 1000).toFixed(1)} s, ${(of('loaded') / 1e6).toFixed(2)} MB`);
    });
  }
} finally {
  await browser.close();
}
