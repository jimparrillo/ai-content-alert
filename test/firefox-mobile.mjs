// Live check of the phone version: runs dist/ in real Firefox, set to look like Firefox for Android, on m.youtube.com.
// It uses the internet and finds labeled videos by searching, so it isn't part of npm test.
// It doesn't replace a test on a phone: Android's own menus, permissions and memory limits aren't covered.
// Usage: npm run test:firefox-mobile  (set FIREFOX to the Firefox program if it isn't in the usual Mac place)
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIREFOX = process.env.FIREFOX || '/Applications/Firefox.app/Contents/MacOS/firefox';
const UA = 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0';
const dist = fileURLToPath(new URL('../dist', import.meta.url)).replace(/\/$/, '');
const shots = process.env.SHOTS; // folder for screenshots, optional
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${detail}`}`);
  if (!ok) failures++;
}

const profile = await mkdtemp(join(tmpdir(), 'aica-ff-'));
await writeFile(join(profile, 'user.js'), [
  ['general.useragent.override', UA], ['remote.active-protocols', 1], ['ui.primaryPointerCapabilities', 1], ['ui.allPointerCapabilities', 1],
  ['browser.shell.checkDefaultBrowser', false], ['datareporting.policy.dataSubmissionEnabled', false], ['media.volume_scale', '0'],
].map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));

const firefox = spawn(FIREFOX, ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0'], { stdio: ['ignore', 'ignore', 'pipe'] });
const closed = new Promise((r) => firefox.on('exit', r));
try {
  const address = await new Promise((resolve, reject) => {
    let log = '';
    firefox.stderr.on('data', (d) => { log += d; const m = log.match(/WebDriver BiDi listening on (ws:\S+)/); if (m) resolve(m[1]); });
    firefox.on('exit', () => reject(new Error(`Firefox closed early: ${log}`)));
    setTimeout(() => reject(new Error(`Firefox didn't start: ${log}`)), 20000);
  });
  const ws = new WebSocket(`${address}/session`);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('no connection to Firefox')); });
  let next = 1;
  const calls = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    const c = calls.get(m.id);
    if (c) { calls.delete(m.id); m.type === 'error' ? c.reject(new Error(`${m.error}: ${m.message}`)) : c.resolve(m.result); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { calls.set(next, { resolve, reject }); ws.send(JSON.stringify({ id: next++, method, params })); });

  await send('session.new', { capabilities: {} });
  await send('webExtension.install', { extensionData: { type: 'path', path: dist } });

  const open = async (url, wait = 'interactive') => {
    const { context } = await send('browsingContext.create', { type: 'tab' });
    await send('browsingContext.setViewport', { context, viewport: { width: 412, height: 800 } });
    await send('browsingContext.navigate', { context, url, wait });
    return context;
  };
  const run = async (context, fn, ...args) => {
    const r = await send('script.evaluate', { target: { context }, awaitPromise: true, expression: `(async () => JSON.stringify(await (${fn})(...${JSON.stringify(args)})))()` });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value ?? 'null');
  };
  const until = async (fn, ms = 25000) => {
    const end = Date.now() + ms;
    for (;;) { const v = await fn().catch(() => null); if (v || Date.now() > end) return v; await sleep(500); }
  };
  const shot = async (context, name) => {
    if (!shots) return;
    await send('browsingContext.activate', { context }); // hidden tabs don't redraw the overlay
    await sleep(2500);
    const { data } = await send('browsingContext.captureScreenshot', { context });
    await writeFile(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
  };
  /** Which videos the page's own blurred elements belong to, and whether the player is blurred. */
  const state = () => {
    const id = (a) => a?.getAttribute('href')?.match(/(?:v=|shorts\/)([\w-]{11})/)?.[1];
    const all = [...document.querySelectorAll('[data-aica-blur]')];
    const player = [...document.querySelectorAll('#movie_player video')].find((v) => !v.closest('a[href]'));
    const box = player?.closest('[data-aica-blur]');
    const r = box?.getBoundingClientRect();
    return { cards: [...new Set(all.map((e) => id(e.closest('a[href]'))).filter(Boolean))],
      player: !!r && r.width >= innerWidth * 0.95 && r.height > 150, size: r && [r.width, r.height], paused: player?.paused, hasPlayer: !!player };
  };

  const search = await open('https://m.youtube.com/results?search_query=veo+3+ai+short+film');
  const found = await until(async () => { const s = await run(search, state); return s.cards.length && s; }, 30000);
  check('labeled cards are blurred in search', !!found, JSON.stringify(await run(search, state)));
  await sleep(4000);
  const cards = (await run(search, state)).cards;
  await shot(search, 'search');

  // What YouTube's own watch page says about each card, read independently of the extension.
  const truth = await run(search, async () => {
    const links = [...document.querySelectorAll('a[href*="/watch?"], a[href*="/shorts/"]')]
      .filter((a) => a.querySelector('img') && a.getBoundingClientRect().top < innerHeight * 1.5)
      .map((a) => a.getAttribute('href').match(/(\/watch\?.*v=|\/shorts\/)([\w-]{11})/)).filter(Boolean);
    const out = {};
    for (const [, path, id] of links) { // a page that can't be read is left out
      const html = await fetch(path.startsWith('/shorts') ? `/shorts/${id}` : `/watch?v=${id}`).then((r) => r.text()).catch(() => null);
      if (html) out[id] = html.includes('x22Made with AI\\x22');
    }
    return out;
  });
  const wrong = cards.filter((id) => truth[id] === false);
  const missed = Object.keys(truth).filter((id) => truth[id] && !cards.includes(id));
  console.log(`      ${Object.keys(truth).length} cards near the screen, ${Object.values(truth).filter(Boolean).length} labeled by YouTube, ${cards.length} blurred`);
  check('no unlabeled card is blurred', !wrong.length, wrong.join());
  check('no labeled card is missed', !missed.length, missed.join());

  const labeled = cards[0] || 'vl1OEbharXY';
  const plain = Object.keys(truth).find((id) => !truth[id]) || 'jNQXAC9IVRw';
  const player = async (path) => {
    const context = await open(`https://m.youtube.com/${path}`);
    return { context, blurred: () => run(context, state).then((s) => s.player), state: () => run(context, state) };
  };
  const [watch, short, real] = await Promise.all([player(`watch?v=${labeled}`), player('shorts/qG5brUDymHw'), player(`watch?v=${plain}`)]);
  check('a labeled video is blurred while it plays', await until(watch.blurred));
  check('a blurred video is paused', (await watch.state()).paused === true, JSON.stringify(await watch.state()));
  check('a labeled Short is blurred', await until(short.blurred), JSON.stringify(await short.state()));
  await sleep(3000);
  const plainState = await real.state();
  check('an unlabeled video is left alone', plainState.hasPlayer && !plainState.player, JSON.stringify(plainState));
  for (const [n, p] of Object.entries({ watch, short, real })) await shot(p.context, n);

  check('a tap on the blurred Short reaches YouTube, and one on the button does not', await run(short.context, () => {
    const at = (y) => document.elementFromPoint(innerWidth / 2, y)?.localName;
    const hits = Array.from({ length: 60 }, (_, i) => at(100 + i * 10));
    return hits.includes('aica-layer') && hits.filter((h) => h === 'aica-layer').length < 8;
  }));

  // Moving to another video inside the app must not carry the blur over.
  await send('browsingContext.activate', { context: watch.context });
  const went = await run(watch.context, async () => {
    let a;
    for (let i = 0; i < 20 && !a; i++) {
      scrollTo(0, i * 100);
      await new Promise((r) => setTimeout(r, 400));
      a = [...document.querySelectorAll('ytm-watch a[href*="/watch?"]')].find((x) => x.querySelector('h3'));
    }
    if (!a) return null;
    a.scrollIntoView({ block: 'center' });
    await new Promise((r) => setTimeout(r, 500));
    const r = a.querySelector('h3').getBoundingClientRect();
    return { x: Math.round(r.x + 40), y: Math.round(r.y + r.height / 2) };
  });
  if (went) {
    await send('input.performActions', { context: watch.context, actions: [{ type: 'pointer', id: 'finger',
      actions: [{ type: 'pointerMove', ...went }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
    await sleep(6000);
    await shot(watch.context, 'moved');
    const now = await run(watch.context, async () => {
      const id = new URLSearchParams(location.search).get('v');
      return { id, labeled: (await (await fetch(`/watch?v=${id}`)).text()).includes('x22Made with AI\\x22') };
    });
    const s = await watch.state();
    check('after moving to another video, the blur matches that video', now.id !== labeled && s.player === now.labeled, JSON.stringify({ now, s }));
  } else check('a related video to move to was found', false);
} finally {
  firefox.kill();
  await closed;
  await rm(profile, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
