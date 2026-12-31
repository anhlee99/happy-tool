/** Helpers for reading JSON written by a language model. Browser-safe. */

export class JsonExtractError extends Error {}

/**
 * Finds the JSON object in a model reply. Tolerates prose before and after, code
 * fences, and an object cut off by nothing else. Picks the largest top-level
 * object, because models sometimes show a small example before the real answer.
 */
export function extractJsonObject(text: string): Record<string, unknown> {
  let best: Record<string, unknown> | null = null;
  let bestLength = 0;
  let index = text.indexOf("{");
  while (index >= 0) {
    const end = matchingBrace(text, index);
    if (end > index) {
      const candidate = text.slice(index, end + 1);
      const parsed = tryParse(candidate) ?? tryParse(repairCommonMistakes(candidate));
      if (parsed && candidate.length > bestLength) {
        best = parsed;
        bestLength = candidate.length;
      }
      index = text.indexOf("{", parsed ? end + 1 : index + 1);
    } else {
      index = text.indexOf("{", index + 1);
    }
  }
  if (!best) throw new JsonExtractError("The reply does not contain a valid JSON object.");
  return best;
}

function tryParse(candidate: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(candidate);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Index of the `}` that closes the `{` at `start`, respecting strings. -1 if unbalanced. */
function matchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Fixes trailing commas and raw line breaks inside strings, the two mistakes models make most. */
function repairCommonMistakes(candidate: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < candidate.length; i += 1) {
    const ch = candidate[i]!;
    if (inString) {
      if (ch === "\\") {
        out += ch + (candidate[i + 1] ?? "");
        i += 1;
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") continue;
      if (ch === "\t") {
        out += "\\t";
        continue;
      }
      if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

/** Removes `null` values recursively, so "field: null" behaves like an absent field. */
export function stripNulls<T>(value: T): T {
  if (Array.isArray(value)) return value.filter((item) => item !== null).map(stripNulls) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== null) out[key] = stripNulls(item);
    }
    return out as T;
  }
  return value;
}
