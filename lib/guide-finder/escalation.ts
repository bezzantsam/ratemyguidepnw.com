// Which model answers. Claude Haiku 5.5 answers almost everything; a clearly multi-step question may go to a larger
// model (Claude Sonnet 5.5 by default) when GUIDE_FINDER_ESCALATE is on. The test is deterministic, runs before any
// model call, and needs no model: a question is multi-step when it asks for a comparison, a plan over several days or
// places, or chains several separate requests. Everything else, including a plain "steelhead near Tillamook", stays on
// the default model. Escalation is metered at the larger model's own prices (cost.ts), counted per day
// (Limiter.allowEscalation) and falls back to the default model, not to an error, when its quota is used.
import type { GuideFinderConfig } from './config';
import { PRICES } from './cost';

const COMPARE = /\b(?:compare|comparison|versus|vs\.?|difference between|which (?:is|one is|of these is) (?:better|best)|better than|pros and cons)\b/i;
const PLAN = /\b(?:itinerary|plan (?:a|my|our|the)|(?:two|three|four|five|2|3|4|5|\d+)[- ]?(?:day|days|night|nights)|week[- ]?long|road trip|multi[- ]?day|route)\b/i;
const CHAIN = /\b(?:and then|after that|first\b.+\bthen|then also|as well as|and also|on top of that|followed by)\b/i;
const PLACE_OR_SPECIES_LIST = /\b[A-Za-z]+(?:\s[A-Za-z]+)?,\s*[A-Za-z]+(?:\s[A-Za-z]+)?,?\s+(?:and|or)\s+[A-Za-z]+/;

/** How many independent signs of a multi-step request the text carries. Two or more is "clearly multi-step". */
export function multiStepSignals(question: string): number {
  let signals = 0;
  if (COMPARE.test(question)) signals += 1;
  if (PLAN.test(question)) signals += 1;
  if (CHAIN.test(question)) signals += 1;
  if (PLACE_OR_SPECIES_LIST.test(question)) signals += 1;
  if ((question.match(/\?/g) ?? []).length >= 2) signals += 1;
  if (question.length > 220) signals += 1;
  return signals;
}

export const isMultiStep = (question: string): boolean => multiStepSignals(question) >= 2;

/** The model that may be asked to answer this question, or undefined when the default model should. Quota is checked by the caller. */
export function escalationCandidate(config: Pick<GuideFinderConfig, 'escalate' | 'escalationModel' | 'model' | 'provider'>, question: string): string | undefined {
  if (!config.escalate || config.provider !== 'anthropic') return undefined;
  if (config.escalationModel === config.model || !(config.escalationModel in PRICES)) return undefined;
  return isMultiStep(question) ? config.escalationModel : undefined;
}
