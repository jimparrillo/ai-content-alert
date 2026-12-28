// Content script: finds images and videos, asks the background to check them, and tags or blurs the flagged ones.
import { DEFAULT_SETTINGS, MIN_SIDE } from '../shared.js';
import * as yt from './adapters/youtube.js';

const host = location.hostname;
const onYouTube = yt.isYouTube(host);
const onPhoneYouTube = yt.isMobileSite(host);

let settings = { ...DEFAULT_SETTINGS };
let paused = false;
let flaggedVideoIds = new Set();

/** element -> { result, revealed, key } for every flagged element on the page. */
const flagged = new Map();
/** Elements already sent for checking, keyed by the URL that was checked. */
let checked = new WeakMap();
/** Wait before checking again a file that couldn't be downloaded. */
const CHECK_RETRY_MS = 60 * 1000;
/** Images and videos waiting to load before their size is known. */
const waiting = new WeakSet();

// ---------- Overlay layer (shadow DOM, so page styles can't reach it) ----------

const layerHost = document.createElement('aica-layer');
const shadow = layerHost.attachShadow({ mode: 'closed' });
shadow.innerHTML = `<style>
  :host { all: initial; }
  .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
  .tag { position: fixed; pointer-events: auto; font: 600 11px/1 system-ui, -apple-system, sans-serif;
    color: #fff; background: #5B2A86; border-radius: 4px; padding: 4px 6px; letter-spacing: .02em;
    box-shadow: 0 0 0 1px rgba(255,255,255,.6); white-space: nowrap; }
  .tag.open { white-space: normal; line-height: 1.35; max-width: min(28em, calc(100vw - 24px)); z-index: 1; }
  .tag.likely { background: #8A4B00; }
  .panel { position: fixed; pointer-events: auto; display: flex; flex-direction: column; align-items: center;
    justify-content: center; gap: 8px; text-align: center; padding: 8px; box-sizing: border-box; overflow: hidden;
    font: 13px/1.35 system-ui, -apple-system, sans-serif; color: #fff; background: rgba(32, 12, 48, .55); }
  .panel p { margin: 0; max-width: 28em; text-shadow: 0 1px 2px rgba(0,0,0,.6); }
  .panel button { font: 600 13px/1 system-ui, -apple-system, sans-serif; color: #2B0F45; background: #fff;
    border: 0; border-radius: 6px; padding: 8px 12px; cursor: pointer; }
  .panel button:focus-visible { outline: 3px solid #C9A7F0; outline-offset: 2px; }
  .layer.phone .panel { pointer-events: none; } /* swipes and taps reach YouTube, so a blocked Short can be swiped past */
  .layer.phone .panel button { pointer-events: auto; }
  .panel.small p { display: none; }
  @media (pointer: coarse) { .tag { font-size: 12px; padding: 6px 8px; } .panel button { min-height: 40px; padding: 8px 16px; } }
</style><div class="layer"></div>`;
const layer = shadow.querySelector('.layer');
layer.classList.toggle('phone', onPhoneYouTube);
/** element -> { tag, panel } */
const marks = new Map();

function sourceLabel(result) {
  if (result.source === 'C2PA') return 'Content Credentials (C2PA)';
  if (result.source === 'IPTC') return 'IPTC metadata';
  return result.source;
}

/** Verdicts that count toward the badge. 'likely-ai' is a guess, so it's counted separately. */
const COUNTED = new Set(['ai', 'ai-edited']);

function isBlocked(entry) {
  if (settings.mode !== 'block' || entry.revealed) return false;
  if (entry.result.verdict === 'likely-ai') return settings.blockLikely;
  return entry.result.verdict === 'ai' || (entry.result.verdict === 'ai-edited' && settings.blockEdited);
}

/** Tag text, explanation, optional blur-panel wording, and an optional note for the tooltip, for a flagged item. */
function describe(result) {
  if (result.verdict === 'likely-ai') {
    return {
      tag: 'Likely AI',
      text: 'Looks AI-generated. This is a guess made on your device, not a label.',
      panel: 'Possibly AI generated thumbnail based on analysis, not a label.',
    };
  }
  const edited = result.verdict === 'ai-edited';
  const claim = edited ? 'edited with AI' : 'AI-generated';
  if (result.unverified) {
    return {
      tag: `${edited ? 'AI-edited' : 'AI'} · ${result.source} (unverified)`,
      text: `Marked as ${claim} by ${sourceLabel(result)}, but the signature doesn't match this file, so the label may have been altered or faked.`,
    };
  }
  return {
    tag: `${edited ? 'AI-edited' : 'AI'} · ${result.source}`,
    text: `Marked as ${claim} by ${sourceLabel(result)}.`,
    // Tooltip only, so the blur panel stays short.
    note: result.source === 'C2PA'
      ? `Signed by ${result.signedBy || 'an unnamed signer'}, which isn't checked against a list of trusted signers.` : '',
  };
}

/** The element to blur and cover for a flagged one: itself, except for YouTube's player. */
function boxOf(el) {
  return (onYouTube && el instanceof HTMLVideoElement && yt.playerBox(el)) || el;
}

function setBlur(el, m, on) {
  const box = on ? boxOf(el) : null;
  if (m.blurred && m.blurred !== box) m.blurred.removeAttribute('data-aica-blur');
  box?.setAttribute('data-aica-blur', '');
  m.blurred = box;
}

function render(el) {
  const entry = flagged.get(el);
  let m = marks.get(el);
  if (!entry) {
    if (m) { setBlur(el, m, false); m.tag.remove(); m.panel?.remove(); marks.delete(el); }
    return;
  }
  if (!m) {
    m = { tag: document.createElement('div'), panel: null, blurred: null };
    m.tag.className = 'tag';
    m.tag.setAttribute('role', 'note');
    // Touch screens have no tooltips, so a tap swaps the short tag for the full explanation and back.
    m.tag.addEventListener('click', () => { m.open = !m.open; render(el); });
    layer.append(m.tag);
    marks.set(el, m);
  }
  const { tag, text, note, panel = text } = describe(entry.result);
  m.tag.classList.toggle('likely', entry.result.verdict === 'likely-ai');
  m.tag.title = text + (entry.result.detail ? ` (${entry.result.detail})` : '') + (note ? ` ${note}` : '');
  m.tag.setAttribute('aria-label', m.tag.title);
  m.tag.textContent = m.open ? m.tag.title : tag;
  m.tag.classList.toggle('open', !!m.open);

  if (isBlocked(entry)) {
    setBlur(el, m, true);
    if (el instanceof HTMLVideoElement && !el.paused) el.pause();
    if (!m.panel) {
      m.panel = document.createElement('div');
      m.panel.className = 'panel';
      const p = document.createElement('p');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Show anyway';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const current = flagged.get(el); // the flag may have been replaced since the panel was made
        if (current) current.revealed = true;
        render(el);
        position();
        report();
      });
      m.panel.append(p, btn);
      layer.append(m.panel);
    }
    const what = el instanceof HTMLVideoElement ? 'video' : 'image';
    m.panel.querySelector('p').textContent = panel;
    m.panel.title = panel; // small thumbnails have no room for the text
    m.panel.querySelector('button').setAttribute('aria-label', `Show ${what}. ${panel}`);
    m.tag.hidden = true;
  } else {
    setBlur(el, m, false);
    m.panel?.remove();
    m.panel = null;
    m.tag.hidden = false;
  }
}

function renderAll() {
  for (const el of new Set([...flagged.keys(), ...marks.keys()])) render(el);
  position();
}

/** Whether YouTube shows a menu, dialog or bar over this point of the box. The box itself stays blurred underneath. */
function coveredAt(x, y, box) {
  let e = document.elementsFromPoint(x, y).find((e) => e !== layerHost);
  if (!e || box.contains(e)) return false;
  for (; e && !e.contains(box); e = e.parentElement) if (getComputedStyle(e).position === 'fixed') return true;
  return false;
}

let positionQueued = false;
function position() {
  if (positionQueued) return;
  positionQueued = true;
  requestAnimationFrame(() => {
    positionQueued = false;
    let bars = { top: 0, bottom: 0 };
    if (onYouTube && marks.size) {
      bars = yt.fixedBars(document, innerHeight);
      layer.style.clipPath = `inset(${bars.top}px 0 ${bars.bottom}px)`; // keeps YouTube's own menus tappable
    }
    for (const [el, m] of marks) {
      const box = boxOf(el);
      const r = box.getBoundingClientRect();
      let visible = el.isConnected && r.width > 0 && r.height > 0 &&
        r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
      if (visible && onYouTube) { // the middle of the part on screen
        const x = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
        const y = (Math.max(r.top, bars.top) + Math.min(r.bottom, innerHeight - bars.bottom)) / 2;
        visible = !coveredAt(x, y, box);
      }
      m.tag.style.display = visible && !m.tag.hidden ? '' : 'none';
      m.tag.style.left = `${Math.max(r.left, 0) + 6}px`;
      m.tag.style.top = `${Math.max(r.top, 0) + 6}px`;
      if (m.panel) {
        m.panel.style.display = visible ? '' : 'none';
        m.panel.style.left = `${r.left}px`;
        m.panel.style.top = `${r.top}px`;
        m.panel.style.width = `${r.width}px`;
        m.panel.style.height = `${r.height}px`;
        m.panel.classList.toggle('small', r.width < 220 || r.height < 120);
      }
    }
  });
}

// ---------- Flagging ----------

function flag(el, result, key) {
  const prev = flagged.get(el);
  if (prev && prev.key === key) return;
  flagged.set(el, { result, revealed: false, key });
  if (!layerHost.isConnected) document.documentElement.append(layerHost);
  render(el);
  position();
  report();
}

function unflag(el) {
  if (!flagged.delete(el)) return;
  render(el);
  report();
}

let lastReport = '';
function counts() {
  let blocked = 0, revealed = 0, edited = 0, likely = 0;
  let n = 0;
  for (const [el, entry] of flagged) {
    if (!el.isConnected) continue;
    if (entry.result.verdict === 'likely-ai') likely++;
    if (!COUNTED.has(entry.result.verdict)) continue;
    n++;
    if (isBlocked(entry)) blocked++;
    if (entry.revealed) revealed++;
    if (entry.result.verdict === 'ai-edited') edited++;
  }
  return { flagged: n, blocked, revealed, edited, likely, paused };
}

function report() {
  const c = counts();
  const s = JSON.stringify(c);
  if (s === lastReport) return;
  lastReport = s;
  chrome.runtime.sendMessage({ type: 'counts', counts: c }).catch(() => {});
}

// Videos stay paused while blurred.
document.addEventListener('play', (e) => {
  const entry = flagged.get(e.target);
  if (entry && isBlocked(entry)) e.target.pause();
}, true);

// ---------- Scanning ----------

function mediaUrl(el) {
  if (el instanceof HTMLImageElement) return el.currentSrc || el.src;
  if (el instanceof HTMLVideoElement) return el.currentSrc || el.src || el.querySelector('source')?.src || '';
  return '';
}

function bigEnough(el) {
  if (el instanceof HTMLImageElement) {
    if (!el.complete) return null; // not loaded yet
    return el.naturalWidth >= MIN_SIDE && el.naturalHeight >= MIN_SIDE;
  }
  // Videos are checked once the page has loaded their metadata, so a page can't make the extension
  // download videos it never loads itself.
  if (el.readyState < HTMLMediaElement.HAVE_METADATA) return null;
  return el.videoWidth >= MIN_SIDE && el.videoHeight >= MIN_SIDE;
}

async function check(el) {
  if (paused) return;
  const url = mediaUrl(el);
  if (!url || url.startsWith('blob:') || checked.get(el) === url) return;
  let parsed;
  try { parsed = new URL(url, location.href); } catch { return; }
  if (!/^(https?|data):$/.test(parsed.protocol)) return;
  if (onYouTube && yt.isStrippedImageHost(parsed.hostname)) return;
  const size = bigEnough(el);
  if (size === null) {
    if (!waiting.has(el)) {
      waiting.add(el);
      const loaded = el instanceof HTMLVideoElement ? 'loadedmetadata' : 'load';
      el.addEventListener(loaded, () => { waiting.delete(el); check(el); }, { once: true });
    }
    return;
  }
  if (!size) return;
  checked.set(el, url);
  let result = null;
  try {
    result = await chrome.runtime.sendMessage({ type: 'analyze', url: parsed.href });
  } catch { return; }
  if (checked.get(el) !== url) return; // src changed while waiting
  if (result?.failed) { // couldn't be downloaded; try again later
    setTimeout(() => { if (checked.get(el) === url) { checked.delete(el); scheduleScan(); } }, CHECK_RETRY_MS);
    return;
  }
  if (result) flag(el, result, `url:${url}`);
  else if (flagged.get(el)?.key?.startsWith('url:')) unflag(el);
}

/** Video ids already sent for a card lookup on this page. */
const askedVideos = new Set();
/** Waits before asking again about a video whose lookup failed: soon at first, since most failures are brief, then rarely. */
const LOOKUP_RETRIES_MS = [5 * 1000, 30 * 1000, 5 * 60 * 1000];
const failedLookups = new Map(); // video id -> how many times in a row
/** Video id -> whether its thumbnail looks AI-generated. Null while a check is running or if it can't run. */
const likelyVideos = new Map();

/** Phones look less far ahead, because each lookup uses mobile data. */
function nearViewport(el) {
  const r = el.getBoundingClientRect();
  const ahead = innerHeight * (onPhoneYouTube ? 0.5 : 1);
  return r.width > 0 && r.bottom > -ahead && r.top < innerHeight + ahead;
}

/** Asks the background whether a video carries YouTube's label, once per video, and rescans when it does. */
function lookUpVideo(id) {
  if (askedVideos.has(id)) return;
  askedVideos.add(id);
  const retry = () => {
    const n = failedLookups.get(id) || 0;
    failedLookups.set(id, n + 1);
    setTimeout(() => { askedVideos.delete(id); scheduleScan(); }, LOOKUP_RETRIES_MS[Math.min(n, LOOKUP_RETRIES_MS.length - 1)]);
  };
  chrome.runtime.sendMessage({ type: 'checkVideo', id }).then((labeled) => {
    if (labeled) { flaggedVideoIds.add(id); scheduleScan(); }
    if (labeled === null) retry();
  }).catch(retry); // the background was restarting, for example
}

function scanYouTube() {
  const id = yt.currentVideoId(location);
  const video = yt.playerVideo(document);
  if (video) {
    const entry = flagged.get(video);
    const preview = !!video.closest('a[href]'); // the phone site plays card previews in the same player
    if (id && !preview && onPhoneYouTube && !flaggedVideoIds.has(id)) lookUpVideo(id);
    if (id && !preview && (flaggedVideoIds.has(id) || yt.hasAiLabel(document, id))) {
      flag(video, { verdict: 'ai', source: 'YouTube', detail: 'YouTube AI label' }, `yt:${id}`);
      if (!flaggedVideoIds.has(id)) {
        flaggedVideoIds.add(id);
        chrome.runtime.sendMessage({ type: 'rememberVideo', id }).catch(() => {});
      }
    } else if ((entry?.key?.startsWith('yt:') && (preview || entry.key !== `yt:${id}`)) ||
               (!preview && /^(thumb|likely):/.test(entry?.key || ''))) {
      unflag(video); // same player element, new video without a label
    }
  }
  for (const [img, vid] of yt.thumbnails(document)) {
    const entry = flagged.get(img);
    if (!flaggedVideoIds.has(vid) && settings.youtubeCards && nearViewport(img)) lookUpVideo(vid);
    if (settings.likely && !flaggedVideoIds.has(vid) && !likelyVideos.has(vid) && nearViewport(img)) {
      likelyVideos.set(vid, null);
      chrome.runtime.sendMessage({ type: 'checkLikely', id: vid }).then((likely) => {
        likelyVideos.set(vid, likely);
        if (likely) scheduleScan();
      }).catch(() => likelyVideos.delete(vid));
    }
    if (flaggedVideoIds.has(vid)) {
      flag(img, { verdict: 'ai', source: 'YouTube', detail: 'video has YouTube AI label' }, `thumb:${vid}`);
    } else if (settings.likely && likelyVideos.get(vid)) {
      flag(img, { verdict: 'likely-ai', source: 'On-device model' }, `likely:${vid}`);
    } else if (/^(thumb|likely):/.test(entry?.key || '')) {
      unflag(img); // the card was reused for another video
    }
  }
}

function scan() {
  if (paused) return;
  for (const el of document.querySelectorAll('img, video')) check(el);
  if (onYouTube) scanYouTube();
  for (const el of flagged.keys()) if (!el.isConnected) flagged.delete(el);
  report();
}

let scanTimer = 0;
function scheduleScan() {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(scan, 300);
}

// ---------- Settings and messages ----------

function applyPause(next) {
  if (next === paused) return;
  paused = next;
  if (paused) {
    for (const el of [...flagged.keys()]) unflag(el);
    checked = new WeakMap(); // re-check everything when resumed; results are cached in the background
    askedVideos.clear();
  } else {
    scheduleScan();
  }
  report();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.mode) settings.mode = changes.mode.newValue ?? DEFAULT_SETTINGS.mode;
  if (changes.blockEdited) settings.blockEdited = !!changes.blockEdited.newValue;
  if (changes.youtubeCards) { settings.youtubeCards = changes.youtubeCards.newValue !== false; scheduleScan(); }
  if (changes.blockLikely) settings.blockLikely = !!changes.blockLikely.newValue;
  if (changes.likely) {
    settings.likely = !!changes.likely.newValue;
    for (const [id, likely] of likelyVideos) if (likely === null) likelyVideos.delete(id);
    if (!settings.likely) for (const [el, entry] of [...flagged]) if (entry.key.startsWith('likely:')) unflag(el);
    scheduleScan();
  }
  if (changes.flaggedVideos) flaggedVideoIds = new Set(changes.flaggedVideos.newValue || []);
  if (changes.paused) {
    settings.paused = changes.paused.newValue || [];
    applyPause(settings.paused.includes(host));
  }
  renderAll();
  if (changes.flaggedVideos && onYouTube) scheduleScan();
  lastReport = '';
  report();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'getCounts') {
    sendResponse({ ...counts(), host });
  }
  return false;
});

// ---------- Start ----------

(async () => {
  const stored = await chrome.storage.local.get({ ...DEFAULT_SETTINGS, flaggedVideos: [] });
  settings = { mode: stored.mode, blockEdited: stored.blockEdited, paused: stored.paused, youtubeCards: stored.youtubeCards,
    likely: stored.likely, blockLikely: stored.blockLikely };
  flaggedVideoIds = new Set(stored.flaggedVideos);
  paused = settings.paused.includes(host);

  new MutationObserver(scheduleScan).observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'href'],
  });
  addEventListener('scroll', position, { capture: true, passive: true });
  if (onYouTube) addEventListener('scroll', scheduleScan, { passive: true }); // cards scrolled into view
  addEventListener('resize', position, { passive: true });
  setInterval(position, 1000); // catches layout shifts that fire no event
  if (onYouTube) {
    addEventListener('yt-navigate-finish', scheduleScan);
    // A click may open or close a menu; look again as it appears and once it has slid in.
    addEventListener('click', () => { for (const ms of [50, 400]) setTimeout(position, ms); }, { capture: true, passive: true });
  }
  scan();
  report();
})();
