/**
 * Domain: data shapes, pure rules and automatic checks. Nothing in this folder
 * imports Node modules, so the web app and the renderer can use it directly.
 */
export * from "./common.ts";
export * from "./styleKit.ts";
export * from "./timing.ts";
export * from "./blueprint.ts";
export * from "./transcript.ts";
export * from "./script.ts";
export * from "./storyboard.ts";
export * from "./timeline.ts";
export * from "../util/text.ts";
export { extractJsonObject, stripNulls, JsonExtractError } from "../util/json.ts";

/** Kinds of versioned artifacts a project accumulates, in pipeline order. */
export const ARTIFACT_KINDS = ["script", "storyboard", "assets", "timeline", "render"] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export const STAGE_IDS = ["extract", "script", "storyboard", "assets", "compose", "replay"] as const;
export type StageId = (typeof STAGE_IDS)[number];
