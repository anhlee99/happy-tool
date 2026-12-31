import { countWords } from "../util/text.ts";

/**
 * Speaking rate in words per minute, pauses inside a take included. These are
 * only starting points, measured on the default offline voice: once a channel
 * has produced voice takes, its own measured rate replaces them (see
 * StyleKit.voice.measured). Vietnamese is counted in syllables, hence the
 * higher number.
 */
const DEFAULT_WPM: Record<string, number> = { vi: 275, en: 165 };
const FALLBACK_WPM = 170;

export function defaultWordsPerMinute(language: string): number {
  return DEFAULT_WPM[language.slice(0, 2).toLowerCase()] ?? FALLBACK_WPM;
}

/** Share of running time added by the short breath after each beat. */
export const BREATH_OVERHEAD = 1.04;

/** Estimated time to speak `text` aloud, in seconds. */
export function estimateSpeechSeconds(text: string, wordsPerMinute: number): number {
  return (countWords(text) / wordsPerMinute) * 60;
}

/** How many words fill `seconds` of finished video. */
export function wordBudget(seconds: number, wordsPerMinute: number): number {
  return Math.round(((seconds / BREATH_OVERHEAD) / 60) * wordsPerMinute);
}

/** Identifies a voice setup, so a measured rate is used only for the voice it was measured on. */
export function voiceKey(provider: string, voice: string, speed: number): string {
  return `${provider}|${voice}|${speed}`;
}
