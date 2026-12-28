# Firefox listing (addons.mozilla.org)

Text and answers for the public listing, in the order the submission form asks for them. Screenshots are in `screenshots/`. Chrome's version is in [LISTING.md](LISTING.md).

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

Flags images and videos that are labeled as AI-generated, and can blur them until you choose to look.

## Description

AI Content Alert looks for the labels that say an image or video was made with AI, and tells you when a page has them.

It reads three kinds of labels:

- Content Credentials (C2PA) inside image and video files
- IPTC "digital source type" metadata
- YouTube's own "Altered or synthetic content" label, on watch pages and on video cards

What it does with them:

- Block mode (the default) blurs labeled media, with a "Show anyway" button on each one
- Alert mode tags labeled media instead, and says who labeled it
- The toolbar icon shows how many labeled items are on the page, and the popup splits them into detected, blocked, and revealed
- You can pause it on any site

Optional "Likely AI" for YouTube: an image model that runs on your device guesses whether a thumbnail is AI-generated. It's off by default, needs graphics acceleration (WebGPU), and is sometimes wrong. Its guesses are tagged separately and never counted as labels.

Limits worth knowing: a missing label doesn't mean something is real. Most sites strip metadata on upload, and many AI images carry no label at all.

Why it asks for access to all websites: the labels are inside the image and video files themselves, on whatever site you visit. It downloads media the page has already loaded, without your cookies, and reads it on your device. To check video cards on YouTube, it also loads each video's page from YouTube, without your cookies. You can turn that off in the popup.

The extension sends nothing to the developer and has no analytics. The code is open source under the MIT license.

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
- `<all_urls>` is needed because AI labels are inside media files on any site. Files are fetched without cookies and read on the device.
- Network requests go only to the sites hosting the media, and to YouTube for watch pages and thumbnails. The developer runs no server.
- `background.service_worker` is there for Chrome. Firefox uses `background.scripts`.
