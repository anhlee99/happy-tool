import type { FootageCandidate } from "../tools/types.ts";

/** Pure rules for choosing among footage search results. */

const STOPWORDS = new Set(["the", "and", "for", "with", "from", "over", "into", "onto", "that", "this", "its", "their", "video", "photo", "image", "file", "footage", "stock"]);

/** Content words of a text, lowercased, plural "s" removed. */
export function keywordsOf(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z]{3,}/g) ?? [];
  return [...new Set(words.filter((word) => !STOPWORDS.has(word)).map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)))];
}

/** Two keywords match when equal, or when one begins with the other ("point" / "pointing"). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.startsWith(short) && ["ing", "ed", "er", "es", "s"].includes(long.slice(short.length));
}

/**
 * Share of the search keywords found in what the source says about an item,
 * 0..1. Returns null when the source says nothing, so nothing can be judged.
 */
export function relevance(query: string, candidate: FootageCandidate): number | null {
  const wanted = keywordsOf(query);
  const have = keywordsOf(candidate.keywords);
  if (!wanted.length || !have.length) return null;
  return wanted.filter((word) => have.some((other) => sameWord(word, other))).length / wanted.length;
}

/**
 * Searches to try, from most to least specific. Free libraries often return
 * nothing for four keywords and plenty for two.
 */
export function searchVariants(query: string): string[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const variants = [words.join(" ")];
  for (let size = Math.min(words.length - 1, 3); size >= 2; size -= 1) variants.push(words.slice(0, size).join(" "));
  return [...new Set(variants)].filter(Boolean);
}

const MIN_CLIP_SECONDS = 3;

/** Higher is better. Rewards matching the search, the right shape, enough length, and a sane size. */
export function scoreCandidate(candidate: FootageCandidate, query: string, orientation: string, needSeconds: number): number {
  let score = 0;
  const match = relevance(query, candidate);
  if (match !== null) score += match * 6;

  const ratio = candidate.width && candidate.height ? candidate.width / candidate.height : 0;
  const shape = ratio === 0 ? "unknown" : ratio > 1.2 ? "landscape" : ratio < 0.85 ? "portrait" : "square";
  if (shape === orientation) score += 4;
  else if (shape === "unknown" || shape === "square") score += 1;

  if (candidate.kind === "video") {
    if (candidate.seconds >= needSeconds) score += 3;
    else if (candidate.seconds >= MIN_CLIP_SECONDS) score += 1;
    if (candidate.seconds > 120) score -= 2;
  }
  const shortSide = Math.min(candidate.width, candidate.height);
  if (shortSide >= 720) score += 2;
  else if (shortSide >= 480) score += 1;
  // Very large stills are slow to download and decode for no visible gain.
  if (shortSide > 3000) score -= 3;
  else if (shortSide > 2200) score -= 1;
  return score;
}

/**
 * Orders results best first and drops the ones that cannot be used: already
 * taken by another beat, or described by the source in words that share
 * nothing with the search (a wrong picture is worse than a text card).
 */
export function rankCandidates(candidates: FootageCandidate[], options: { query: string; orientation: string; needSeconds: number; taken: ReadonlySet<string> }): FootageCandidate[] {
  return candidates
    .filter((candidate) => !options.taken.has(`${candidate.provider}:${candidate.sourceId}`))
    .filter((candidate) => {
      const match = relevance(options.query, candidate);
      return match === null || match >= 0.5;
    })
    // The source's own order is its relevance ranking: use it to break ties.
    .map((candidate, index) => ({ candidate, score: scoreCandidate(candidate, options.query, options.orientation, options.needSeconds) - index * 0.2 }))
    .sort((a, b) => b.score - a.score)
    .map((item) => item.candidate);
}
