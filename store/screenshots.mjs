// Makes the 1280x800 store screenshots in store/screenshots/ from the demo gallery, with the extension loaded.
// Run: npm run build && node store/screenshots.mjs   (set PLAYWRIGHT_MODULE and BROWSER_CHANNEL as for npm test)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = fileURLToPath(new URL('../dist', import.meta.url));
const demo = fileURLToPath(new URL('./demo/', import.meta.url));
const out = fileURLToPath(new URL('./screenshots/', import.meta.url));
await mkdir(out, { recursive: true });

const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
  if (!/^[\w-]+\.(html|jpg)$/.test(name)) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(join(demo, name));
    res.writeHead(200, { 'content-type': extname(name) === '.html' ? 'text/html' : 'image/jpeg' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(8790, 'localhost', r));

const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), 'aica-shots-')), {
  channel: process.env.BROWSER_CHANNEL || 'chromium', headless: true, colorScheme: 'light',
  viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const extId = new URL(worker.url()).host;
  const set = (v) => worker.evaluate((v) => chrome.storage.local.set(v), v);
  await set({ mode: 'block', blockEdited: false });

  const page = await context.newPage();
  await page.goto('http://localhost:8790/');
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0].id);
  const settle = async (want) => {
    for (let i = 0; i < 60; i++) {
      const c = await worker.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'getCounts' }), tabId);
      if (want(c)) break;
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(600);
  };

  // The popup, rendered as a page that thinks the demo tab is the active one.
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 320, height: 560 });
  await popup.addInitScript((tabId) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (q) => (q.active ? [{ id: tabId, url: 'http://weekendwallpapers.example/' }] : query(q));
  }, tabId);
  const popupShot = async () => {
    await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
    await popup.waitForTimeout(700);
    const h = await popup.evaluate(() => document.body.scrollHeight);
    return popup.screenshot({ clip: { x: 0, y: 0, width: 320, height: h } });
  };

  const compose = async (file, pageShot, panel, title) => {
    const c = await context.newPage();
    const src = (b) => `data:image/png;base64,${b.toString('base64')}`;
    await c.setContent(`<body style="margin:0;width:1280px;height:800px;position:relative;overflow:hidden">
      <img src="${src(pageShot)}" style="position:absolute;inset:0">
      ${panel ? `<img src="${src(panel)}" style="position:absolute;right:24px;top:16px;width:320px;border-radius:10px;
        box-shadow:0 12px 40px rgba(0,0,0,.35),0 0 0 1px rgba(0,0,0,.12)">` : ''}
      ${title ? `<div style="position:absolute;left:40px;bottom:22px;font:600 22px system-ui;color:#fff;background:#5B2A86;
        padding:10px 16px;border-radius:8px">${title}</div>` : ''}</body>`);
    await c.waitForTimeout(200);
    await c.screenshot({ path: join(out, file), clip: { x: 0, y: 0, width: 1280, height: 800 } });
    await c.close();
  };

  await settle((c) => c.flagged === 4 && c.blocked === 3);
  await page.bringToFront();
  await compose('1-block.png', await page.screenshot(), await popupShot(), 'Media labeled as AI is blurred until you choose to look');

  await set({ mode: 'alert' });
  await settle((c) => c.blocked === 0);
  await page.bringToFront();
  await compose('2-alert.png', await page.screenshot(), null, 'Or just tag it, and see who labeled it');

  await set({ mode: 'block' });
  await settle((c) => c.blocked === 3);
  const box = await page.$eval('#city', (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 + 18 }; });
  await page.mouse.click(box.x, box.y);
  await settle((c) => c.revealed === 1);
  await page.bringToFront();
  await compose('3-reveal.png', await page.screenshot(), await popupShot(), 'One click shows it, and the popup keeps count');

  // Small promo tile (440x280) for the Chrome Web Store.
  const icon = (await readFile(join(dist, 'icons', 'icon-128.png'))).toString('base64');
  const tile = await context.newPage();
  await tile.setViewportSize({ width: 440, height: 280 });
  await tile.setContent(`<body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 34px;
    box-sizing:border-box;background:linear-gradient(135deg,#5B2A86,#2B0F45);color:#fff;font-family:system-ui">
    <img src="data:image/png;base64,${icon}" width="96" height="96">
    <div><div style="font:700 30px/1.1 system-ui">AI Content Alert</div>
    <div style="font:17px/1.35 system-ui;margin-top:10px;opacity:.9">Blurs images and videos that are labeled as AI-generated</div></div></body>`);
  await tile.screenshot({ path: join(out, 'promo-small-440x280.png') });
  console.log('wrote', out);
} finally {
  await context.close();
  server.close();
}
