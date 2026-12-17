// Background: fetches media files and checks them for AI provenance, and keeps the toolbar badge current.
import { analyzeBytes } from './detect/analyze.js';
import { LIKELY_THRESHOLD, likelyAvailable, scoreImage } from './detect/likely.js';
import { MAX_BYTES, MAX_REMEMBERED_VIDEOS, badgeText } from './shared.js';
import { pageHtmlHasAiLabel, PAGE_MARKER_MAX_LENGTH } from './content/adapters/youtube.js';

const WASM_URL = chrome.runtime.getURL('c2pa_bg.wasm');
const cache = new Map(); // url -> Promise<result | null>
const CACHE_LIMIT = 1000;

async function fetchAndAnalyze(url) {
  const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
  if (!res.ok) return null;
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_BYTES) { res.body?.cancel(); return null; }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) return null;
  return analyzeBytes(bytes, res.headers.get('content-type') || '', WASM_URL);
}

function analyze(url) {
  if (!cache.has(url)) {
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(url, fetchAndAnalyze(url).catch(() => null));
  }
  return cache.get(url);
}

async function rememberVideo(id) {
  const { flaggedVideos = [] } = await chrome.storage.local.get('flaggedVideos');
  if (flaggedVideos.includes(id)) return;
  flaggedVideos.push(id);
  await chrome.storage.local.set({ flaggedVideos: flaggedVideos.slice(-MAX_REMEMBERED_VIDEOS) });
}

async function setBadge(tabId, counts) {
  const n = counts.flagged || 0;
  await chrome.action.setBadgeText({ tabId, text: badgeText(n) });
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#5B2A86' });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
  const title = n
    ? `AI Content Alert: ${n} labeled as AI on this page (${counts.blocked} blocked)`
    : 'AI Content Alert: nothing labeled as AI on this page';
  await chrome.action.setTitle({ tabId, title });
}

// ---------- YouTube video cards ----------
// A card's thumbnail carries no metadata, so the label is read from the video's own watch page.
// Pages are about 1.3 MB, so lookups run two at a time, stop reading once a label is found,
// and are cached: labeled ids forever (flaggedVideos), unlabeled ids for a week.

const UNLABELED_TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_UNLABELED = 5000;
const videoChecks = new Map(); // id -> Promise<boolean>
const queue = [];
let running = 0;

async function readUntilLabel(id) {
  const res = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, { credentials: 'omit' });
  if (!res.ok || !res.body) return false;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let tail = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return false;
    const text = tail + decoder.decode(value, { stream: true });
    if (pageHtmlHasAiLabel(text)) { reader.cancel(); return true; }
    tail = text.slice(-PAGE_MARKER_MAX_LENGTH);
  }
}

function pump() {
  while (running < 2 && queue.length) {
    const { id, resolve } = queue.shift();
    running++;
    readUntilLabel(id).catch(() => false).then(async (labeled) => {
      running--;
      if (labeled) await rememberVideo(id);
      else await rememberUnlabeled(id);
      resolve(labeled);
      pump();
    });
  }
}

async function rememberUnlabeled(id) {
  const { unlabeledVideos = {} } = await chrome.storage.local.get('unlabeledVideos');
  unlabeledVideos[id] = Date.now();
  const ids = Object.keys(unlabeledVideos);
  if (ids.length > MAX_UNLABELED) {
    ids.sort((a, b) => unlabeledVideos[a] - unlabeledVideos[b]);
    for (const old of ids.slice(0, ids.length - MAX_UNLABELED)) delete unlabeledVideos[old];
  }
  await chrome.storage.local.set({ unlabeledVideos });
}

async function checkVideo(id) {
  if (!videoChecks.has(id)) {
    videoChecks.set(id, (async () => {
      const { flaggedVideos = [], unlabeledVideos = {} } = await chrome.storage.local.get(['flaggedVideos', 'unlabeledVideos']);
      if (flaggedVideos.includes(id)) return true;
      if (unlabeledVideos[id] && Date.now() - unlabeledVideos[id] < UNLABELED_TTL) return false;
      return new Promise((resolve) => { queue.push({ id, resolve }); pump(); });
    })());
  }
  return videoChecks.get(id);
}

// ---------- "Likely AI" thumbnail guesses ----------
// Small thumbnails lose the detail the model needs, so this always fetches the full-size one.
// Scores are cached by video id. Thumbnails can be replaced, so they expire after a week.

const SCORE_TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_SCORES = 5000;
const likelyChecks = new Map(); // id -> Promise<boolean>, for checks in progress
let scoring = Promise.resolve(); // the model handles one thumbnail at a time

async function scoreThumbnail(id) {
  const { likelyScores = {} } = await chrome.storage.local.get('likelyScores');
  const cached = likelyScores[id];
  if (cached && Date.now() - cached.at < SCORE_TTL) return cached.score;
  const res = await fetch(`https://i.ytimg.com/vi/${id}/hq720.jpg`, { credentials: 'omit' });
  if (!res.ok) return 0; // no full-size thumbnail
  const score = await scoreImage(await res.blob());
  likelyScores[id] = { score: Math.round(score * 1000) / 1000, at: Date.now() };
  const ids = Object.keys(likelyScores);
  if (ids.length > MAX_SCORES) {
    ids.sort((a, b) => likelyScores[a].at - likelyScores[b].at);
    for (const old of ids.slice(0, ids.length - MAX_SCORES)) delete likelyScores[old];
  }
  await chrome.storage.local.set({ likelyScores });
  return score;
}

/** Resolves to true or false, or to null when this browser can't run the model or the check failed. */
async function checkLikely(id) {
  const { likely } = await chrome.storage.local.get({ likely: false });
  if (!likely || !(await likelyAvailable())) return null;
  if (!likelyChecks.has(id)) {
    const run = scoring.then(() => scoreThumbnail(id)).then((score) => score >= LIKELY_THRESHOLD);
    scoring = run.catch((e) => console.warn('Likely AI check failed', e));
    likelyChecks.set(id, run);
    run.catch(() => {}).finally(() => likelyChecks.delete(id));
  }
  return likelyChecks.get(id).catch(() => null);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'analyze' && typeof msg.url === 'string') {
    analyze(msg.url).then(sendResponse);
    return true;
  }
  if (msg?.type === 'counts' && sender.tab?.id != null) {
    setBadge(sender.tab.id, msg.counts).catch(() => {});
    return false;
  }
  if (msg?.type === 'checkVideo' && /^[\w-]{11}$/.test(msg.id || '')) {
    checkVideo(msg.id).then(sendResponse);
    return true;
  }
  if (msg?.type === 'checkLikely' && /^[\w-]{11}$/.test(msg.id || '')) {
    checkLikely(msg.id).then(sendResponse);
    return true;
  }
  if (msg?.type === 'likelyAvailable') {
    likelyAvailable().then(sendResponse);
    return true;
  }
  if (msg?.type === 'rememberVideo' && typeof msg.id === 'string') {
    rememberVideo(msg.id).then(() => sendResponse(true));
    return true;
  }
  return false;
});
