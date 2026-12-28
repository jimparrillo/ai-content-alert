// YouTube adapter. YouTube re-encodes uploads, so its own AI label is the only provenance signal left.
// Checked against live pages on 2026-12-17: a labeled video shows an "AI" badge after the title
// (aria-label "AI: Content was made with AI") and a "How this was made / Made with AI" section in the description.
// The markup changes often, so this matches wording, not class names.

const LABEL_TEXT = /^(altered or synthetic content|ai-generated content|made with ai|ai-altered)$/i;
const BADGE_LABEL = /content was made with ai|altered or synthetic content/i;
// The same labels as they appear in the JSON inside a watch page's HTML.
// Phones get m.youtube.com, where that JSON sits in a JavaScript string with its quotes written as \x22.
const PAGE_MARKERS = /Content was made with AI|("|\\x22)content\1:\1(?:Made with AI|Altered or synthetic content)\1/;
const VIDEO_LINK = /(?:\/watch\?(?:.*&)?v=|\/shorts\/)([\w-]{11})/;

export function isYouTube(hostname) {
  return hostname === 'youtube.com' || hostname.endsWith('.youtube.com');
}

/**
 * True on YouTube's phone site. Its watch pages show only a bare "AI" badge with nothing tying it to a video id, and its
 * Shorts show no label at all, so there the playing video is looked up by id, the way cards are.
 */
export function isMobileSite(hostname) {
  return hostname === 'm.youtube.com';
}

/** The id of the video playing on a watch or Shorts page, or null. */
export function currentVideoId(loc) {
  const m = (loc.pathname + loc.search).match(VIDEO_LINK);
  return m ? m[1] : null;
}

/** The id of the video a link points to, or null. */
export function linkVideoId(href) {
  const m = (href || '').match(VIDEO_LINK);
  return m ? m[1] : null;
}

/**
 * True when the watch or Shorts area shows YouTube's AI disclosure.
 * Looks for an element whose whole text is the label, outside the comments.
 */
export function hasAiLabel(doc, videoId = null) {
  const roots = doc.querySelectorAll('ytd-watch-flexy, ytd-shorts, ytd-reel-video-renderer[is-active]');
  for (const root of roots) {
    // During in-app navigation the previous video's metadata can linger; skip it.
    const shown = root.getAttribute('video-id');
    if (videoId && shown && shown !== videoId) continue;
    for (const el of root.querySelectorAll('[aria-label]')) {
      if (BADGE_LABEL.test(el.getAttribute('aria-label')) && !el.closest('#comments, ytd-comments, #related')) return true;
    }
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (text.length < 10 || text.length > 40 || !LABEL_TEXT.test(text)) continue;
      const el = node.parentElement;
      if (!el || el.closest('#comments, ytd-comments, ytd-comment-thread-renderer, #related')) continue;
      if (el.textContent.trim().length > 40) continue; // part of longer free text, such as a description
      return true;
    }
  }
  return false;
}

/** The main player's video element. */
export function playerVideo(doc) {
  return doc.querySelector('#movie_player video, ytd-reel-video-renderer[is-active] video, ytd-shorts video, video.html5-main-video');
}

/**
 * The player's box. YouTube draws a still image over the video until it plays, and the video itself can be a different
 * size or off the screen, so blurring only the video would leave the picture showing. Null for card previews.
 */
export function playerBox(video) {
  return video.closest('a[href]') ? null : video.closest('#movie_player');
}

/** How far YouTube's fixed top and bottom bars reach into the screen, in px, so overlays can stay off them. */
export function fixedBars(doc, height) {
  const top = doc.querySelector('ytm-mobile-topbar-renderer, #masthead-container')?.getBoundingClientRect();
  const bottom = doc.querySelector('ytm-pivot-bar-renderer')?.getBoundingClientRect();
  return {
    top: top?.height ? Math.max(0, top.bottom) : 0,
    bottom: bottom?.height ? Math.max(0, height - bottom.top) : 0,
  };
}

/** Thumbnail images, and previews playing in their place, inside links to videos, as [element, videoId] pairs. */
export function thumbnails(doc) {
  const out = [];
  for (const a of doc.querySelectorAll('a[href*="/watch?"], a[href*="/shorts/"]')) {
    const id = linkVideoId(a.getAttribute('href'));
    if (!id) continue;
    for (const img of a.querySelectorAll('img, video')) out.push([img, id]);
  }
  return out;
}

/** Image hosts that only serve re-encoded thumbnails, so fetching them finds nothing. */
export function isStrippedImageHost(hostname) {
  return hostname.endsWith('ytimg.com') || hostname.endsWith('ggpht.com');
}

/** True when a watch page's HTML carries YouTube's AI label. Used to check video cards. */
export function pageHtmlHasAiLabel(html) {
  return PAGE_MARKERS.test(html);
}

export const PAGE_MARKER_MAX_LENGTH = 64;
