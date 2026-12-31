import { z } from "zod";

/**
 * Building blocks for schemas that must accept what language models actually
 * write: numbers where text is expected, a single string where a list is
 * expected, and missing optional fields.
 */

/** Free text. Missing becomes "". Numbers and booleans are converted. */
export const text = z.preprocess(
  (value) => (typeof value === "number" || typeof value === "boolean" ? String(value) : value),
  z.string().trim().default(""),
);

/** Text that must not be empty. */
export const requiredText = z.preprocess(
  (value) => (typeof value === "number" ? String(value) : value),
  z.string().trim().min(1),
);

/** A list of non-empty strings. A lone string becomes a one-item list. */
export const textList = z.preprocess(
  (value) => (typeof value === "string" ? [value] : value),
  z.array(z.preprocess((item) => (typeof item === "number" ? String(item) : item), z.string().trim())).default([]),
).transform((items) => items.filter(Boolean));

/** A number, also accepted as "12" or "12.5". Missing becomes `fallback`. */
export function numberOr(fallback: number) {
  return z.preprocess((value) => {
    if (typeof value === "string") {
      const parsed = Number(value.replace(",", ".").replace(/[^0-9.\-]/g, ""));
      return Number.isFinite(parsed) && value.trim() !== "" ? parsed : undefined;
    }
    return value;
  }, z.number().finite().default(fallback));
}

/** One of `values`. Case and surrounding space are ignored. Anything else becomes `fallback`. */
export function looseEnum<const T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) {
  return z.preprocess((value) => {
    if (typeof value !== "string") return fallback;
    const cleaned = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
    return (values as readonly string[]).includes(cleaned) ? cleaned : fallback;
  }, z.enum(values));
}

export const ASPECTS = ["16:9", "9:16", "1:1"] as const;
export type Aspect = (typeof ASPECTS)[number];

export function frameSize(aspect: Aspect): { width: number; height: number } {
  if (aspect === "9:16") return { width: 1080, height: 1920 };
  if (aspect === "1:1") return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

/** A problem or observation found by an automatic check on an artifact. */
export interface Finding {
  level: "error" | "warn" | "info";
  /** Stable machine code, e.g. "script.duration". */
  code: string;
  message: string;
}

export function hasErrors(findings: Finding[]): boolean {
  return findings.some((finding) => finding.level === "error");
}
