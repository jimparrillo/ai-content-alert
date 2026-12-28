// End-to-end test: loads dist/ into Chromium, opens the test pages, and checks what gets flagged.
// Run with: npm test
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as esbuild from 'esbuild';
import { serve } from './serve.mjs';
import { readIptc } from '../src/detect/iptc.js';

const require = createRequire(import.meta.url);
// To use a browser that's already installed, set PLAYWRIGHT_MODULE (path to playwright-core) and BROWSER_CHANNEL (such as msedge).
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
// EXTENSION_DIR tests another unpacked copy, such as the Chrome store zip extracted.
const dist = process.env.EXTENSION_DIR || fileURLToPath(new URL('../dist', import.meta.url));
const PORT = 8788;
const BASE = `http://localhost:${PORT}`;

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failures++;
}

const server = await serve(PORT);
const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), 'aica-')), {
  channel: process.env.BROWSER_CHANNEL || 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');

  await worker.evaluate(() => chrome.storage.local.set({ mode: 'alert' })); // start in Alert to check tagging alone
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}/index.html`);

  // Tags live in a closed shadow root, so read state from the blur attribute and the content script's counts.
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0]?.id);
  const counts = () => worker.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'getCounts' }), tabId);
  const badge = () => worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
  const blurred = () => page.$$eval('[data-aica-blur]', (els) => els.map((e) => e.id).sort());
  const waitFor = async (fn, want, ms = 15000) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await fn();
      if (JSON.stringify(last) === JSON.stringify(want)) return last;
      await new Promise((r) => setTimeout(r, 250));
    }
    return last;
  };

  // Alert mode: 3 images + 1 video + 1 late image = 5 flagged, nothing blurred.
  let c = await waitFor(async () => (await counts()).flagged, 5);
  check('alert mode flags 5 items (C2PA, IPTC, AI-edited, video, late image)', c === 5, `got ${c}`);
  const full = await counts();
  check('one of them is AI-edited', full.edited === 1, JSON.stringify(full));
  check('nothing is blurred in alert mode', (await blurred()).length === 0, JSON.stringify(await blurred()));
  check('badge shows 5', (await waitFor(badge, '5')) === '5', await badge());
  const title = await worker.evaluate((id) => chrome.action.getTitle({ tabId: id }), tabId);
  check('badge title names the count for screen readers', title.includes('5 labeled as AI'), title);

  // Block mode: AI-generated items blur, the AI-edited one doesn't.
  await worker.evaluate(() => chrome.storage.local.set({ mode: 'block' }));
  const wantBlur = ['ai-c2pa', 'ai-iptc', 'ai-video', 'late-ai'];
  let b = await waitFor(blurred, wantBlur);
  check('block mode blurs AI-generated items only', JSON.stringify(b) === JSON.stringify(wantBlur), JSON.stringify(b));
  c = await counts();
  check('popup counts split 5 detected, 4 blocked', c.flagged === 5 && c.blocked === 4, JSON.stringify(c));

  // The blurred video must not play.
  await page.$eval('#ai-video', (v) => v.play().catch(() => {}));
  await page.waitForTimeout(300);
  check('blurred video stays paused', await page.$eval('#ai-video', (v) => v.paused));

  // "Also blur AI-edited" setting.
  await worker.evaluate(() => chrome.storage.local.set({ blockEdited: true }));
  b = await waitFor(blurred, [...wantBlur, 'ai-edited'].sort());
  check('AI-edited setting blurs the AI-edited image too', b.includes('ai-edited'), JSON.stringify(b));
  await worker.evaluate(() => chrome.storage.local.set({ blockEdited: false }));

  // Click to reveal: the "Show anyway" button sits in the closed shadow root over the image, so click its position.
  const box = await page.$eval('#ai-c2pa', (el) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.waitForTimeout(400);
  await page.mouse.click(box.x, box.y + 18); // the button sits just under the panel's text line
  b = await waitFor(blurred, ['ai-iptc', 'ai-video', 'late-ai']);
  check('"Show anyway" reveals that one image', !b.includes('ai-c2pa'), JSON.stringify(b));
  c = await counts();
  check('revealed item is counted', c.revealed === 1 && c.blocked === 3, JSON.stringify(c));

  // Pause on this site clears everything.
  await worker.evaluate(() => chrome.storage.local.set({ paused: ['localhost'] }));
  c = await waitFor(async () => (await counts()).flagged, 0);
  check('pausing the site clears flags', c === 0, `got ${c}`);
  check('badge clears when paused', (await waitFor(badge, '')) === '', await badge());
  await worker.evaluate(() => chrome.storage.local.set({ paused: [], mode: 'alert' }));

  // Google Verify AI results arrive from the right-click menu; simulate them.
  c = await waitFor(async () => (await counts()).flagged, 5);
  check('resuming the site brings the flags back', c === 5, `got ${c}`);

  check('no page errors', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: fileURLToPath(new URL('./last-run.png', import.meta.url)), fullPage: true });

  // YouTube adapter, against a mock page (not real YouTube markup).
  const { outputFiles } = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/content/adapters/youtube.js', import.meta.url))],
    bundle: true, format: 'iife', globalName: 'yt', write: false,
  });
  const mock = await context.newPage();
  await mock.goto(`${BASE}/youtube-mock.html`);
  await mock.addScriptTag({ content: outputFiles[0].text });
  const r = await mock.evaluate(() => ({
    label: yt.hasAiLabel(document),
    video: !!yt.playerVideo(document),
    thumbs: yt.thumbnails(document).map(([, id]) => id),
    id: yt.currentVideoId(new URL('https://www.youtube.com/watch?v=abcdefghijk&t=3')),
    shorts: yt.currentVideoId(new URL('https://www.youtube.com/shorts/ZYXWVUTSRQP')),
  }));
  check('YouTube adapter finds the AI label', r.label);
  check('YouTube adapter finds the player video', r.video);
  check('YouTube adapter reads thumbnail video ids', JSON.stringify(r.thumbs) === '["abcdefghijk","ZYXWVUTSRQP"]', JSON.stringify(r.thumbs));
  check('YouTube adapter reads watch and Shorts ids', r.id === 'abcdefghijk' && r.shorts === 'ZYXWVUTSRQP', JSON.stringify(r));
  await mock.evaluate(() => document.querySelector('.label').remove());
  const stillLabel = await mock.evaluate(() => yt.hasAiLabel(document));
  check('YouTube adapter ignores comments and long description text', !stillLabel);
  const ytBadge = await mock.evaluate(() => {
    const flexy = document.querySelector('ytd-watch-flexy');
    flexy.setAttribute('video-id', 'abcdefghijk');
    flexy.insertAdjacentHTML('afterbegin', '<div class="badge" aria-label="AI: Content was made with AI"><div>AI</div></div>');
    return { match: yt.hasAiLabel(document, 'abcdefghijk'), stale: yt.hasAiLabel(document, 'zzzzzzzzzzz') };
  });
  check('YouTube adapter reads the "AI" badge after the title', ytBadge.match);
  check('YouTube adapter ignores a badge left over from the previous video', !ytBadge.stale);
  const html = await mock.evaluate(() => [
    yt.pageHtmlHasAiLabel('..."accessibility":{"label":"AI: Content was made with AI"}...'),
    yt.pageHtmlHasAiLabel('..."trailingLabel":{"content":"Made with AI","commandRuns"...'),
    yt.pageHtmlHasAiLabel('..."title":"I made this with AI tools"...'),
    yt.pageHtmlHasAiLabel(String.raw`...\x7b\x22content\x22:\x22Made with AI\x22...`), // as m.youtube.com writes it
    yt.pageHtmlHasAiLabel(String.raw`...my favourite?\\n\\nMade with AI in mind...`),
  ]);
  check('card lookup spots the label in a watch page', html[0] && html[1], JSON.stringify(html));
  check('card lookup ignores titles that mention AI', !html[2]);
  check('card lookup spots the label in a phone watch page', html[3] && !html[4], JSON.stringify(html));

  // The popup on a phone: fills the width, scrolls no further than it, and leaves out what phones can't run.
  const extId = new URL(worker.url()).host;
  const popup = await context.newPage();
  const cdp = await context.newCDPSession(popup);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
  await popup.addInitScript(() => {
    chrome.runtime.getPlatformInfo = async () => ({ os: 'android' });
    chrome.permissions.contains = async () => false;
  });
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.waitForTimeout(500);
  const phone = await popup.evaluate(() => ({
    width: document.body.offsetWidth, overflow: document.documentElement.scrollWidth - innerWidth,
    likely: document.getElementById('likely-option').offsetHeight + document.getElementById('likely-unavailable').offsetHeight,
    access: document.getElementById('access').offsetHeight > 0,
    smallest: Math.min(...[...document.querySelectorAll('.mode label, .check, button')].map((e) => e.offsetHeight).filter(Boolean)),
  }));
  check('phone popup fills the screen without sideways scrolling', phone.width === 360 && phone.overflow <= 0, JSON.stringify(phone));
  check('phone popup leaves out the on-device model', phone.likely === 0, JSON.stringify(phone));
  check('phone popup has finger-sized controls', phone.smallest >= 44, JSON.stringify(phone));
  check('popup offers to grant site access when it is missing', phone.access, JSON.stringify(phone));
  if (process.env.SHOTS) await popup.screenshot({ path: join(process.env.SHOTS, 'popup.png') });
  await popup.close();

  // "Likely AI" guesses, on a stand-in YouTube results page. Scores are seeded, so the outcome doesn't depend on the model.
  const now = Date.now();
  const ids = { label: 'labeledvid1', likely: 'likelyvid01', real: 'realvideo01' };
  await worker.evaluate(({ ids, now }) => chrome.storage.local.set({
    mode: 'block', likely: false, blockLikely: false,
    flaggedVideos: [ids.label],
    unlabeledVideos: { [ids.likely]: now, [ids.real]: now },
    likelyScores: { [ids.likely]: { score: 0.93, at: now }, [ids.real]: { score: 0.4, at: now } },
  }), { ids, now });
  const card = (id) => `<a href="/watch?v=${id}" style="display:block"><img id="${id}" width="320" height="180"
    src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='320' height='180'/>"></a>`;
  await context.route('https://www.youtube.com/**', (route) => route.fulfill({
    contentType: 'text/html', body: `<!doctype html><title>results</title>${Object.values(ids).map(card).join('')}`,
  }));
  const results = await context.newPage();
  await results.goto('https://www.youtube.com/results?search_query=test');
  const resultsTab = await worker.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.youtube.com/*' }))[0]?.id);
  const ytCounts = () => worker.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'getCounts' }), resultsTab);
  const ytBlurred = () => results.$$eval('[data-aica-blur]', (els) => els.map((e) => e.id).sort());
  const set = (values) => worker.evaluate((v) => chrome.storage.local.set(v), values);

  let y = await waitFor(async () => (await ytCounts()).flagged, 1);
  check('likely AI is off by default', y === 1 && (await ytCounts()).likely === 0, JSON.stringify(await ytCounts()));

  const gpu = await worker.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    return !!adapter && !adapter.info?.isFallbackAdapter;
  });
  await set({ likely: true });
  if (gpu) {
    y = await waitFor(async () => (await ytCounts()).likely, 1);
    const yc = await ytCounts();
    check('likely AI flags the high-scoring thumbnail only', y === 1, JSON.stringify(yc));
    check('likely AI stays out of the detected and blocked counts', yc.flagged === 1 && yc.blocked === 1, JSON.stringify(yc));
    const ytBadgeText = await worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), resultsTab);
    check('likely AI stays out of the badge', ytBadgeText === '1', ytBadgeText);
    check('likely AI is tagged, not blurred, in block mode', JSON.stringify(await ytBlurred()) === JSON.stringify([ids.label]), JSON.stringify(await ytBlurred()));
    await set({ blockLikely: true });
    let yb = await waitFor(ytBlurred, [ids.label, ids.likely].sort());
    check('"blur these guesses too" blurs it', yb.includes(ids.likely) && !yb.includes(ids.real), JSON.stringify(yb));
    await set({ flaggedVideos: [ids.label, ids.likely] });
    y = await waitFor(async () => { const v = await ytCounts(); return [v.flagged, v.likely]; }, [2, 0]);
    check("YouTube's own label replaces the guess", JSON.stringify(y) === '[2,0]', JSON.stringify(y));
    await set({ flaggedVideos: [ids.label] });
    await waitFor(async () => (await ytCounts()).likely, 1);
    await set({ likely: false });
    y = await waitFor(async () => (await ytCounts()).likely, 0);
    check('turning it off clears the guesses', y === 0, `got ${y}`);
  } else {
    await results.waitForTimeout(1000);
    check('without WebGPU, likely AI flags nothing', (await ytCounts()).likely === 0, JSON.stringify(await ytCounts()));
    console.log('SKIP  likely AI checks that need WebGPU');
  }

  // YouTube's own menus open over cards. The panel must not sit on top of them, and the card must stay blurred under them.
  const onTop = () => results.evaluate((id) => {
    const r = document.getElementById(id).getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).localName;
  }, ids.label);
  await results.bringToFront();
  check('the blur panel covers a blocked card', (await waitFor(onTop, 'aica-layer')) === 'aica-layer', await onTop());
  await results.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<div id="menu" style="position:fixed;inset:0;background:#fff"><button style="width:100%;height:100%">Menu</button></div>'));
  check('a menu opened over the card is not covered', (await waitFor(onTop, 'button')) === 'button', await onTop());
  check('the card stays blurred under the menu', (await ytBlurred()).includes(ids.label));
  await results.evaluate(() => document.getElementById('menu').remove());
  check('the panel returns when the menu closes', (await waitFor(onTop, 'aica-layer')) === 'aica-layer', await onTop());

  // Background lookups, called from an extension page with the network stubbed where a failure is needed.
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${new URL(worker.url()).host}/popup/popup.html`);
  const ask = (msg) => ext.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const remembered = (id) => worker.evaluate(async (id) => {
    const { unlabeledVideos = {} } = await chrome.storage.local.get('unlabeledVideos');
    return id in unlabeledVideos;
  }, id);
  /** Answers watch-page requests with the given status and body. A status of 0 means the network is down. */
  const stubWatch = (status, body = '') => worker.evaluate(([status, body]) => {
    globalThis.realFetch ??= globalThis.fetch;
    globalThis.watchRequests = 0;
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('/watch?')) return globalThis.realFetch(url, init);
      globalThis.watchRequests++;
      if (!status) throw new TypeError('Failed to fetch');
      return new Response(body, { status });
    };
  }, [status, body]);
  const WATCH = '<script>var ytInitialData = {"a":1};</script>';
  const LABELED = `${WATCH}"label":"AI: Content was made with AI"`;

  await stubWatch(0);
  check('a failed lookup is not an answer', (await ask({ type: 'checkVideo', id: 'offlinevid1' })) === null);
  check('a failed lookup is not saved as unlabeled', !(await remembered('offlinevid1')));
  await stubWatch(200, '<title>Before you continue to YouTube</title>');
  await ask({ type: 'checkVideo', id: 'consentvid1' });
  check('a page that is not a watch page is not saved as unlabeled', !(await remembered('consentvid1')));
  await stubWatch(200, WATCH);
  check('an unlabeled video is saved as unlabeled', (await ask({ type: 'checkVideo', id: 'unlabeled01' })) === false && await remembered('unlabeled01'));
  await stubWatch(200, LABELED);
  check('a failed lookup is tried again and finds the label', (await ask({ type: 'checkVideo', id: 'offlinevid1' })) === true);
  await stubWatch(200, WATCH);
  const raceIds = Array.from({ length: 10 }, (_, i) => `racevideo0${i}`);
  await Promise.all(raceIds.map((id) => ask({ type: 'checkVideo', id })));
  const kept = (await Promise.all(raceIds.map(remembered))).filter(Boolean).length;
  check('lookups finishing together are all saved', kept === raceIds.length, `${kept} of ${raceIds.length}`);
  await stubWatch(0);
  await set({ mode: 'block' });
  ids.label = 'retriedvid1'; // the stand-in results page now shows this video too
  const retried = await context.newPage();
  await retried.goto('https://www.youtube.com/results?search_query=retry');
  await retried.waitForTimeout(2000);
  const early = await retried.$$eval('[data-aica-blur]', (els) => els.map((e) => e.id));
  await stubWatch(200, LABELED);
  const late = await waitFor(() => retried.$eval('#retriedvid1', (e) => e.hasAttribute('data-aica-blur')), true, 10000);
  check('a card whose lookup failed is checked again within seconds', !early.includes('retriedvid1') && late, JSON.stringify({ early, late }));
  await retried.close();
  await stubWatch(429);
  await ask({ type: 'checkVideo', id: 'ratelimit01' });
  await ask({ type: 'checkVideo', id: 'ratelimit02' });
  check('lookups stop while YouTube is limiting requests', (await worker.evaluate(() => globalThis.watchRequests)) === 1 && !(await remembered('ratelimit01')));
  await worker.evaluate(() => { globalThis.fetch = globalThis.realFetch; });

  // Files sent without a Content-Length header, so the size is only known by reading them.
  const MB = 1024 * 1024;
  let sent = 0;
  const sample = await readFile(new URL('./pages/samples/ai-iptc.jpg', import.meta.url));
  let active = 0, maxActive = 0, unloadedRequests = 0;
  const chunked = http.createServer(async (req, res) => {
    if (req.url === '/videos.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><video id="v" preload="none" width="320" height="180" src="/unloaded.mp4"></video>');
      return;
    }
    if (req.url === '/unloaded.mp4') unloadedRequests++;
    if (req.url === '/altered.jpg' || req.url === '/signed.jpg') {
      const signed = await readFile(new URL('./pages/samples/ai-c2pa.jpg', import.meta.url));
      if (req.url === '/altered.jpg') signed[signed.length - 200] ^= 0xff; // a pixel byte changed after signing
      res.writeHead(200, { 'content-type': 'image/jpeg' }).end(signed);
      return;
    }
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    if (req.url.startsWith('/slow/')) {
      maxActive = Math.max(maxActive, ++active);
      await new Promise((r) => setTimeout(r, 300));
      active--;
    }
    if (req.url !== '/huge.jpg') { res.write(sample); res.end(); return; }
    while (sent < 200 * MB && !res.destroyed) {
      sent += MB;
      if (!res.write(Buffer.alloc(MB))) await new Promise((r) => { const go = () => { res.off('drain', go); res.off('close', go); r(); }; res.on('drain', go); res.on('close', go); });
    }
    res.end();
  });
  await new Promise((r) => chunked.listen(PORT + 1, r));
  const small = await ask({ type: 'analyze', url: `http://localhost:${PORT + 1}/small.jpg` });
  check('a file with no stated size is still checked', small?.verdict === 'ai', JSON.stringify(small));
  const huge = await ask({ type: 'analyze', url: `http://localhost:${PORT + 1}/huge.jpg` });
  check('an oversized file with no stated size is dropped early', huge === null && sent < 60 * MB, `read ${sent / MB} MB`);

  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => ask({ type: 'analyze', url: `http://localhost:${PORT + 1}/slow/${i}.jpg` })));
  check('only a few files are checked at once', maxActive <= 4 && maxActive > 0, `${maxActive} at once`);
  check('every queued file is still checked', many.every((r) => r?.verdict === 'ai'), JSON.stringify(many.map((r) => r?.verdict)));

  const flaky = `http://localhost:${PORT + 1}/flaky.jpg`;
  await worker.evaluate((flaky) => {
    globalThis.realFetch ??= globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url) === flaky) throw new TypeError('Failed to fetch');
      return globalThis.realFetch(url, init);
    };
  }, flaky);
  const firstTry = await ask({ type: 'analyze', url: flaky });
  await worker.evaluate(() => { globalThis.fetch = globalThis.realFetch; });
  const secondTry = await ask({ type: 'analyze', url: flaky });
  check('a file that failed to download is checked again', !firstTry?.verdict && secondTry?.verdict === 'ai', JSON.stringify([firstTry, secondTry]));

  const signedResult = await ask({ type: 'analyze', url: `http://localhost:${PORT + 1}/signed.jpg` });
  check('an intact C2PA label is verified and names its signer', signedResult?.verdict === 'ai' && !signedResult.unverified && signedResult.signedBy === 'Test', JSON.stringify(signedResult));
  const altered = await ask({ type: 'analyze', url: `http://localhost:${PORT + 1}/altered.jpg` });
  check('a C2PA label on a changed file is flagged as unverified', altered?.verdict === 'ai' && altered.unverified === true, JSON.stringify(altered));

  const vids = await context.newPage();
  await vids.goto(`http://localhost:${PORT + 1}/videos.html`);
  await vids.waitForTimeout(2500);
  check("a video the page hasn't loaded isn't downloaded", unloadedRequests === 0, `${unloadedRequests} request(s)`);
  await vids.close();

  chunked.closeAllConnections();
  chunked.close();

  // IPTC reader on crafted text that used to make its patterns slow down quadratically.
  for (const unit of ['<Iptc4xmpExt:DigitalSourceType ', '<Iptc4xmpExt:DigitalSourceType rdf:resource']) {
    const crafted = new TextEncoder().encode(unit.repeat(Math.floor(2 * MB / unit.length)));
    const t = performance.now();
    readIptc(crafted);
    const ms = Math.round(performance.now() - t);
    check(`IPTC reader stays fast on crafted text (${unit.slice(13, 30)}...)`, ms < 1000, `${ms} ms for 2 MB`);
  }
  const dst = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';
  const spellings = [
    `<rdf:Description Iptc4xmpExt:DigitalSourceType="${dst}"/>`,
    `<Iptc4xmpExt:DigitalSourceType>${dst}</Iptc4xmpExt:DigitalSourceType>`,
    `<Iptc4xmpExt:DigitalSourceType rdf:resource="${dst}"/>`,
  ].map((x) => readIptc(new TextEncoder().encode(`junk ${x} junk`))?.verdict);
  check('IPTC reader reads all three XMP spellings', spellings.every((v) => v === 'ai'), JSON.stringify(spellings));
  // Cache cleanup runs once when the extension starts with old caches.
  const restart = async (values) => {
    await worker.evaluate((v) => chrome.storage.local.set(v), values);
    const next = context.waitForEvent('serviceworker');
    await worker.evaluate(() => chrome.runtime.reload()).catch(() => {});
    worker = await next;
    await new Promise((r) => setTimeout(r, 1000));
    return worker.evaluate(() => chrome.storage.local.get(['cacheVersion', 'unlabeledVideos']));
  };
  let after = await restart({ cacheVersion: 1, unlabeledVideos: { stalevideo1: Date.now() } });
  check('old unlabeled results are cleared once', after.cacheVersion === 2 && !after.unlabeledVideos, JSON.stringify(after));
  after = await restart({ unlabeledVideos: { freshvideo1: Date.now() } });
  check('newer unlabeled results are kept', !!after.unlabeledVideos?.freshvideo1, JSON.stringify(after));

  const addr = server.address().address;
  check('test server accepts local connections only', ['127.0.0.1', '::1'].includes(addr), addr);
} finally {
  await context.close();
  server.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
