import { z } from "zod";
import { scriptSchema } from "./script.ts";
import { CAMERA_MOVES, storyboardSchema } from "./storyboard.ts";
import { styleKitSchema } from "./styleKit.ts";
import type { AssetPlan, Timeline } from "./timeline.ts";

const str = z.string();
const optional = str.default("");
const number = z.number().finite().nonnegative();
const positive = z.number().positive();
const voice = z.object({ path: str, seconds: positive, provider: optional, voice: optional, key: optional });
const visual = z.object({
  generation: z.object({ provider: str, promptHash: str, prompt: str, references: z.array(str) }).optional(),
  kind: z.enum(["video", "image"]), path: str, seconds: number.default(0),
  width: number.default(0), height: number.default(0), provider: optional, sourceId: optional,
  sourceUrl: optional, license: optional, attribution: optional, query: optional, title: optional,
});
export const assetsSchema = z.object({
  beats: z.array(z.object({
    beatId: str, voice: voice.nullable().default(null), visual: visual.nullable().default(null),
    problems: z.array(str).default([]),
  })),
}) satisfies z.ZodType<AssetPlan, z.ZodTypeDef, unknown>;

const clipVisual = z.discriminatedUnion("type", [
  z.object({ type: z.literal("video"), src: str, sourceSeconds: number }),
  z.object({ type: z.literal("image"), src: str }),
  z.object({ type: z.literal("title"), heading: str }),
  z.object({ type: z.literal("text"), text: str }),
]);
export const timelineSchema = z.object({
  cut: z.array(z.object({beatId: str, holdSeconds: number.optional()})).optional(),
  fps: positive, width: positive, height: positive, durationFrames: positive, kit: styleKitSchema,
  title: optional, credits: z.array(str).default([]),
  clips: z.array(z.object({
    beatId: str, startFrame: number, durationFrames: positive, visual: clipVisual,
    overlayText: optional, transition: z.enum(["cut", "fade", "slide", "zoom"]).default("cut"),
    camera: z.enum(CAMERA_MOVES).default("static"),
    voice: z.object({ src: str, durationFrames: number }).nullable().default(null),
  })),
  captions: z.array(z.object({ startFrame: number, endFrame: number, text: str })).default([]),
  music: z.object({ src: str, volume: number }).nullable().default(null),
}) satisfies z.ZodType<Timeline, z.ZodTypeDef, unknown>;

export const artifactSchemas = {
  script: scriptSchema, storyboard: storyboardSchema, assets: assetsSchema, timeline: timelineSchema,
  render: z.object({ path: str, seconds: number, width: number, height: number, bytes: number.default(0), draft: z.boolean().default(false), timelineId: optional }),
};
