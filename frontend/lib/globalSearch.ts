/**
 * Pure filter / rank helper behind the dashboard global search.
 *
 * No imports and no side effects, so it can be unit-tested directly
 * (node --experimental-strip-types) and reused anywhere.
 *
 * Ranking (best first):
 *   exact title match > title starts with query > a title word starts
 *   with a query token > title contains query > subtitle / keywords
 *   contain the query. Multi-token queries require every token to match
 *   somewhere in the item (AND semantics). Matching is case- and
 *   diacritic-insensitive. Ties keep the caller's original order.
 */

export type SearchGroup =
  | "Subjects"
  | "Assignments"
  | "Announcements"
  | "Resources"
  | "Quizzes";

export const SEARCH_GROUP_ORDER: SearchGroup[] = [
  "Subjects",
  "Assignments",
  "Announcements",
  "Resources",
  "Quizzes",
];

export interface SearchItem {
  id: string;
  group: SearchGroup;
  title: string;
  subtitle?: string;
  href: string;
  /** Extra text that should match but is not displayed (codes, types…). */
  keywords?: string;
}

export interface SearchResult extends SearchItem {
  /** Higher is a better match. */
  score: number;
}

export interface SearchResultGroup {
  group: SearchGroup;
  items: SearchResult[];
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function scoreItem(item: SearchItem, query: string, tokens: string[]): number {
  const title = normalizeText(item.title ?? "");
  const subtitle = normalizeText(item.subtitle ?? "");
  const keywords = normalizeText(item.keywords ?? "");
  const haystack = `${title} ${subtitle} ${keywords}`.trim();

  // Every token must appear somewhere (AND semantics).
  for (const token of tokens) {
    if (!haystack.includes(token)) return 0;
  }

  let score = 0;
  if (title === query) score += 100;
  else if (title.startsWith(query)) score += 80;
  else if (title.includes(query)) score += 55;

  const titleWords = title.split(/[^a-z0-9]+/).filter(Boolean);
  for (const token of tokens) {
    if (titleWords.some((word) => word.startsWith(token))) score += 25;
    else if (title.includes(token)) score += 15;
    else if (subtitle.includes(token)) score += 6;
    else score += 3; // keyword-only match
  }

  // Shorter titles that match are usually the more specific result.
  score += Math.max(0, 10 - Math.floor(title.length / 12));
  return score;
}

/**
 * Filter and rank `items` against `query`, best match first.
 * Returns an empty array for a blank query. The input is not mutated.
 */
export function searchItems(
  items: SearchItem[],
  query: string,
  limit?: number
): SearchResult[] {
  const normalizedQuery = normalizeText(query ?? "");
  if (!normalizedQuery || !Array.isArray(items)) return [];
  const tokens = normalizedQuery.split(" ").filter(Boolean);
  if (tokens.length === 0) return [];

  const ranked = items
    .map((item, index) => ({
      item,
      index,
      score: scoreItem(item, normalizedQuery, tokens),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => ({ ...entry.item, score: entry.score }));

  return typeof limit === "number" && limit >= 0
    ? ranked.slice(0, limit)
    : ranked;
}

/**
 * Group ranked results for display, in SEARCH_GROUP_ORDER, dropping empty
 * groups and (optionally) capping each group. Rank order inside each
 * group is preserved.
 */
export function groupSearchResults(
  results: SearchResult[],
  limitPerGroup?: number
): SearchResultGroup[] {
  return SEARCH_GROUP_ORDER.map((group) => {
    const items = results.filter((result) => result.group === group);
    return {
      group,
      items:
        typeof limitPerGroup === "number" && limitPerGroup >= 0
          ? items.slice(0, limitPerGroup)
          : items,
    };
  }).filter((entry) => entry.items.length > 0);
}
