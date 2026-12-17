// Reads the IPTC DigitalSourceType from an XMP packet, in either of its two XMP spellings:
//   Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"
//   <Iptc4xmpExt:DigitalSourceType>http://...</Iptc4xmpExt:DigitalSourceType>
import { classifyDst, stronger } from './dst.js';
import { latin1 } from './bytes.js';

const ATTR = /Iptc4xmpExt:DigitalSourceType\s*=\s*["']([^"']+)["']/g;
const ELEM = /<Iptc4xmpExt:DigitalSourceType(?:\s[^>]*)?>\s*([^<\s]+)\s*</g;
const RESOURCE = /<Iptc4xmpExt:DigitalSourceType[^>]*rdf:resource\s*=\s*["']([^"']+)["']/g;

export function readIptc(bytes) {
  const text = latin1(bytes);
  if (!text.includes('DigitalSourceType')) return null;
  let verdict = null;
  let term = null;
  for (const re of [ATTR, ELEM, RESOURCE]) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const v = classifyDst(m[1]);
      if (v && stronger(v, verdict) !== verdict) {
        verdict = stronger(v, verdict);
        term = m[1].split('/').pop();
      }
    }
  }
  return verdict ? { verdict, source: 'IPTC', detail: term } : null;
}
