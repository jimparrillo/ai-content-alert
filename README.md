# AI Content Alert

A browser extension for Chrome and Firefox (Safari to follow) that shows which YouTube videos are labeled as AI-generated, right on their thumbnails. It counts them on the toolbar icon and blurs them until you choose to look. On other sites, it checks images and videos for AI labels too.

By default it relies only on provenance signals, meaning labels the site or the file already carries:

- **YouTube's own AI label** (the "AI" badge after a video's title, and "How this was made: Made with AI" in the description). On watch pages it's read from the page. For video cards in search, home, and channel pages, the extension loads each card's watch page in the background, two at a time, and stops reading as soon as it finds the label. Results are cached, so each video is looked up once a week at most. You can turn card lookups off in the popup.
- **C2PA Content Credentials** inside the file, read on-device with the open-source [c2pa-rs](https://github.com/contentauth/c2pa-rs) WebAssembly build.
- **IPTC `DigitalSourceType`** in the file's XMP metadata.

A flag means the source says the media is AI. A missing flag doesn't mean it's real, because most platforms strip metadata on upload.

### Optional: "Likely AI" guesses

Turn on **Guess if YouTube thumbnails are AI** in the popup to check YouTube thumbnails with an image model that runs on your device. It's off by default, because it's a guess and not a label:

- Guesses get an amber "Likely AI" tag and their own line in the popup. They don't count toward the toolbar badge.
- They're only tagged, even in Block mode, unless you also turn on **In Block mode, blur these guesses too**.
- It's often wrong. On live channel pages on 2026-12-17, it caught 17 of 28 thumbnails from one AI channel and wrongly flagged 17 of 266 from nine real-footage channels. It caught about a third of that AI channel's Shorts.
- It needs WebGPU (graphics acceleration). Without it, the option is turned off in the popup.
- It adds about 72 MB to the extension.

## Try it without building

The built extension is already in `dist/`.

**Chrome:** open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and pick the `dist` folder.

**Firefox (140 or later):** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and pick `dist/manifest.json`. Then open the extension's entry in `about:addons`, go to Permissions, and allow access to all sites, because Firefox doesn't grant site access by default.

**Phones:** Firefox for Android (142 or later) is the only phone browser this is built for; see [Phones](#phones).

**Test page:** run `npm run test:pages` and open http://localhost:8787. Each image's caption says what should happen.

## How it behaves

| | Alert mode | Block mode (default) |
| --- | --- | --- |
| AI-generated media | Small "AI · source" tag | Blurred, with "Show anyway" |
| AI-edited media (`compositeWithTrainedAlgorithmicMedia`) | "AI-edited" tag | Tag only, unless "Also blur videos and images that were only edited with AI" is on |
| Toolbar badge | Count on this tab | Same count |
| Popup | Detected, blocked, and revealed counts, mode, AI-edited setting, pause on this site | Same |

Blurred videos are paused and stay paused until revealed. Images smaller than 100 px and files over 25 MB are skipped.

## Phones

Firefox for Android can run extensions. Chrome on phones can't: Google's store only offers [Add to Desktop](https://support.google.com/chrome_webstore/answer/2664769?hl=en) there. Firefox on iPhone can't either.

In Firefox for Android:

- There's no toolbar badge. Open the extension from Firefox's menu to see the counts and settings.
- Tap a tag to read its full explanation, since there are no tooltips.
- YouTube's phone site doesn't tie its AI label to a video, and shows none on Shorts, so the playing video is looked up in the background, the same way as cards. This happens even when card lookups are off.
- Each lookup uses about 0.15 MB of data. Cards are looked up only when they're on or near the screen.
- Files over 10 MB are skipped, instead of 25 MB.
- "Likely AI" isn't offered, although its files are still in the package.

## Develop

Needs Node 20 or later.

```sh
npm install
npm run build      # writes dist/
npm run watch      # rebuilds on save
npm run package    # writes the Chrome and Firefox store zips to release/
npm run test:firefox-mobile   # checks live m.youtube.com in desktop Firefox set to act like a phone
npm test           # builds, then runs the end-to-end test in Chromium (needs Playwright)
```

To rebuild the exact store package, see [BUILDING.md](BUILDING.md).

`npm test` loads `dist/` into headless Chromium, opens `test/pages/index.html`, and checks flagging, badge, block, reveal, and pause, plus the YouTube adapter against a mock page. To run it on your Mac, install Playwright first with `npm i -D playwright && npx playwright install chromium`.

### Layout

```
src/
  manifest.json          one Manifest V3 file for Chrome and Firefox
  background.js          fetches media, runs detectors, sets the badge
  detect/                C2PA (WebAssembly), IPTC XMP, shared DigitalSourceType rules, "likely AI" model
  content/content.js     finds media, draws tags and blur, counts
  content/adapters/      site-specific label readers (YouTube)
  popup/                 toolbar popup
model/                   the "likely AI" model, its source and licenses
test/
  pages/                 local test page and signed sample files
  e2e.mjs                end-to-end test
  firefox-mobile.mjs     live phone-site check in Firefox
```

To test with a browser you already have, point `PLAYWRIGHT_MODULE` at a `playwright-core` install and set `BROWSER_CHANNEL`, for example to `msedge`.

### Notes

- The background fetches each file once and caches the result by URL. Nothing leaves the browser.
- The C2PA reader runs the WebAssembly build directly, without a Web Worker, so it works in Chrome's service worker and Firefox's background page. That needs `wasm-unsafe-eval` in the extension's content security policy.
- The manifest lists both `background.service_worker` (Chrome) and `background.scripts` (Firefox). Firefox's linter warns that it ignores the first one, which is expected.
- The YouTube adapter matches the label's wording rather than YouTube's class names, because those change often. It was checked against live GLUMLOT videos on 2026-12-17, where 5 of 14 search results carried YouTube's label. Videos the creator didn't disclose and YouTube didn't detect carry no label, so they can't be flagged.
- Card lookups download about 0.3 MB per video (1.3 MB uncompressed), without your YouTube cookies.
- "Likely AI" fetches each video's full-size thumbnail from YouTube, also without cookies, because the small ones lose the detail the model needs. Scores are cached for a week. To trade missed AI against false flags, change `LIKELY_THRESHOLD` in `src/detect/likely.js`.
- A C2PA label whose signature no longer matches the file (changed after signing, or forged) is still flagged, but tagged "unverified". Signers aren't checked against a trust list, so the tag's tooltip names the signer instead.
- The test files were signed with a throwaway test certificate, so real C2PA validators will show them as untrusted.

## License

MIT. See [LICENSE](LICENSE). Bundled components and their licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
