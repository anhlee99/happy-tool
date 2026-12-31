import { z } from "zod";
import { ASPECTS, looseEnum, numberOr, text, textList } from "./common.ts";

/** Fonts shipped with the renderer. All cover Vietnamese. */
export const FONTS = ["Be Vietnam Pro", "Montserrat", "Lora", "Roboto Slab", "Baloo 2"] as const;

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const paletteSchema = z.object({
  background: color.default("#0f172a"),
  surface: color.default("#1e293b"),
  primary: color.default("#38bdf8"),
  accent: color.default("#fbbf24"),
  text: color.default("#f8fafc"),
  muted: color.default("#94a3b8"),
});

export const characterSchema = z.object({
  name: z.string().trim().min(1),
  /** Who they are and how they speak. Goes into script prompts. */
  description: text,
  /** How they look, in words that can be pasted into an image prompt. */
  look: text,
  /** TTS voice for their lines. Empty uses the channel voice. */
  voice: text,
});

/**
 * A channel's style kit: everything that must stay the same across videos of one
 * channel. The writing rules steer the script, the visual rules steer footage
 * search and generation, and the rest is read directly by the renderer.
 */
export const styleKitSchema = z.object({
  aspect: z.enum(ASPECTS).default("16:9"),
  language: z.string().trim().min(2).default("vi"),
  palette: paletteSchema.default({}),
  fonts: z.object({
    heading: z.enum(FONTS).default("Be Vietnam Pro"),
    body: z.enum(FONTS).default("Be Vietnam Pro"),
  }).default({}),
  captions: z.object({
    enabled: z.boolean().default(true),
    position: looseEnum(["bottom", "center", "top"], "bottom"),
    /** Font size as a fraction of frame height. */
    size: numberOr(0.045),
    uppercase: z.boolean().default(false),
    /** Draw a box behind the text instead of only an outline. */
    box: z.boolean().default(true),
  }).default({}),
  motion: z.object({
    transition: looseEnum(["cut", "fade", "slide", "zoom"], "fade"),
    transitionFrames: numberOr(10),
    /** Slow zoom or pan on still images and footage. */
    kenBurns: z.boolean().default(true),
    /** Background look for beats that have no footage. */
    backdrop: looseEnum(["gradient", "grid", "orbs", "plain"], "gradient"),
  }).default({}),
  voice: z.object({
    /** TTS provider id. Empty uses the configured default. */
    provider: text,
    voice: text,
    speed: numberOr(1),
    /**
     * Speaking rate measured from this channel's own voice takes. Written by the
     * assets stage, read when estimating how long a script will run. `key`
     * records which voice setup it belongs to.
     */
    measured: z.object({ key: text, wordsPerMinute: numberOr(0) }).default({}),
  }).default({}),
  music: z.object({
    /** Workspace-relative path to a music file. Empty means no music. */
    path: text,
    volume: numberOr(0.12),
  }).default({}),
  /** How the channel writes: persona, tone, forms of address, taboo words. */
  writingRules: text,
  lessons: textList,
  /** How every picture should look, e.g. "warm, natural light, no text in frame". */
  visualRules: text,
  referenceImages: z.array(z.string().min(1)).max(8).default([]),
  /** English keywords appended to every stock search, e.g. "cinematic warm". */
  searchKeywords: text,
  characters: z.array(characterSchema).default([]),
  /** Lines that open or close every video on this channel. */
  intro: text,
  outro: text,
  tags: textList,
});

export type StyleKit = z.infer<typeof styleKitSchema>;
export type Palette = z.infer<typeof paletteSchema>;
export type Character = z.infer<typeof characterSchema>;

export function defaultStyleKit(): StyleKit {
  return styleKitSchema.parse({});
}
