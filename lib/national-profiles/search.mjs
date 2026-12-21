// Name search over national (non-Oregon, non-Washington) profile cards for the claim finder (/for-guides).
// Server-side only: the caller passes rows from profiles-index.json, and only
// the matching cards (id, name, state, region, path) ever leave the server, so no card list is shipped to the browser.
// Plain JavaScript so node:test can run it without a build.

/** Lowercase, strip accents and punctuation, "&" reads as "and"; words separated by single spaces. */
export function normalizeProfileSearch(value) {
  return String(value ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The searchable fields of a card: the card name, the business name, the captain and the vessel. Nothing else is read. */
export function buildNationalSearchIndex(rows) {
  return rows.map(row => {
    const names = [row.name, row.service_name, row.captain, row.vessel].filter(value => typeof value === 'string' && value);
    const words = [...new Set(names.flatMap(value => normalizeProfileSearch(value).split(' ')).filter(Boolean))];
    const nameWords = normalizeProfileSearch(row.name).split(' ').filter(Boolean);
    return Object.freeze({
      id: row.id, name: row.name, ...(row.captain ? {captain: row.captain} : {}),
      state: row.state, stateSlug: row.state_slug, region: row.region, path: row.path,
      nameKey: normalizeProfileSearch(row.name), nameWords, words,
    });
  });
}

/** Bounded optimal-string-alignment distance (insert, delete, substitute, adjacent swap): true when within max. */
function closeSpelling(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let older = [], previous = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    if (Math.min(...row) > max) return false;
    older = previous; previous = row;
  }
  return previous[b.length] <= max;
}

// Cost of one query word against a card: 0 whole word, 1 word prefix, 3 one-letter misspelling of a long word; null = no match.
function termCost(term, words, last) {
  if (words.includes(term)) return 0;
  if ((last || term.length >= 3) && words.some(word => word.startsWith(term))) return 1;
  if (term.length >= 5 && words.some(word => word.length >= 4 && closeSpelling(term, word, 1))) return 3;
  return null;
}

function matchCost(terms, words) {
  let cost = 0;
  for (const [i, term] of terms.entries()) {
    const c = termCost(term, words, i === terms.length - 1);
    if (c === null) return null;
    cost += c;
  }
  return cost;
}

/** A state given as a name ("New York"), a slug ("new-york") or any case of either; undefined when it is not a national state. */
export function nationalStateSlug(index, value) {
  const key = normalizeProfileSearch(value);
  if (!key) return undefined;
  return index.find(row => normalizeProfileSearch(row.stateSlug) === key || normalizeProfileSearch(row.state) === key)?.stateSlug;
}

/**
 * Cards whose name, business, captain or vessel contain every query word (the last word may be a prefix, as typed).
 * Best first: exact name, name start, whole words, prefixes, then close spellings; ties by name. Optional state slug filter.
 */
export function searchNationalProfiles(index, query, {stateSlug, limit = 30} = {}) {
  const q = normalizeProfileSearch(query).slice(0, 120);
  if (q.length < 2) return [];
  const terms = q.split(' ').slice(0, 8);
  const scored = [];
  for (const row of index) {
    if (stateSlug && row.stateSlug !== stateSlug) continue;
    // A match on the card name itself ranks ahead of one that needs the business, captain or vessel.
    const nameCost = matchCost(terms, row.nameWords);
    const cost = nameCost ?? matchCost(terms, row.words);
    if (cost === null) continue;
    const rank = row.nameKey === q ? 0 : row.nameKey.startsWith(q) ? 1 : 2 + cost * 2 + (nameCost === null ? 1 : 0);
    scored.push({row, rank});
  }
  scored.sort((a, b) => a.rank - b.rank || a.row.name.localeCompare(b.row.name) || a.row.id.localeCompare(b.row.id));
  return scored.slice(0, Math.max(0, limit)).map(({row}) => publicMatch(row));
}

/** The only fields a match exposes. */
export function publicMatch(row) {
  return {id: row.id, name: row.name, ...(row.captain ? {captain: row.captain} : {}), state: row.state, stateSlug: row.stateSlug, region: row.region, path: row.path};
}
