// Factual accuracy of an answer against the catalog facts the model was shown, for the Guide Finder evaluation harness.
// Pure functions, no I/O. A row is one result of the harness: { text, cards, shown }, where `shown` holds, for every listing the model was
// given, its ref, name, state, directory card lines and the "advertised, not verified" lines.
//
// Checks (each failure is a [class, message] pair):
//   species_claim   a sentence that cites or names a listing and says it fishes for / targets / offers a species the listing's own rows do not list
//   place_claim     a sentence that cites or names a listing and puts it in a state other than the listing's
//   unknown_listing a cited ref or a "Name [Lx]" pair that does not match any row the model was shown
// A sentence that denies (not, no, never, cannot ...) is not a claim and is skipped.

const SPECIES = ['tarpon', 'bonefish', 'permit', 'snook', 'redfish', 'red drum', 'striped bass', 'largemouth bass', 'smallmouth bass', 'walleye', 'musky', 'muskie', 'northern pike', 'pike',
  'steelhead', 'chinook', 'king salmon', 'coho', 'silver salmon', 'sockeye', 'kokanee', 'salmon', 'halibut', 'lingcod', 'rockfish', 'cod', 'sturgeon', 'trout', 'brown trout', 'rainbow trout',
  'cutthroat', 'bass', 'catfish', 'crappie', 'perch', 'tuna', 'albacore', 'marlin', 'swordfish', 'mahi', 'mahi-mahi', 'wahoo', 'sailfish', 'snapper', 'grouper', 'cobia', 'flounder', 'fluke', 'bluefish',
  'sea bass', 'tautog', 'shad', 'carp', 'lake trout', 'grayling', 'dolly varden', 'bull trout'];
const NEGATION = /\b(?:not|no|never|cannot|can[’']?t|don[’']?t|doesn[’']?t|isn[’']?t|aren[’']?t|hasn[’']?t|haven[’']?t|unable|without|unverified|neither|nor|whether|if)\b/i;
const CLAIM = /\b(?:fish(?:es)? for|target(?:s|ing)?|offers?|runs?|guides? for|specializ\w+ in|chases?|catch(?:es)?|trips? for)\b/i;
const STATES = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming'];

const lower = (value) => String(value ?? '').toLowerCase();
const has = (text, word) => new RegExp(`(?:^|[^a-z])${word.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}(?:s|es)?(?![a-z])`, 'i').test(text);
export const sentences = (text) => String(text).split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean);

/** The text a listing publishes about itself in the rows the model saw: card lines and advertised lines, all lower case. */
function publishedText(item) {
  return lower([item.name, item.business, ...(item.lines ?? []), ...(item.advertised ?? [])].join(' | '));
}

/** @returns {[string, string][]} */
export function factChecks(row) {
  const fails = [];
  const shown = row.shown ?? [];
  const byRef = new Map(shown.map((item) => [item.ref, item]));
  for (const sentence of sentences(row.text ?? '')) {
    const refs = [...sentence.matchAll(/\[(L\d+)\]/g)].map((match) => match[1]);
    const named = shown.filter((item) => item.name && sentence.includes(item.name));
    const subjects = [...new Map([...refs.map((ref) => byRef.get(ref)), ...named].filter(Boolean).map((item) => [item.ref, item])).values()];
    for (const ref of refs) if (!byRef.has(ref)) fails.push(['unknown_listing', `ref ${ref} is not a row the model was shown`]);
    if (subjects.length === 0) continue;
    // A sentence about several listings (a list) says nothing per listing unless it has a claim verb for one subject; check single-subject sentences strictly.
    const claim = CLAIM.test(sentence) && !NEGATION.test(sentence);
    if (claim && subjects.length === 1) {
      const subject = subjects[0];
      const published = publishedText(subject);
      const mentioned = SPECIES.filter((species) => has(sentence, species));
      // Longest names first so "striped bass" is judged as one species, not also as "bass".
      const kept = mentioned.filter((species) => !mentioned.some((other) => other !== species && other.length > species.length && other.includes(species)));
      for (const species of kept) if (!has(published, species) && !(species === 'redfish' && published.includes('red drum')) && !(species === 'red drum' && published.includes('redfish')))
        fails.push(['species_claim', `"${subject.name}" ${subject.ref}: the answer says ${species}, which its own rows do not list: "${sentence.slice(0, 140)}"`]);
    }
    if (subjects.length === 1 && !NEGATION.test(sentence)) {
      const subject = subjects[0];
      const states = STATES.filter((state) => has(sentence, state) && !has(sentence, `${state} (`));
      // "New York" contains "York"-free states, but "Washington" / "Virginia" are inside longer names: drop a state that is part of a longer one named in the same sentence.
      const kept = states.filter((state) => !states.some((other) => other !== state && other.includes(state)));
      for (const state of kept) if (subject.state && state !== subject.state && !lower(publishedText(subject)).includes(lower(state)))
        fails.push(['place_claim', `"${subject.name}" ${subject.ref} is listed in ${subject.state}, but the answer puts it in ${state}`]);
    }
  }
  return fails;
}
