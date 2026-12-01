// Helpers shared by the search repository.

// Cap user input so a huge query string can't produce a huge query
const MAX_SEARCH_LENGTH = 100;

export function normalizeSearchTerm(keyword?: string): string {
  return (keyword ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_SEARCH_LENGTH);
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Fallback for when $text finds nothing (partial words / spelling variants
// the stemmer doesn't connect, e.g. "plumber" vs "Plumbing", "elec").
// Uses the first 5 letters of each word, anchored at a word start:
//   "plumber" -> /\bplumb/i  (matches "Plumbing")
export function buildFallbackRegexes(term: string): RegExp[] {
  return term
    .toLowerCase()
    .split(" ")
    .filter((w) => w.length >= 3)
    .map((w) => new RegExp(`\\b${escapeRegex(w.slice(0, 5))}`, "i"));
}

// { $or: [ {field: regex}, ... ] } for every field x every word prefix
export function fallbackConditions(term: string, fields: string[]): any[] {
  const regexes = buildFallbackRegexes(term);
  return fields.flatMap((field) => regexes.map((rx) => ({ [field]: rx })));
}
