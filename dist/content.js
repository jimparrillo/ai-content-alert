(() => {
  // src/shared.js
  var DEFAULT_SETTINGS = {
    mode: "block",
    // 'block' blurs flagged media until revealed (default), 'alert' only tags it
    blockEdited: false,
    // also blur media that was only edited with AI
    paused: [],
    // hostnames where scanning is off
    youtubeCards: true,
    // look up YouTube's AI label for video cards (loads each video's page)
    likely: false,
    // guess whether YouTube thumbnails are AI with an on-device model
    blockLikely: false
    // in Block mode, also blur those guesses
  };
  var MAX_BYTES = 25 * 1024 * 1024;
  var MAX_BYTES_ANDROID = 10 * 1024 * 1024;
  var MIN_SIDE = 100;

  // src/content/adapters/youtube.js
  var LABEL_TEXT = /^(altered or synthetic content|ai-generated content|made with ai|ai-altered)$/i;
  var BADGE_LABEL = /content was made with ai|altered or synthetic content/i;
  var VIDEO_LINK = /(?:\/watch\?(?:.*&)?v=|\/shorts\/)([\w-]{11})/;
  function isYouTube(hostname) {
    return hostname === "youtube.com" || hostname.endsWith(".youtube.com");
  }
  function isMobileSite(hostname) {
    return hostname === "m.youtube.com";
  }
  function currentVideoId(loc) {
    const m = (loc.pathname + loc.search).match(VIDEO_LINK);
    return m ? m[1] : null;
  }
  function linkVideoId(href) {
    const m = (href || "").match(VIDEO_LINK);
    return m ? m[1] : null;
  }
  function hasAiLabel(doc, videoId = null) {
    const roots = doc.querySelectorAll("ytd-watch-flexy, ytd-shorts, ytd-reel-video-renderer[is-active]");
    for (const root of roots) {
      const shown = root.getAttribute("video-id");
      if (videoId && shown && shown !== videoId) continue;
      for (const el of root.querySelectorAll("[aria-label]")) {
        if (BADGE_LABEL.test(el.getAttribute("aria-label")) && !el.closest("#comments, ytd-comments, #related")) return true;
      }
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue.trim();
        if (text.length < 10 || text.length > 40 || !LABEL_TEXT.test(text)) continue;
        const el = node.parentElement;
        if (!el || el.closest("#comments, ytd-comments, ytd-comment-thread-renderer, #related")) continue;
        if (el.textContent.trim().length > 40) continue;
        return true;
      }
    }
    return false;
  }
  function playerVideo(doc) {
    return doc.querySelector("#movie_player video, ytd-reel-video-renderer[is-active] video, ytd-shorts video, video.html5-main-video");
  }
  function playerBox(video) {
    return video.closest("a[href]") ? null : video.closest("#movie_player");
  }
  function fixedBars(doc, height) {
    const top = doc.querySelector("ytm-mobile-topbar-renderer, #masthead-container")?.getBoundingClientRect();
    const bottom = doc.querySelector("ytm-pivot-bar-renderer")?.getBoundingClientRect();
    return {
      top: top?.height ? Math.max(0, top.bottom) : 0,
      bottom: bottom?.height ? Math.max(0, height - bottom.top) : 0
    };
  }
  function thumbnails(doc) {
    const out = [];
    for (const a of doc.querySelectorAll('a[href*="/watch?"], a[href*="/shorts/"]')) {
      const id = linkVideoId(a.getAttribute("href"));
      if (!id) continue;
      for (const img of a.querySelectorAll("img, video")) out.push([img, id]);
    }
    return out;
  }
  function isStrippedImageHost(hostname) {
    return hostname.endsWith("ytimg.com") || hostname.endsWith("ggpht.com");
  }

  // src/content/content.js
  var host = location.hostname;
  var onYouTube = isYouTube(host);
  var onPhoneYouTube = isMobileSite(host);
  var settings = { ...DEFAULT_SETTINGS };
  var paused = false;
  var flaggedVideoIds = /* @__PURE__ */ new Set();
  var flagged = /* @__PURE__ */ new Map();
  var checked = /* @__PURE__ */ new WeakMap();
  var CHECK_RETRY_MS = 60 * 1e3;
  var waiting = /* @__PURE__ */ new WeakSet();
  var layerHost = document.createElement("aica-layer");
  var shadow = layerHost.attachShadow({ mode: "closed" });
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
  var layer = shadow.querySelector(".layer");
  layer.classList.toggle("phone", onPhoneYouTube);
  var marks = /* @__PURE__ */ new Map();
  function sourceLabel(result) {
    if (result.source === "C2PA") return "Content Credentials (C2PA)";
    if (result.source === "IPTC") return "IPTC metadata";
    return result.source;
  }
  var COUNTED = /* @__PURE__ */ new Set(["ai", "ai-edited"]);
  function isBlocked(entry) {
    if (settings.mode !== "block" || entry.revealed) return false;
    if (entry.result.verdict === "likely-ai") return settings.blockLikely;
    return entry.result.verdict === "ai" || entry.result.verdict === "ai-edited" && settings.blockEdited;
  }
  function describe(result) {
    if (result.verdict === "likely-ai") {
      return {
        tag: "Likely AI",
        text: "Looks AI-generated. This is a guess made on your device, not a label.",
        panel: "Possibly AI generated thumbnail based on analysis, not a label."
      };
    }
    const edited = result.verdict === "ai-edited";
    const claim = edited ? "edited with AI" : "AI-generated";
    if (result.unverified) {
      return {
        tag: `${edited ? "AI-edited" : "AI"} \xB7 ${result.source} (unverified)`,
        text: `Marked as ${claim} by ${sourceLabel(result)}, but the signature doesn't match this file, so the label may have been altered or faked.`
      };
    }
    return {
      tag: `${edited ? "AI-edited" : "AI"} \xB7 ${result.source}`,
      text: `Marked as ${claim} by ${sourceLabel(result)}.`,
      // Tooltip only, so the blur panel stays short.
      note: result.source === "C2PA" ? `Signed by ${result.signedBy || "an unnamed signer"}, which isn't checked against a list of trusted signers.` : ""
    };
  }
  function boxOf(el) {
    return onYouTube && el instanceof HTMLVideoElement && playerBox(el) || el;
  }
  function setBlur(el, m, on) {
    const box = on ? boxOf(el) : null;
    if (m.blurred && m.blurred !== box) m.blurred.removeAttribute("data-aica-blur");
    box?.setAttribute("data-aica-blur", "");
    m.blurred = box;
  }
  function render(el) {
    const entry = flagged.get(el);
    let m = marks.get(el);
    if (!entry) {
      if (m) {
        setBlur(el, m, false);
        m.tag.remove();
        m.panel?.remove();
        marks.delete(el);
      }
      return;
    }
    if (!m) {
      m = { tag: document.createElement("div"), panel: null, blurred: null };
      m.tag.className = "tag";
      m.tag.setAttribute("role", "note");
      m.tag.addEventListener("click", () => {
        m.open = !m.open;
        render(el);
      });
      layer.append(m.tag);
      marks.set(el, m);
    }
    const { tag, text, note, panel = text } = describe(entry.result);
    m.tag.classList.toggle("likely", entry.result.verdict === "likely-ai");
    m.tag.title = text + (entry.result.detail ? ` (${entry.result.detail})` : "") + (note ? ` ${note}` : "");
    m.tag.setAttribute("aria-label", m.tag.title);
    m.tag.textContent = m.open ? m.tag.title : tag;
    m.tag.classList.toggle("open", !!m.open);
    if (isBlocked(entry)) {
      setBlur(el, m, true);
      if (el instanceof HTMLVideoElement && !el.paused) el.pause();
      if (!m.panel) {
        m.panel = document.createElement("div");
        m.panel.className = "panel";
        const p = document.createElement("p");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "Show anyway";
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const current = flagged.get(el);
          if (current) current.revealed = true;
          render(el);
          position();
          report();
        });
        m.panel.append(p, btn);
        layer.append(m.panel);
      }
      const what = el instanceof HTMLVideoElement ? "video" : "image";
      m.panel.querySelector("p").textContent = panel;
      m.panel.title = panel;
      m.panel.querySelector("button").setAttribute("aria-label", `Show ${what}. ${panel}`);
      m.tag.hidden = true;
    } else {
      setBlur(el, m, false);
      m.panel?.remove();
      m.panel = null;
      m.tag.hidden = false;
    }
  }
  function renderAll() {
    for (const el of /* @__PURE__ */ new Set([...flagged.keys(), ...marks.keys()])) render(el);
    position();
  }
  function coveredAt(x, y, box) {
    let e = document.elementsFromPoint(x, y).find((e2) => e2 !== layerHost);
    if (!e || box.contains(e)) return false;
    for (; e && !e.contains(box); e = e.parentElement) if (getComputedStyle(e).position === "fixed") return true;
    return false;
  }
  var positionQueued = false;
  function position() {
    if (positionQueued) return;
    positionQueued = true;
    requestAnimationFrame(() => {
      positionQueued = false;
      let bars = { top: 0, bottom: 0 };
      if (onYouTube && marks.size) {
        bars = fixedBars(document, innerHeight);
        layer.style.clipPath = `inset(${bars.top}px 0 ${bars.bottom}px)`;
      }
      for (const [el, m] of marks) {
        const box = boxOf(el);
        const r = box.getBoundingClientRect();
        let visible = el.isConnected && r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
        if (visible && onYouTube) {
          const x = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
          const y = (Math.max(r.top, bars.top) + Math.min(r.bottom, innerHeight - bars.bottom)) / 2;
          visible = !coveredAt(x, y, box);
        }
        m.tag.style.display = visible && !m.tag.hidden ? "" : "none";
        m.tag.style.left = `${Math.max(r.left, 0) + 6}px`;
        m.tag.style.top = `${Math.max(r.top, 0) + 6}px`;
        if (m.panel) {
          m.panel.style.display = visible ? "" : "none";
          m.panel.style.left = `${r.left}px`;
          m.panel.style.top = `${r.top}px`;
          m.panel.style.width = `${r.width}px`;
          m.panel.style.height = `${r.height}px`;
          m.panel.classList.toggle("small", r.width < 220 || r.height < 120);
        }
      }
    });
  }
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
  var lastReport = "";
  function counts() {
    let blocked = 0, revealed = 0, edited = 0, likely = 0;
    let n = 0;
    for (const [el, entry] of flagged) {
      if (!el.isConnected) continue;
      if (entry.result.verdict === "likely-ai") likely++;
      if (!COUNTED.has(entry.result.verdict)) continue;
      n++;
      if (isBlocked(entry)) blocked++;
      if (entry.revealed) revealed++;
      if (entry.result.verdict === "ai-edited") edited++;
    }
    return { flagged: n, blocked, revealed, edited, likely, paused };
  }
  function report() {
    const c = counts();
    const s = JSON.stringify(c);
    if (s === lastReport) return;
    lastReport = s;
    chrome.runtime.sendMessage({ type: "counts", counts: c }).catch(() => {
    });
  }
  document.addEventListener("play", (e) => {
    const entry = flagged.get(e.target);
    if (entry && isBlocked(entry)) e.target.pause();
  }, true);
  function mediaUrl(el) {
    if (el instanceof HTMLImageElement) return el.currentSrc || el.src;
    if (el instanceof HTMLVideoElement) return el.currentSrc || el.src || el.querySelector("source")?.src || "";
    return "";
  }
  function bigEnough(el) {
    if (el instanceof HTMLImageElement) {
      if (!el.complete) return null;
      return el.naturalWidth >= MIN_SIDE && el.naturalHeight >= MIN_SIDE;
    }
    if (el.readyState < HTMLMediaElement.HAVE_METADATA) return null;
    return el.videoWidth >= MIN_SIDE && el.videoHeight >= MIN_SIDE;
  }
  async function check(el) {
    if (paused) return;
    const url = mediaUrl(el);
    if (!url || url.startsWith("blob:") || checked.get(el) === url) return;
    let parsed;
    try {
      parsed = new URL(url, location.href);
    } catch {
      return;
    }
    if (!/^(https?|data):$/.test(parsed.protocol)) return;
    if (onYouTube && isStrippedImageHost(parsed.hostname)) return;
    const size = bigEnough(el);
    if (size === null) {
      if (!waiting.has(el)) {
        waiting.add(el);
        const loaded = el instanceof HTMLVideoElement ? "loadedmetadata" : "load";
        el.addEventListener(loaded, () => {
          waiting.delete(el);
          check(el);
        }, { once: true });
      }
      return;
    }
    if (!size) return;
    checked.set(el, url);
    let result = null;
    try {
      result = await chrome.runtime.sendMessage({ type: "analyze", url: parsed.href });
    } catch {
      return;
    }
    if (checked.get(el) !== url) return;
    if (result?.failed) {
      setTimeout(() => {
        if (checked.get(el) === url) {
          checked.delete(el);
          scheduleScan();
        }
      }, CHECK_RETRY_MS);
      return;
    }
    if (result) flag(el, result, `url:${url}`);
    else if (flagged.get(el)?.key?.startsWith("url:")) unflag(el);
  }
  var askedVideos = /* @__PURE__ */ new Set();
  var LOOKUP_RETRIES_MS = [5 * 1e3, 30 * 1e3, 5 * 60 * 1e3];
  var failedLookups = /* @__PURE__ */ new Map();
  var likelyVideos = /* @__PURE__ */ new Map();
  function nearViewport(el) {
    const r = el.getBoundingClientRect();
    const ahead = innerHeight * (onPhoneYouTube ? 0.5 : 1);
    return r.width > 0 && r.bottom > -ahead && r.top < innerHeight + ahead;
  }
  function lookUpVideo(id) {
    if (askedVideos.has(id)) return;
    askedVideos.add(id);
    const retry = () => {
      const n = failedLookups.get(id) || 0;
      failedLookups.set(id, n + 1);
      setTimeout(() => {
        askedVideos.delete(id);
        scheduleScan();
      }, LOOKUP_RETRIES_MS[Math.min(n, LOOKUP_RETRIES_MS.length - 1)]);
    };
    chrome.runtime.sendMessage({ type: "checkVideo", id }).then((labeled) => {
      if (labeled) {
        flaggedVideoIds.add(id);
        scheduleScan();
      }
      if (labeled === null) retry();
    }).catch(retry);
  }
  function scanYouTube() {
    const id = currentVideoId(location);
    const video = playerVideo(document);
    if (video) {
      const entry = flagged.get(video);
      const preview = !!video.closest("a[href]");
      if (id && !preview && onPhoneYouTube && !flaggedVideoIds.has(id)) lookUpVideo(id);
      if (id && !preview && (flaggedVideoIds.has(id) || hasAiLabel(document, id))) {
        flag(video, { verdict: "ai", source: "YouTube", detail: "YouTube AI label" }, `yt:${id}`);
        if (!flaggedVideoIds.has(id)) {
          flaggedVideoIds.add(id);
          chrome.runtime.sendMessage({ type: "rememberVideo", id }).catch(() => {
          });
        }
      } else if (entry?.key?.startsWith("yt:") && (preview || entry.key !== `yt:${id}`) || !preview && /^(thumb|likely):/.test(entry?.key || "")) {
        unflag(video);
      }
    }
    for (const [img, vid] of thumbnails(document)) {
      const entry = flagged.get(img);
      if (!flaggedVideoIds.has(vid) && settings.youtubeCards && nearViewport(img)) lookUpVideo(vid);
      if (settings.likely && !flaggedVideoIds.has(vid) && !likelyVideos.has(vid) && nearViewport(img)) {
        likelyVideos.set(vid, null);
        chrome.runtime.sendMessage({ type: "checkLikely", id: vid }).then((likely) => {
          likelyVideos.set(vid, likely);
          if (likely) scheduleScan();
        }).catch(() => likelyVideos.delete(vid));
      }
      if (flaggedVideoIds.has(vid)) {
        flag(img, { verdict: "ai", source: "YouTube", detail: "video has YouTube AI label" }, `thumb:${vid}`);
      } else if (settings.likely && likelyVideos.get(vid)) {
        flag(img, { verdict: "likely-ai", source: "On-device model" }, `likely:${vid}`);
      } else if (/^(thumb|likely):/.test(entry?.key || "")) {
        unflag(img);
      }
    }
  }
  function scan() {
    if (paused) return;
    for (const el of document.querySelectorAll("img, video")) check(el);
    if (onYouTube) scanYouTube();
    for (const el of flagged.keys()) if (!el.isConnected) flagged.delete(el);
    report();
  }
  var scanTimer = 0;
  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 300);
  }
  function applyPause(next) {
    if (next === paused) return;
    paused = next;
    if (paused) {
      for (const el of [...flagged.keys()]) unflag(el);
      checked = /* @__PURE__ */ new WeakMap();
      askedVideos.clear();
    } else {
      scheduleScan();
    }
    report();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.mode) settings.mode = changes.mode.newValue ?? DEFAULT_SETTINGS.mode;
    if (changes.blockEdited) settings.blockEdited = !!changes.blockEdited.newValue;
    if (changes.youtubeCards) {
      settings.youtubeCards = changes.youtubeCards.newValue !== false;
      scheduleScan();
    }
    if (changes.blockLikely) settings.blockLikely = !!changes.blockLikely.newValue;
    if (changes.likely) {
      settings.likely = !!changes.likely.newValue;
      for (const [id, likely] of likelyVideos) if (likely === null) likelyVideos.delete(id);
      if (!settings.likely) {
        for (const [el, entry] of [...flagged]) if (entry.key.startsWith("likely:")) unflag(el);
      }
      scheduleScan();
    }
    if (changes.flaggedVideos) flaggedVideoIds = new Set(changes.flaggedVideos.newValue || []);
    if (changes.paused) {
      settings.paused = changes.paused.newValue || [];
      applyPause(settings.paused.includes(host));
    }
    renderAll();
    if (changes.flaggedVideos && onYouTube) scheduleScan();
    lastReport = "";
    report();
  });
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "getCounts") {
      sendResponse({ ...counts(), host });
    }
    return false;
  });
  (async () => {
    const stored = await chrome.storage.local.get({ ...DEFAULT_SETTINGS, flaggedVideos: [] });
    settings = {
      mode: stored.mode,
      blockEdited: stored.blockEdited,
      paused: stored.paused,
      youtubeCards: stored.youtubeCards,
      likely: stored.likely,
      blockLikely: stored.blockLikely
    };
    flaggedVideoIds = new Set(stored.flaggedVideos);
    paused = settings.paused.includes(host);
    new MutationObserver(scheduleScan).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset", "href"]
    });
    addEventListener("scroll", position, { capture: true, passive: true });
    if (onYouTube) addEventListener("scroll", scheduleScan, { passive: true });
    addEventListener("resize", position, { passive: true });
    setInterval(position, 1e3);
    if (onYouTube) {
      addEventListener("yt-navigate-finish", scheduleScan);
      addEventListener("click", () => {
        for (const ms of [50, 400]) setTimeout(position, ms);
      }, { capture: true, passive: true });
    }
    scan();
    report();
  })();
})();
