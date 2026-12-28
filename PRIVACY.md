# AI Content Alert privacy policy

Effective 17 December 2026.

AI Content Alert does not collect, sell or share any personal information. Nothing you see or do is sent to the developer or to anyone else.

## What stays on your device

The extension keeps these in your browser's local extension storage, and they never leave your device:

- your settings (Block or Alert, the optional checks you turned on, and the sites where you paused it)
- a list of YouTube video IDs it has already checked, with the result, so it doesn't check them again (unlabeled results expire after a week)
- scores from the optional "Likely AI" check, which expire after a week

Removing the extension deletes all of it.

## Network requests it makes

To read AI labels, the extension downloads files on your device:

- **Images and videos on the page you're viewing**, which the page has already loaded, to read their Content Credentials (C2PA) or IPTC labels. These requests don't include your cookies.
- **YouTube watch pages** for video cards, to read YouTube's "Altered or synthetic content" label. You can turn this off in the popup. In Firefox for Android, the video you're watching is still checked this way, because YouTube's phone site doesn't show its label clearly. These requests don't include your cookies.
- **YouTube thumbnails**, only if you turn on "Likely AI", to score them with a model that runs on your device.

These requests go only to the sites that host the media. The developer runs no server, and the extension contains no analytics or tracking.

## Contact

little-black-kitty@proton.me
