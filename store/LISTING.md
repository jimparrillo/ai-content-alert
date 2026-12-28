# Store listing

Text and answers for the Chrome Web Store (most of it works for Firefox and Edge too). Screenshots and the promo tile are in `screenshots/`; regenerate them with `node store/screenshots.mjs`.

## Name

AI Content Alert

## Summary (132 characters max)

Spots videos labeled as AI-generated on YouTube, and blurs them until you choose to look. Checks media on other sites too.

## Description

See which YouTube videos are labeled as AI-generated before you click. AI Content Alert finds YouTube's own AI label and shows it right on the thumbnail.

On YouTube:
• Checks videos in search results, the home page, and channel pages, as well as the one you're watching
• Block mode (the default) blurs labeled videos and their thumbnails, with a "Show anyway" button on each one
• Alert mode tags them instead
• The toolbar icon shows how many labeled items are on the page, and the popup splits them into detected, blocked, and revealed
• You can pause it at any time

Optional thumbnail check: an image model that runs on your device looks for thumbnails that are possibly AI-generated, even without a label. It's off by default, needs graphics acceleration (WebGPU), and is sometimes wrong. These guesses are marked separately and never counted as labels.

On other sites: it also reads the AI labels stored inside image and video files, which are Content Credentials (C2PA) and IPTC "digital source type" metadata.

Limits worth knowing: a missing label doesn't mean something is real. Many AI videos carry no label, and most sites strip that information from files on upload.

Privacy: the checks run on your device. The extension sends nothing to the developer and has no analytics.

AI Content Alert is an independent project, not affiliated with YouTube or Google.

## Category

Tools (or "Social & Communication" if Tools isn't offered)

## Language

English

## Single purpose

Tell people when videos and images are labeled as AI-generated, mainly on YouTube, and optionally blur them.

## Permission justifications

- **storage:** saves the user's settings, and caches which YouTube videos have already been checked, so each is looked up once a week at most.
- **Host permission (all sites):** on YouTube, the extension reads watch pages to find YouTube's AI label for the videos listed on a page. On other sites, the labels are inside the image and video files, so it needs to read media from any site. It only downloads media the page has already loaded, without the user's cookies, and reads it on the device.

## Remote code

No. All code is in the package. The two WebAssembly files (C2PA reader and ONNX Runtime) are packaged, not downloaded.

## Data usage

- Collects none of the listed data types.
- Certify: not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used for creditworthiness or lending.

## Privacy policy URL

https://jimparrillo.github.io/ai-content-alert/PRIVACY.html

## Homepage URL

https://jimparrillo.github.io/ai-content-alert/

## Support / contact email

little-black-kitty@proton.me
