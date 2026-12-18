# Store listing

Text and answers for the Chrome Web Store (most of it works for Firefox and Edge too). Screenshots and the promo tile are in `screenshots/`; regenerate them with `node store/screenshots.mjs`.

## Name

AI Content Alert

## Summary (132 characters max)

Flags images and videos that are labeled as AI-generated, and can blur them until you choose to look.

## Description

AI Content Alert looks for the labels that say an image or video was made with AI, and tells you when a page has them.

It reads three kinds of labels:
• Content Credentials (C2PA) inside image and video files
• IPTC "digital source type" metadata
• YouTube's own "Altered or synthetic content" label, on watch pages and on video cards

What it does with them:
• Block mode (the default) blurs labeled media, with a "Show anyway" button on each one
• Alert mode tags labeled media instead, and says who labeled it
• The toolbar icon shows how many labeled items are on the page, and the popup splits them into detected, blocked and revealed
• You can pause it on any site

Optional "Likely AI" for YouTube: an image model that runs on your device guesses whether a thumbnail is AI-generated. It's off by default, needs graphics acceleration (WebGPU), and its guesses are tagged separately and never counted as labels.

Limits worth knowing: a missing label doesn't mean something is real. Most sites strip metadata on upload, and many AI images carry no label at all.

Privacy: everything runs on your device. The extension sends nothing to the developer and has no analytics.

## Category

Tools (or "Social & Communication" if Tools isn't offered)

## Language

English

## Single purpose

Tell people when images and videos on a page are labeled as AI-generated, and optionally blur them.

## Permission justifications

- **storage:** saves the user's settings, and caches which YouTube videos have already been checked, so each is looked up once a week at most.
- **Host permission (all sites):** the labels are inside the image and video files on whatever site the user visits, so the extension needs to read media from any site. It also reads YouTube watch pages for video cards. It only downloads media the page has already loaded, without the user's cookies, and reads it on the device.

## Remote code

No. All code is in the package. The two WebAssembly files (C2PA reader and ONNX Runtime) are packaged, not downloaded.

## Data usage

- Collects none of the listed data types.
- Certify: not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used for creditworthiness or lending.

## Privacy policy URL

https://claude.ai/artifact/RHW1kCoymukUJzvXY7KDRV (made from `store/privacy.html`; share it publicly first). Once the repository is public, `PRIVACY.md` on GitHub works too.

## Support / contact email

little-black-kitty@proton.me
