// Makes the store screenshots of the extension at work on live YouTube, 1280x800 each, in store/screenshots/.
// Nothing on the pages is staged, so what appears changes with YouTube. Look at every image before using it.
// Run: npm run build && node --experimental-websocket store/youtube-screenshots.mjs
//   (set PLAYWRIGHT_MODULE and BROWSER_CHANNEL as for npm test; the phone shots use Firefox, see test/firefox.mjs)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sleep, withPhoneFirefox } from '../test/firefox.mjs';

const SEARCH = process.env.SEARCH || 'ai generated nature short film';
const VIDEO = process.env.VIDEO || 'bYW_7rWjQMs'; // carries YouTube's AI label
const SHORT = process.env.SHORT || 'qG5brUDymHw'; // so does this Short
const CHANNEL = process.env.CHANNEL || '@glumlot'; // has labeled videos and thumbnails the on-device model flags

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = fileURLToPath(new URL('../dist', import.meta.url));
const out = process.env.OUT || fileURLToPath(new URL('./screenshots/', import.meta.url));
await mkdir(out, { recursive: true });

const profile = await mkdtemp(join(tmpdir(), 'aica-shots-'));
const context = await chromium.launchPersistentContext(profile, {
  channel: process.env.BROWSER_CHANNEL || 'chromium', headless: true, colorScheme: 'light',
  viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
const src = (b) => `data:image/png;base64,${b.toString('base64')}`;
const save = async (file, body) => {
  const c = await context.newPage();
  await c.setContent(`<body style="margin:0;width:1280px;height:800px;position:relative;overflow:hidden;font-family:system-ui">${body}</body>`);
  await sleep(300);
  await c.screenshot({ path: join(out, file) });
  await c.close();
  console.log('wrote', file);
};
const caption = (text) => `<div style="position:absolute;left:40px;bottom:22px;font:600 22px system-ui;color:#fff;background:#5B2A86;
  padding:10px 16px;border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,.35)">${text}</div>`;

const desktop = async () => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ mode: 'block', likely: true, blockLikely: true }));
  const pages = await Promise.all([
    [`results?search_query=${encodeURIComponent(SEARCH)}`], [`watch?v=${VIDEO}`, null, true], [`${CHANNEL}/videos`, 'ytd-rich-grid-renderer'],
  ].map(async ([path, top, narrow]) => {
    const page = await context.newPage();
    if (narrow) { // a 960 px window drops the sidebar of other people's videos; drawn at 4/3 it's still 1280x800
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 600, deviceScaleFactor: 4 / 3, mobile: false });
      page.shoot = async () => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    }
    await page.goto(`https://www.youtube.com/${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-aica-blur]', { timeout: 30000 });
    if (top) await page.$eval(top, (el) => scrollTo(0, el.getBoundingClientRect().top + scrollY - 130));
    await sleep(15000); // time for the remaining lookups and guesses
    return page;
  }));
  const shots = [];
  for (const page of pages) { // one at a time, because hidden tabs don't redraw the overlay
    await page.bringToFront();
    await sleep(2000);
    shots.push(await (page.shoot ? page.shoot() : page.screenshot()));
  }
  const files = [
    ['youtube-1-search.png', 'Videos YouTube labels as AI are blurred until you choose to look'],
    ['youtube-2-video.png', "Labeled videos don't play until you say so"],
    ['youtube-3-thumbnails.png', 'Optional: spot thumbnails that may be AI, checked on your device'],
  ];
  for (const [i, [file, text]] of files.entries()) await save(file, `<img src="${src(shots[i])}" style="position:absolute;inset:0">${caption(text)}`);

  // Alert mode, on the same search page.
  await worker.evaluate(() => chrome.storage.local.set({ mode: 'alert' }));
  await pages[0].bringToFront();
  await sleep(2500);
  await save('youtube-5-alert.png', `<img src="${src(await pages[0].screenshot())}" style="position:absolute;inset:0">${caption('Prefer to see everything? Alert mode just adds a tag')}`);
};

const phone = () => withPhoneFirefox(async ({ open, run, until, shot }) => {
  const tabs = await Promise.all([`results?search_query=${encodeURIComponent(SEARCH)}`, `shorts/${SHORT}`]
    .map((path) => open(`https://m.youtube.com/${path}`)));
  await Promise.all(tabs.map((t) => until(() => run(t, () => !!document.querySelector('[data-aica-blur]')), 30000)));
  await sleep(6000);
  const shots = [];
  for (const t of tabs) {
    await run(t, () => { // YouTube sometimes asks people to switch to its app; close that as a person would
      for (const b of document.querySelectorAll('button')) if (/^(close|dismiss|not now)$/i.test(b.getAttribute('aria-label') || b.textContent.trim())) b.click();
    });
    shots.push(await shot(t));
  }
  return shots;
}, { width: 360, height: 720, devicePixelRatio: 2 });

try {
  const [, shots] = await Promise.all([desktop(), phone()]);
  await save('youtube-4-phone.png', `<div style="position:absolute;inset:0;background:linear-gradient(135deg,#5B2A86,#2B0F45)">
    <div style="color:#fff;font:600 28px system-ui;text-align:center;padding-top:28px">On your phone too, in Firefox for Android</div>
    <div style="display:flex;justify-content:center;gap:120px;margin-top:26px">${shots.map((s) =>
      `<img src="${src(s)}" style="height:664px;border-radius:26px;border:8px solid #111;box-shadow:0 16px 44px rgba(0,0,0,.5)">`).join('')}</div></div>`);
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
process.exit(0);
