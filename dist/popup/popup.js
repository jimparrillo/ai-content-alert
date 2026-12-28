const DEFAULTS = { mode: 'block', blockEdited: false, paused: [], youtubeCards: true, likely: false, blockLikely: false };
const $ = (id) => document.getElementById(id);

const SITES = { origins: ['<all_urls>'] };
const isAndroid = chrome.runtime.getPlatformInfo().then((p) => p.os === 'android').catch(() => false);
isAndroid.then((android) => document.documentElement.classList.toggle('phone', android));

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? (await chrome.tabs.query({ active: true }))[0];
}

function hostOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname : null;
  } catch { return null; }
}

function showCounts(c) {
  $('total').textContent = c.flagged;
  $('total-label').textContent = c.paused ? 'scanning paused on this site' : 'labeled as AI on this page';
  $('detected').textContent = c.flagged;
  $('blocked').textContent = c.blocked;
  $('revealed').textContent = c.revealed;
  $('likely-count').textContent = c.likely;
  $('likely-row').hidden = !c.likely;
}

/** Turns the "guess" options off in the popup when this browser can't run the model. */
async function showLikely(enabled) {
  if (await isAndroid) { // the model doesn't run on phones, so don't offer it
    for (const id of ['likely-option', 'block-likely-row', 'likely-unavailable']) $(id).hidden = true;
    return;
  }
  const available = await chrome.runtime.sendMessage({ type: 'likelyAvailable' }).catch(() => false);
  $('likely').disabled = !available;
  $('likely').checked = enabled && available;
  $('likely-unavailable').hidden = !!available;
  $('block-likely-row').hidden = !$('likely').checked;
}

/** Firefox lets people withhold or remove site access. Without it nothing can be checked, so offer to grant it. */
async function showAccess() {
  const allowed = await chrome.permissions.contains(SITES).catch(() => true);
  $('access').hidden = allowed;
}

async function refreshCounts(tabId) {
  try {
    const c = await chrome.tabs.sendMessage(tabId, { type: 'getCounts' });
    if (c) { showCounts(c); return; }
  } catch {}
  $('unavailable').hidden = false;
  $('total-row').hidden = true;
  $('split').hidden = true;
}

(async () => {
  const tab = await activeTab();
  const host = hostOf(tab?.url || '');
  const s = await chrome.storage.local.get(DEFAULTS);

  $('site').textContent = host || 'This page';
  $('pause-host').textContent = host || 'this site';
  document.querySelector(`input[name=mode][value=${s.mode}]`).checked = true;
  $('block-edited').checked = s.blockEdited;
  $('youtube-cards').checked = s.youtubeCards;
  $('block-likely').checked = s.blockLikely;
  showLikely(s.likely);
  showAccess();
  isAndroid.then((android) => { if (android) $('cards-cost').textContent = '(uses about 0.15 MB of data per video)'; });
  $('grant').addEventListener('click', () => {
    // Firefox closes the popup when its own prompt opens, so there may be nothing left to update.
    chrome.permissions.request(SITES).then(showAccess).catch(() => {});
  });
  $('pause').checked = !!host && s.paused.includes(host);
  $('pause').disabled = !host;

  for (const input of document.querySelectorAll('input[name=mode]')) {
    input.addEventListener('change', () => chrome.storage.local.set({ mode: input.value }));
  }
  $('block-edited').addEventListener('change', (e) => chrome.storage.local.set({ blockEdited: e.target.checked }));
  $('youtube-cards').addEventListener('change', (e) => chrome.storage.local.set({ youtubeCards: e.target.checked }));
  $('likely').addEventListener('change', (e) => {
    $('block-likely-row').hidden = !e.target.checked;
    chrome.storage.local.set({ likely: e.target.checked });
  });
  $('block-likely').addEventListener('change', (e) => chrome.storage.local.set({ blockLikely: e.target.checked }));
  $('pause').addEventListener('change', async (e) => {
    const { paused } = await chrome.storage.local.get(DEFAULTS);
    const next = new Set(paused);
    if (e.target.checked) next.add(host); else next.delete(host);
    await chrome.storage.local.set({ paused: [...next] });
  });

  if (tab?.id != null) {
    await refreshCounts(tab.id);
    chrome.storage.onChanged.addListener(() => setTimeout(() => refreshCounts(tab.id), 100));
  }
})();
