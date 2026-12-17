// Builds the extension into dist/. Usage: node build.mjs [--watch]
import * as esbuild from 'esbuild';
import { cp, mkdir, rm, copyFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

const common = { bundle: true, format: 'iife', target: ['chrome120', 'firefox140', 'safari17'], logLevel: 'info', legalComments: 'none' };
const builds = [
  { ...common, entryPoints: ['src/background.js'], outfile: 'dist/background.js',
    // The C2PA and ONNX loaders use import.meta.url as a default; we always pass the wasm URLs ourselves.
    define: { 'import.meta.url': '""' } },
  { ...common, entryPoints: ['src/content/content.js'], outfile: 'dist/content.js' },
];

await copyFile('src/manifest.json', 'dist/manifest.json');
await copyFile('src/content/content.css', 'dist/content.css');
await copyFile('node_modules/@contentauth/c2pa-wasm/pkg/c2pa_bg.wasm', 'dist/c2pa_bg.wasm');
await mkdir('dist/model');
await copyFile('model/likely-ai.onnx', 'dist/model/likely-ai.onnx');
await copyFile('model/NOTICES.txt', 'dist/model/NOTICES.txt');
await copyFile('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm', 'dist/model/ort.wasm');
await cp('src/popup', 'dist/popup', { recursive: true });
await cp('src/icons', 'dist/icons', { recursive: true });

if (watch) {
  for (const b of builds) await (await esbuild.context(b)).watch();
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
}
