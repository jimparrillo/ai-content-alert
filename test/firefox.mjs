// Drives real Firefox, set to look like Firefox for Android, with dist/ installed. No extra packages: it speaks WebDriver BiDi.
// Set FIREFOX to the Firefox program if it isn't in the usual Mac place.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIREFOX = process.env.FIREFOX || '/Applications/Firefox.app/Contents/MacOS/firefox';
const UA = 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0';
const dist = fileURLToPath(new URL('../dist', import.meta.url)).replace(/\/$/, '');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Starts Firefox (as a phone unless phone is false), runs fn with helpers for opening and reading pages, then closes it. */
export async function withPhoneFirefox(fn, { width = 412, height = 800, devicePixelRatio = 1, phone = true, extension = dist } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'aica-ff-'));
  await writeFile(join(profile, 'user.js'), [
    ...(phone ? [['general.useragent.override', UA], ['ui.primaryPointerCapabilities', 1], ['ui.allPointerCapabilities', 1]] : []),
    ['remote.active-protocols', 1],
    ['browser.shell.checkDefaultBrowser', false], ['datareporting.policy.dataSubmissionEnabled', false], ['media.volume_scale', '0'],
    ['layout.css.prefers-color-scheme.content-override', 1], // light, so pages don't change theme while loading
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
    await send('webExtension.install', { extensionData: { type: 'path', path: extension } });

    const open = async (url, wait = 'interactive') => {
      const { context } = await send('browsingContext.create', { type: 'tab' });
      await send('browsingContext.setViewport', { context, viewport: { width, height }, devicePixelRatio });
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
    /** A PNG of the page as a Buffer. */
    const shot = async (context) => {
      await send('browsingContext.activate', { context }); // hidden tabs don't redraw the overlay
      await sleep(2500);
      const { data } = await send('browsingContext.captureScreenshot', { context });
      return Buffer.from(data, 'base64');
    };
    return await fn({ send, open, run, until, shot });
  } finally {
    firefox.kill();
    await closed;
    await rm(profile, { recursive: true, force: true });
  }
}
