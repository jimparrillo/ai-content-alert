import { sniffMime } from './bytes.js';
import { readC2pa } from './c2pa.js';
import { readIptc } from './iptc.js';
import { stronger } from './dst.js';

/**
 * Checks one file's bytes for AI provenance. C2PA wins over IPTC when both are present,
 * because C2PA is signed and IPTC isn't.
 * Returns { verdict: 'ai' | 'ai-edited', source, detail, ... } or null.
 */
export async function analyzeBytes(bytes, contentType, wasmUrl) {
  const mime = sniffMime(bytes, contentType);
  const c2pa = await readC2pa(bytes, mime, wasmUrl);
  const iptc = readIptc(bytes);
  if (c2pa && iptc && stronger(c2pa.verdict, iptc.verdict) !== c2pa.verdict) return iptc;
  return c2pa || iptc || null;
}
