import type { BlueprintRecord, Channel, Project } from "../db/store.ts";
import { type Blueprint, defaultWordsPerMinute, type Script, type StyleKit, voiceKey } from "../domain/index.ts";
import type { Studio } from "../studio.ts";

/** A project together with the things every stage needs from around it. */
export interface ProjectContext {
  project: Project;
  channel: Channel;
  kit: StyleKit;
  blueprint: BlueprintRecord | null;
  language: string;
  /** Speaking rate used for every duration estimate: measured on this channel's voice when available. */
  wordsPerMinute: number;
  /** Identifies the channel's current voice setup. */
  voiceKey: string;
}

export function loadProject(studio: Studio, projectId: string): ProjectContext {
  const project = studio.store.project(projectId);
  const channel = studio.store.channel(project.channelId);
  const { voice } = channel.kit;
  const id = voice.provider || studio.config.tts.provider;
  const fallback = studio.tools.tts.has(id) ? studio.tools.tts.get(id).defaultVoice : "";
  const key = voiceKey(id, voice.voice || fallback || "", voice.speed || 1);
  const measured = voice.measured.key === key ? voice.measured.wordsPerMinute : 0;
  return {
    project,
    channel,
    kit: channel.kit,
    blueprint: project.blueprintId ? studio.store.blueprint(project.blueprintId) : null,
    language: channel.kit.language,
    wordsPerMinute: measured > 0 ? measured : defaultWordsPerMinute(channel.kit.language) * (voice.speed || 1),
    voiceKey: key,
  };
}

const LANGUAGE_NAMES: Record<string, string> = { vi: "tiếng Việt", en: "tiếng Anh", ja: "tiếng Nhật", zh: "tiếng Trung", ko: "tiếng Hàn" };

export function languageName(code: string): string {
  return LANGUAGE_NAMES[code.slice(0, 2).toLowerCase()] ?? code;
}

function bullets(items: string[]): string {
  return items.map((item) => `- ${item}`).join("\n");
}

function section(title: string, body: string): string {
  return body.trim() ? `### ${title}\n${body.trim()}\n` : "";
}

/** The parts of a blueprint a script writer needs, as prompt text. */
export function blueprintForScript(blueprint: Blueprint): string {
  const { content, voice, pacing } = blueprint;
  return [
    `**${blueprint.name}** — ${blueprint.summary}`,
    section("Khán giả", [blueprint.audience.who, blueprint.audience.need, blueprint.audience.level].filter(Boolean).join(" · ")),
    section("Lời hứa với người xem", content.promise),
    section("Dàn ý mẫu (theo đúng thứ tự và tỉ lệ thời lượng)", blueprint.scriptTemplate.map((item, index) => `${index + 1}. ${item.section} (~${Math.round(item.percent)}%): ${item.goal.replace(/\.$/, "")}.${item.instructions ? ` Cách làm: ${item.instructions}` : ""}`).join("\n")),
    section("Kiểu mở đầu", bullets(content.hookPatterns)),
    section("Cách giữ chân người xem", bullets(content.retentionDevices)),
    section("Cách kết", content.ending),
    section("Giọng", [
      voice.persona && `Vai: ${voice.persona}`,
      voice.tone && `Tông: ${voice.tone}`,
      voice.address && `Xưng hô: ${voice.address}`,
      voice.sentenceStyle && `Câu: ${voice.sentenceStyle}`,
      voice.vocabulary && `Từ vựng: ${voice.vocabulary}`,
      voice.rhetoricalDevices.length ? `Thủ pháp: ${voice.rhetoricalDevices.join("; ")}` : "",
      voice.signaturePhrases.length ? `Cụm từ đặc trưng của video gốc (tham khảo cách nói, không chép lại): ${voice.signaturePhrases.map((p) => `"${p}"`).join(", ")}` : "",
    ].filter(Boolean).join("\n")),
    section("Nhịp", [pacing.rhythm, pacing.beatSeconds ? `Mỗi ý khoảng ${pacing.beatSeconds} giây.` : ""].filter(Boolean).join(" ")),
    section("Nên", bullets(blueprint.dos)),
    section("Tránh", bullets(blueprint.donts)),
  ].filter(Boolean).join("\n");
}

/** The parts of a blueprint a storyboard artist needs, as prompt text. */
export function blueprintForStoryboard(blueprint: Blueprint): string {
  const { visuals, pacing } = blueprint;
  return [
    section("Phong cách hình", visuals.style),
    section("Cỡ cảnh hay dùng", visuals.shotTypes.join(", ")),
    section("Chữ trên màn hình", visuals.onScreenText),
    section("Màu", visuals.color),
    section("Chuyển cảnh", visuals.transitions),
    section("Nhân vật trên hình", visuals.characters.map((c) => `- ${c.name}: ${c.role}. ${c.look}`).join("\n")),
    section("Bối cảnh", visuals.settings.join(", ")),
    section("Nhịp dựng", [pacing.rhythm, pacing.beatSeconds ? `Mỗi hình khoảng ${pacing.beatSeconds} giây.` : ""].filter(Boolean).join(" ")),
  ].filter(Boolean).join("\n");
}

export function charactersBlock(kit: StyleKit): string {
  return kit.characters.map((c) => `- ${c.name}: ${c.description}${c.look ? ` Ngoại hình: ${c.look}` : ""}`).join("\n");
}

/** A script as readable text for prompts and exports. */
export function scriptAsText(script: Script): string {
  const lines = [`# ${script.title}`];
  for (const part of script.sections) {
    lines.push(`\n## ${part.id} · ${part.name}${part.purpose ? ` — ${part.purpose}` : ""}`);
    for (const line of part.lines) lines.push(line.speaker ? `${line.speaker}: ${line.text}` : line.text);
    if (part.visualIdea) lines.push(`(Hình: ${part.visualIdea})`);
  }
  return lines.join("\n");
}
