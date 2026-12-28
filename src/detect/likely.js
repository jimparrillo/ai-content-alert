// "Likely AI" check: scores a YouTube thumbnail with an on-device image model. The result is a guess, not a
// provenance signal, so it's opt-in and kept apart from the labels read elsewhere. Model details: model/NOTICES.txt.
import { isAndroid } from '../shared.js';
import * as ort from '../../node_modules/onnxruntime-web/dist/ort.webgpu.bundle.min.mjs';

// Thumbnails scoring at least this are called likely AI. Measured on live channel pages on 2026-12-17, with one AI
// channel (28 thumbnails) and nine real-footage channels (266):
//   0.80 catches 21 and wrongly flags 27; 0.85 catches 17 and flags 17; 0.90 catches 12 and flags 12.
export const LIKELY_THRESHOLD = 0.85;

const SHORT_SIDE = 440;
const CROP = 384;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const IDLE_MS = 60_000;

let gpuCheck = null;
let sessionPromise = null;
let idleTimer = 0;

/** True when hardware WebGPU is available. On the CPU one thumbnail takes seconds, so there's no fallback.
 * Phones are left out: the model needs more memory than Android reliably gives an extension. */
export function likelyAvailable() {
  gpuCheck ??= (async () => {
    if (await isAndroid()) return false;
    const adapter = await navigator.gpu?.requestAdapter();
    return !!adapter && !adapter.info?.isFallbackAdapter;
  })().catch(() => false);
  return gpuCheck;
}

function getSession() {
  sessionPromise ??= (async () => {
    ort.env.logLevel = 'error';
    ort.env.wasm.numThreads = 1; // extension backgrounds can't start the extra workers
    ort.env.wasm.wasmPaths = { wasm: chrome.runtime.getURL('model/ort.wasm') };
    const res = await fetch(chrome.runtime.getURL('model/likely-ai.onnx'));
    const model = new Uint8Array(await res.arrayBuffer());
    return ort.InferenceSession.create(model, { executionProviders: ['webgpu'] });
  })();
  sessionPromise.catch(() => { sessionPromise = null; });
  return sessionPromise;
}

/** Frees the model's memory when no thumbnail has been scored for a while. */
function releaseWhenIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const old = sessionPromise;
    sessionPromise = null;
    old?.then((s) => s.release()).catch(() => {});
  }, IDLE_MS);
}

/** Maps the model's raw output to a 0-1 score, using the model author's published calibration. */
export function calibrate(logit) {
  return 1 / (1 + Math.exp(-(0.6352260751077209 * logit - 0.2643220522904507)));
}

/** Scores an image as the mean of its left, center and right crops. Calls must not overlap. */
export async function scoreImage(blob) {
  clearTimeout(idleTimer);
  try {
    const session = await getSession();
    const bitmap = await createImageBitmap(blob);
    const k = SHORT_SIDE / Math.min(bitmap.width, bitmap.height);
    const w = Math.round(bitmap.width * k);
    const h = Math.round(bitmap.height * k);
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();

    const size = CROP * CROP;
    const crops = [0, (w - CROP) >> 1, w - CROP];
    let total = 0;
    for (const x of crops) {
      const px = ctx.getImageData(x, (h - CROP) >> 1, CROP, CROP).data;
      const input = new Float32Array(3 * size);
      for (let i = 0; i < size; i++) {
        for (let c = 0; c < 3; c++) input[c * size + i] = (px[i * 4 + c] / 255 - MEAN[c]) / STD[c];
      }
      const tensor = new ort.Tensor('float32', input, [1, 3, CROP, CROP]);
      const out = await session.run({ [session.inputNames[0]]: tensor });
      const logits = out[session.outputNames[0]];
      total += calibrate((await logits.getData())[0]);
      logits.dispose();
    }
    return total / crops.length;
  } finally {
    releaseWhenIdle();
  }
}
