// Patch 54: is a line typed in the main search box a plain-words question ("guide good with kids with a heated boat near
// Tillamook") rather than a name or a place ("Tillamook", "steelhead deschutes", "Jody Smith")? Pure and deterministic.
//
// Deliberately conservative: a question needs a question mark, a question or request opening ("who", "which", "is there",
// "find me", "looking for"), or a describing phrase ("good with", "great for", "friendly", "patient", "that has", "kids",
// "beginners"). /search also requires that the phrase is NOT read cleanly as species + place + name (phrase.ts `clean`):
// whatever the box understood before still works exactly as before.
import { conditionsQuestion } from '../conditions/ask';

const OPENERS = /^(?:who|whom|whose|which|what|where|when|why|how|is|are|was|were|does|do|did|can|could|should|would|will|has|have|any|anyone|anybody|someone|somebody|recommend|suggest|find me|show me|help me|tell me|i (?:want|need|am looking|'m looking|would like)|i'm looking|im looking|looking for|we (?:want|need|are looking)|need|want)\b/i;
const DESCRIBING = /\b(?:good|great|best|better|nice|patient|friendly|kind|fun|safe|comfortable|experienced|knowledgeable|helpful|honest|reliable|recommended)\s+(?:with|for|at|to)\b|\b(?:friendly|patient|knowledgeable|experienced|helpful|professional|attentive|accessible|wheelchair|handicap|heated|heater|bathroom|toilet|restroom|covered|shade|kids?|children|child|family|families|beginners?|first[- ]?tim(?:e|er|ers)|novices?|newbies?|seniors?|teach(?:es|ing)?|teacher|patience|seasick|sea ?sickness|photos?|instruction|lessons?)\b|\b(?:that|who|which)\s+(?:has|have|is|are|does|do|can|will|takes?|offers?|allows?|lets?|knows?|teaches)\b|\bwith an?\b/i;

/** Plain-words question, as opposed to a name or place search. */
export function isQuestionLike(text: string): boolean {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length < 8 || line.length > 300) return false;
  const words = line.split(' ').filter(Boolean);
  if (line.endsWith('?') && words.length >= 2) return true;
  if (words.length < 3) return false;
  return OPENERS.test(line) || DESCRIBING.test(line);
}

/**
 * Patch 56: a question about the water or the weather at a place the conditions registry covers ("how's the Wilson running",
 * "tides at Garibaldi today", "Kenai flows"). Answered on /search even when the words also read as a place ("Kenai flows"):
 * the place alone ("Kenai") has no conditions words and stays a plain search.
 */
export const asksConditions = (text: string): boolean => conditionsQuestion(text.replace(/\s+/g, ' ').trim()) !== undefined;
