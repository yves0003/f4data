import Fuse from "fuse.js";

// Fallback used only when a strict substring search finds nothing — never
// mixed into the strict results, so a caller (human or agent) can always
// tell an exact hit from a "did you mean" suggestion.
export function fuzzySuggest<T>(
  query: string,
  candidates: T[],
  keys: string[],
  limit = 5,
): T[] {
  if (!query.trim() || candidates.length === 0) return [];
  const fuse = new Fuse(candidates, { keys, threshold: 0.3, ignoreLocation: true });
  return fuse.search(query, { limit }).map((r) => r.item);
}

// Consonant-skeleton key: strips vowels and collapses doubled consonants so
// words that are spelled differently but sound the same (steerco/stirco)
// collide on the same key, independent of edit distance.
export function phoneticKey(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]/g, "")
    .replace(/[aeiouy]/g, "")
    .replace(/(.)\1+/g, "$1");
}

// Second-tier fallback, tried only once fuzzySuggest also finds nothing.
export function phoneticSuggest<T>(
  query: string,
  candidates: T[],
  valueOf: (item: T) => string,
  limit = 5,
): T[] {
  const key = phoneticKey(query);
  if (!key) return [];
  return candidates.filter((c) => phoneticKey(valueOf(c)) === key).slice(0, limit);
}
