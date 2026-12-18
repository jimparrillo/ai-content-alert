// Reads C2PA Content Credentials with the open-source c2pa-rs WebAssembly build.
// Runs without a Web Worker, so it works in a Chrome service worker and a Firefox event page.
import init, { WasmReader } from '@contentauth/c2pa-wasm';
import { classifyDst, stronger } from './dst.js';
import { containsAscii } from './bytes.js';

let ready = null;
export function initC2pa(wasmUrl) {
  if (!ready) ready = init({ module_or_path: wasmUrl }).catch((e) => { ready = null; throw e; });
  return ready;
}

/** Quick test before paying for a full parse: C2PA stores its manifest in a JUMBF box labelled "c2pa". */
export function mightHaveC2pa(bytes) {
  return containsAscii(bytes, 'jumb') && containsAscii(bytes, 'c2pa');
}

/** Pulls every digitalSourceType from the active manifest's actions assertions. */
export function verdictFromManifestStore(store) {
  const manifest = store?.manifests?.[store.active_manifest];
  if (!manifest) return null;
  let verdict = null;
  let term = null;
  for (const a of manifest.assertions || []) {
    if (!/^c2pa\.actions(\.v\d+)?$/.test(a.label)) continue;
    for (const action of a.data?.actions || []) {
      const v = classifyDst(action.digitalSourceType);
      if (v && stronger(v, verdict) !== verdict) {
        verdict = stronger(v, verdict);
        term = action.digitalSourceType.split('/').pop();
      }
    }
  }
  if (!verdict) return null;
  return {
    verdict,
    source: 'C2PA',
    detail: term,
    signedBy: manifest.signature_info?.issuer || manifest.signature_info?.common_name || null,
    validation: store.validation_state || null,
    // 'Invalid' means the signature no longer matches the file: it was changed after signing, or the label was forged.
    // A valid signature from a signer that isn't on a trust list is still shown as a label, with the signer named.
    unverified: store.validation_state === 'Invalid',
  };
}

export async function readC2pa(bytes, mime, wasmUrl) {
  if (!mightHaveC2pa(bytes)) return null;
  await initC2pa(wasmUrl);
  let reader;
  try {
    reader = await WasmReader.fromBytes(mime, bytes);
    return verdictFromManifestStore(JSON.parse(reader.json()));
  } catch (e) {
    return null; // No manifest, or a format the reader doesn't support.
  } finally {
    reader?.free();
  }
}
