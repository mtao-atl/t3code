export const RECENT_THREAD_LIMIT = 10;
export const RECENT_MAIN_CHAT_LIMIT = 5;

interface RecentThreadFillCandidate {
  readonly key: string;
  readonly recentUse: number;
}

/** Visits come first and are never cut; fill candidates top the list up to the limit. */
export function recentThreadList(
  visits: readonly string[],
  visibleKeys: ReadonlySet<string>,
  fill: readonly RecentThreadFillCandidate[] | (() => readonly RecentThreadFillCandidate[]),
  limit = RECENT_THREAD_LIMIT,
): { readonly keys: readonly string[]; readonly ownCount: number } {
  const keys = visits.filter((key) => visibleKeys.has(key));
  const ownCount = keys.length;
  if (ownCount >= limit) return { keys, ownCount };
  const candidates = typeof fill === "function" ? fill() : fill;
  const seen = new Set(keys);
  for (const candidate of candidates.toSorted((a, b) => b.recentUse - a.recentUse)) {
    if (keys.length >= limit) break;
    if (seen.has(candidate.key) || !visibleKeys.has(candidate.key)) continue;
    seen.add(candidate.key);
    keys.push(candidate.key);
  }
  return { keys, ownCount };
}

/**
 * Visits as the main chats they belong to, most recent first and at most `limit`. `mainChatOf`
 * names a side chat's, subagent's or workflow step's main chat, or null for one with none.
 */
export function mainChatVisits(
  visits: readonly string[],
  mainChatOf: (key: string) => string | null,
  limit = RECENT_MAIN_CHAT_LIMIT,
): readonly string[] {
  const keys = new Set<string>();
  for (const visit of visits) {
    if (keys.size >= limit) break;
    const key = mainChatOf(visit);
    if (key !== null) keys.add(key);
  }
  return [...keys];
}
