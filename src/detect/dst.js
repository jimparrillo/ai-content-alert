// IPTC Digital Source Type terms that mean AI was involved.
// Vocabulary: https://cv.iptc.org/newscodes/digitalsourcetype/
export const DST_BASE = 'http://cv.iptc.org/newscodes/digitalsourcetype/';

const AI_GENERATED = new Set(['trainedAlgorithmicMedia']);
const AI_EDITED = new Set(['compositeWithTrainedAlgorithmicMedia']);

/** Returns 'ai', 'ai-edited' or null for a DigitalSourceType URI or bare term. */
export function classifyDst(value) {
  if (!value || typeof value !== 'string') return null;
  const term = value.trim().split('/').pop();
  if (AI_GENERATED.has(term)) return 'ai';
  if (AI_EDITED.has(term)) return 'ai-edited';
  return null;
}

/** Picks the stronger of two verdicts. */
export function stronger(a, b) {
  if (a === 'ai' || b === 'ai') return 'ai';
  if (a === 'ai-edited' || b === 'ai-edited') return 'ai-edited';
  return null;
}
