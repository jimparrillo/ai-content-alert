export const DEFAULT_SETTINGS = {
  mode: 'block',          // 'block' blurs flagged media until revealed (default), 'alert' only tags it
  blockEdited: false,     // also blur media that was only edited with AI
  paused: [],             // hostnames where scanning is off
  youtubeCards: true,     // look up YouTube's AI label for video cards (loads each video's page)
  likely: false,          // guess whether YouTube thumbnails are AI with an on-device model
  blockLikely: false,     // in Block mode, also blur those guesses
};

export const MAX_BYTES = 25 * 1024 * 1024; // larger files are skipped
export const MIN_SIDE = 100;               // images smaller than this (px) are skipped
export const MAX_REMEMBERED_VIDEOS = 2000;

export async function getSettings() {
  const s = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...s };
}

export function badgeText(n) {
  if (!n) return '';
  return n > 99 ? '99+' : String(n);
}
