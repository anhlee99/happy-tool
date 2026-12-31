import type { CSSProperties } from "react";
import { AbsoluteFill, Easing, Img, interpolate, Loop, OffthreadVideo, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleKit, TimelineClip } from "@studio/core/domain";
import { Backdrop } from "./Backdrop.tsx";
import { fontStack } from "./fonts.ts";

export function mediaUrl(base: string, relative: string): string {
  return `${base}/${relative.split("/").map(encodeURIComponent).join("/")}`;
}

/** Slow camera motion over the whole clip. Returns a CSS transform. */
function cameraTransform(camera: TimelineClip["camera"], progress: number, enabled: boolean): string {
  if (!enabled) return "none";
  const p = Math.max(0, Math.min(1, progress));
  switch (camera) {
    case "push-in":
    case "tracking":
      return `scale(${1.02 + p * 0.1})`;
    case "pull-out":
      return `scale(${1.12 - p * 0.1})`;
    case "pan":
      return `scale(1.1) translateX(${(p - 0.5) * -5}%)`;
    case "tilt":
      return `scale(1.1) translateY(${(p - 0.5) * -5}%)`;
    case "handheld":
      return `scale(1.06) translate(${Math.sin(p * 9) * 0.5}%, ${Math.cos(p * 7) * 0.5}%)`;
    default:
      return `scale(${1.02 + p * 0.03})`;
  }
}

function Picture({ clip, base, kit }: { clip: TimelineClip; base: string; kit: StyleKit }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fill: CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    transform: cameraTransform(clip.camera, frame / Math.max(1, clip.durationFrames), kit.motion.kenBurns),
  };
  if (clip.visual.type === "image") return <Img src={mediaUrl(base, clip.visual.src)} style={fill} />;
  if (clip.visual.type !== "video") return null;

  const video = <OffthreadVideo src={mediaUrl(base, clip.visual.src)} muted style={fill} />;
  // Footage shorter than the beat repeats instead of freezing on its last frame.
  const sourceFrames = Math.floor(clip.visual.sourceSeconds * fps) - 2;
  if (sourceFrames > 0 && sourceFrames < clip.durationFrames + fps) {
    return <Loop durationInFrames={sourceFrames}>{video}</Loop>;
  }
  return video;
}

function TitleCard({ heading, kit }: { heading: string; kit: StyleKit }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const unit = Math.min(width, height) / 100;
  const enter = spring({ frame, fps, config: { damping: 200 } });
  const size = unit * (heading.length > 40 ? 6.5 : heading.length > 20 ? 8.5 : 11);
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: unit * 8 }}>
      <div style={{ width: interpolate(enter, [0, 1], [0, unit * 18]), height: unit * 1.2, background: kit.palette.accent, borderRadius: unit, marginBottom: unit * 4 }} />
      <div
        style={{
          fontFamily: fontStack(kit.fonts.heading), fontWeight: 800, fontSize: size, lineHeight: 1.15, color: kit.palette.text, textAlign: "center",
          opacity: enter, transform: `translateY(${interpolate(enter, [0, 1], [unit * 4, 0])}px)`, textWrap: "balance",
        }}
      >
        {heading}
      </div>
    </AbsoluteFill>
  );
}

/** Big words on the backdrop, revealed word by word. */
function TextCard({ text, kit, frames }: { text: string; kit: StyleKit; frames: number }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const unit = Math.min(width, height) / 100;
  const words = text.split(/\s+/).filter(Boolean);
  const size = unit * (text.length > 90 ? 5 : text.length > 45 ? 6.5 : text.length > 18 ? 8.5 : 12);
  return (
    <AbsoluteFill style={{ justifyContent: "center", alignItems: "center", padding: unit * 9 }}>
      <div style={{ fontFamily: fontStack(kit.fonts.heading), fontWeight: 700, fontSize: size, lineHeight: 1.25, color: kit.palette.text, textAlign: "center", textWrap: "balance" }}>
        {words.map((word, index) => {
          const stagger = Math.min(3, Math.max(0, frames * 0.65 - 14) / Math.max(1, words.length - 1));
          const appear = frames < 15 ? 1 : spring({ frame: frame - Math.floor(index * stagger), fps, config: { damping: 200 }, durationInFrames: 14 });
          const highlight = /\d/.test(word);
          return (
            <span key={index} style={{ display: "inline-block", marginRight: "0.28em", opacity: appear, transform: `translateY(${(1 - appear) * unit * 2}px)`, color: highlight ? kit.palette.accent : undefined }}>
              {word}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

/** A keyword or number laid over footage. */
function Overlay({ text, kit }: { text: string; kit: StyleKit }) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const unit = Math.min(width, height) / 100;
  const enter = spring({ frame: frame - 6, fps, config: { damping: 200 } });
  const portrait = height > width;
  return (
    <AbsoluteFill style={{ justifyContent: portrait ? "center" : "flex-start", alignItems: portrait ? "center" : "flex-start", padding: unit * 6 }}>
      <div
        style={{
          fontFamily: fontStack(kit.fonts.heading), fontWeight: 800, fontSize: unit * (text.length > 24 ? 5 : 7), lineHeight: 1.15,
          color: kit.palette.background, background: kit.palette.accent, padding: `${unit * 1.4}px ${unit * 3}px`, borderRadius: unit * 1.2,
          maxWidth: "80%", textAlign: portrait ? "center" : "left", opacity: enter,
          transform: `translateX(${portrait ? 0 : (1 - enter) * -unit * 6}px) scale(${portrait ? 0.9 + enter * 0.1 : 1})`,
          boxShadow: `0 ${unit}px ${unit * 3}px rgba(0,0,0,0.35)`,
        }}
      >
        {text}
      </div>
    </AbsoluteFill>
  );
}

/**
 * One clip of the timeline: its picture, optional overlay words, and its
 * entrance transition. `overlapFrames` is how long the clip stays on screen
 * underneath the next clip while that one makes its entrance.
 */
export function ClipView({ clip, kit, base, transitionFrames }: { clip: TimelineClip; kit: StyleKit; base: string; transitionFrames: number }) {
  const frame = useCurrentFrame();
  const { width } = useVideoConfig();
  const t = transitionFrames > 0 ? interpolate(frame, [0, transitionFrames], [0, 1], { extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) }) : 1;

  let entrance: CSSProperties = {};
  if (clip.transition === "fade") entrance = { opacity: t };
  else if (clip.transition === "slide") entrance = { transform: `translateX(${(1 - t) * width}px)` };
  else if (clip.transition === "zoom") entrance = { opacity: t, transform: `scale(${1.25 - t * 0.25})` };

  const { visual } = clip;
  const hasPicture = visual.type === "video" || visual.type === "image";
  return (
    <AbsoluteFill style={{ overflow: "hidden", ...entrance }}>
      {hasPicture ? (
        <AbsoluteFill style={{ background: "#000" }}>
          <Picture clip={clip} base={base} kit={kit} />
          {/* A light gradient keeps captions readable over bright footage. */}
          <AbsoluteFill style={{ background: "linear-gradient(to top, rgba(0,0,0,0.45) 0%, transparent 35%)" }} />
        </AbsoluteFill>
      ) : (
        <Backdrop kit={kit} absoluteFrame={frame + clip.startFrame} />
      )}
      {visual.type === "title" && <TitleCard heading={visual.heading} kit={kit} />}
      {visual.type === "text" && <TextCard text={visual.text} kit={kit} frames={clip.durationFrames} />}
      {hasPicture && clip.overlayText && <Overlay text={clip.overlayText} kit={kit} />}
    </AbsoluteFill>
  );
}
