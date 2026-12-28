# Firefox listing (addons.mozilla.org)

Text and answers for the public listing, in the order the submission form asks for them. Screenshots are the live YouTube ones: `youtube-1-search-blurred.png`, `youtube-2-video-blurred.png`, and `youtube-3-analyzed-thumbnail.png`. Chrome's version is in [LISTING.md](LISTING.md).

## Files

Run `npm run package`, then make the source zip:

```bash
git archive --format=zip -o release/ai-content-alert-VERSION-source.zip HEAD -- . ':!dist' ':!safari' ':!store'
```

- Add-on: `release/ai-content-alert-VERSION-firefox.zip`
- Source code: `release/ai-content-alert-VERSION-source.zip`

Mozilla never accepts the same version number twice, even across self-distributed and listed uploads.

## Platforms

Firefox (desktop) only. Android stays off until the extension has been tested there. Mozilla reads `gecko_android` in the manifest as "works on Android", so that key is left out for now.

## Name

AI Content Alert

## Summary

Spots videos labeled as AI-generated on YouTube, and blurs them until you choose to look. Checks media on other sites too.

## Description

See which YouTube videos are labeled as AI-generated before you click. AI Content Alert finds YouTube's own AI label and shows it right on the thumbnail.

On YouTube:

- Checks videos in search results, the home page, and channel pages, as well as the one you're watching
- Block mode (the default) blurs labeled videos and their thumbnails, with a "Show anyway" button on each one
- Alert mode tags them instead
- The toolbar icon shows how many labeled items are on the page, and the popup splits them into detected, blocked, and revealed
- You can pause it at any time

Optional thumbnail check: an image model that runs on your device looks for thumbnails that are possibly AI-generated, even without a label. It's off by default, needs graphics acceleration (WebGPU), and is sometimes wrong. These guesses are marked separately and never counted as labels.

On other sites: it also reads the AI labels stored inside image and video files, which are Content Credentials (C2PA) and IPTC "digital source type" metadata.

Limits worth knowing: a missing label doesn't mean something is real. Many AI videos carry no label, and most sites strip that information from files on upload.

Why it asks for access to all websites: outside YouTube, the labels are inside the image and video files on whatever site you visit. It downloads media the page has already loaded, without your cookies, and reads it on your device. On YouTube, it also loads each listed video's page, without your cookies. You can turn that off in the popup.

The extension sends nothing to the developer and has no analytics. The code is open source under the MIT license.

AI Content Alert is an independent project, not affiliated with YouTube or Google.

## Experimental / requires payment

Leave both unchecked.

## Categories

- Photos, Music & Videos
- Alerts & Updates

## Support email

little-black-kitty@proton.me

## Support website / homepage

https://jimparrillo.github.io/ai-content-alert/

## License

MIT License

## Privacy policy

Check "This add-on has a privacy policy", then paste the text of [PRIVACY.md](../PRIVACY.md).

## Notes to reviewer

No account or sign-in is needed.

To see it work: open a YouTube search for "GLUMLOT". That channel labels some of its videos as AI, so some cards get flagged. The source also has a local test page: run `npm ci`, then `npm run test:pages`, and open http://localhost:8787. Each image's caption says what should happen.

To rebuild: `npm ci`, then `npm run build`. The `dist/` folder then matches the uploaded package. BUILDING.md has the details.

- The package is large because it bundles an optional on-device image model (`model/likely-ai.onnx`) and two WebAssembly files copied unchanged from npm (`@contentauth/c2pa-wasm` and `onnxruntime-web`). Nothing is downloaded and run.
- The linter's `DANGEROUS_EVAL` and `UNSAFE_VAR_ASSIGNMENT` warnings come from the bundled onnxruntime-web library. The content security policy blocks `eval`, and neither code path runs.
- YouTube is the main use. `<all_urls>` is needed because, on other sites, AI labels are inside the media files. Files are fetched without cookies and read on the device.
- Network requests go only to the sites hosting the media, and to YouTube for watch pages and thumbnails. The developer runs no server.
- `background.service_worker` is there for Chrome. Firefox uses `background.scripts`.
