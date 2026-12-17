// Reads the IPTC DigitalSourceType from an XMP packet, in either of its two XMP spellings:
//   Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"
//   <Iptc4xmpExt:DigitalSourceType>http://...</Iptc4xmpExt:DigitalSourceType>
import { classifyDst, stronger } from './dst.js';
import { latin1 } from './bytes.js';

// Each pattern is matched only in a short window after an occurrence of the property name, and only the first
// few occurrences are read, so crafted files can't make the search slow. A real XMP packet names it once or twice.
const NAME = 'Iptc4xmpExt:DigitalSourceType';
const WINDOW = 400;
const MAX_OCCURRENCES = 32;
const ATTR = /^Iptc4xmpExt:DigitalSourceType\s*=\s*["']([^"']+)["']/;
const ELEM = /^<Iptc4xmpExt:DigitalSourceType(?:\s[^>]*)?>\s*([^<\s]+)\s*</;
const RESOURCE = /^<Iptc4xmpExt:DigitalSourceType[^>]*rdf:resource\s*=\s*["']([^"']+)["']/;

export function readIptc(bytes) {
  const text = latin1(bytes);
  let verdict = null;
  let term = null;
  let from = 0;
  for (let n = 0; n < MAX_OCCURRENCES; n++) {
    const at = text.indexOf(NAME, from);
    if (at < 0) break;
    from = at + NAME.length;
    const start = text[at - 1] === '<' ? at - 1 : at;
    const window = text.slice(start, start + WINDOW);
    for (const re of [ATTR, ELEM, RESOURCE]) {
      const m = window.match(re);
      const v = m && classifyDst(m[1]);
      if (v && stronger(v, verdict) !== verdict) {
        verdict = stronger(v, verdict);
        term = m[1].split('/').pop();
      }
    }
  }
  return verdict ? { verdict, source: 'IPTC', detail: term } : null;
}
