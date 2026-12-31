/** Pure text helpers. No Node imports: this file is also used in the browser. */

/** Lowercase ASCII slug. Vietnamese diacritics are folded ("Đời sống" -> "doi-song"). */
export function slugify(input: string, fallback = "item"): string {
  const folded = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return folded || fallback;
}

/** Counts spoken words. Vietnamese syllables are space separated, so this is a syllable count there. */
export function countWords(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]+(?:['’\-.,][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}

/**
 * Canonical form for comparing two pieces of prose for equality of wording:
 * case, punctuation and whitespace differences are ignored.
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n…[cut ${text.length - limit} characters]`;
}

/**
 * Splits prose into sentences, keeping the closing punctuation with each sentence.
 * A break needs whitespace after the punctuation, so "3.5" and "v2.0" stay whole.
 */
export function splitSentences(text: string): string[] {
  return text.replace(/\s+/g, " ").trim().split(/(?<=[.!?…]["”’)]*)\s+/).filter(Boolean);
}

/**
 * Breaks one spoken line into caption chunks of at most `maxChars`, preferring to
 * break at punctuation, then at spaces. Never splits inside a word.
 */
export function chunkForCaptions(text: string, maxChars: number): string[] {
  const chunks: string[] = [];
  for (const sentence of splitSentences(text)) {
    let rest = sentence;
    while (rest.length > maxChars) {
      const window = rest.slice(0, maxChars + 1);
      const punct = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "), window.lastIndexOf(" – "), window.lastIndexOf(" - "));
      let cut = punct >= maxChars * 0.4 ? punct + 1 : window.lastIndexOf(" ");
      if (cut <= 0) cut = rest.indexOf(" ", maxChars);
      if (cut <= 0) break;
      chunks.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
  }
  return chunks;
}

export function formatSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
