# Building AI Content Alert from source

These steps rebuild the files in `dist/`, which is what gets uploaded to browser stores. They're written for add-on reviewers, but anyone can follow them.

## Requirements

- macOS, Linux or Windows
- Node.js 20 or later with its bundled npm. Version 0.2.4 was built with Node.js 22.24.0 and npm 10.9.9 on Linux, and Node.js 24.14.0 gives identical files.

## Steps

```bash
npm ci            # installs the exact versions in package-lock.json
npm run build     # writes dist/
```

`dist/` then matches the uploaded Firefox package. `npm run package` writes the store zips to `release/`: the Firefox zip is `dist/` as it is, and the Chrome zip drops the Firefox-only manifest keys (`background.scripts` and `browser_specific_settings`). The build:

- bundles `src/background.js` and `src/content/content.js` with esbuild (unminified, so the output is readable)
- copies the manifest, CSS, popup and icons from `src/`
- copies two WebAssembly files from npm packages, unchanged:
  - `dist/c2pa_bg.wasm` from `@contentauth/c2pa-wasm` 0.15.4 (reads C2PA Content Credentials)
  - `dist/model/ort.wasm` from `onnxruntime-web` 1.31.1 (`dist/ort-wasm-simd-threaded.asyncify.wasm`)
- copies the image model `model/likely-ai.onnx`, whose source and license are in `model/NOTICES.txt`

See `build.mjs` for the full list.

## Notes for reviewers

- The linter's `DANGEROUS_EVAL` and `UNSAFE_VAR_ASSIGNMENT` warnings in `background.js` come from the bundled onnxruntime-web library (Emscripten's embind and its optional loader for unbundled builds). The extension's content security policy doesn't allow `eval`, and the library is always given its WebAssembly file directly, so neither code path runs.
- `background.service_worker` is there for Chrome. Firefox uses `background.scripts`.
- The extension sends no data to the developer or any analytics service. It downloads media files the page already loaded, YouTube watch pages and YouTube thumbnails, without cookies, to read AI labels on the device.
