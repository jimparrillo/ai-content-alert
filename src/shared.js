export const DEFAULT_SETTINGS = {
  mode: 'block',          // 'block' blurs flagged media until revealed (default), 'alert' only tags it
  blockEdited: false,     // also blur media that was only edited with AI
  paused: [],             // hostnames where scanning is off
  youtubeCards: true,     // look up YouTube's AI label for video cards (loads each video's page)
  likely: false,          // guess whether YouTube thumbnails are AI with an on-device model
  blockLikely: false,     // in Block mode, also blur those guesses
};

export const MAX_BYTES = 25 * 1024 * 1024; // larger files are skipped
export const MAX_BYTES_ANDROID = 10 * 1024 * 1024; // the same on phones, to go easier on memory and mobile data
export const MIN_SIDE = 100;               // images smaller than this (px) are skipped
export const MAX_REMEMBERED_VIDEOS = 2000;

let androidCheck = null;
/** True in Firefox for Android. Only works in extension pages and the background, not in content scripts. */
export function isAndroid() {
  androidCheck ??= chrome.runtime.getPlatformInfo().then((p) => p.os === 'android').catch(() => false);
  return androidCheck;
}

export async function getSettings() {
  const s = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...s };
}

export function badgeText(n) {
  if (!n) return '';
  return n > 99 ? '99+' : String(n);
}
