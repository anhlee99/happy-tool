import { useEffect, useState } from "react";
import { AbsoluteFill, Audio, continueRender, delayRender, interpolate, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import type { StyleKit, Timeline, TimelineCaption } from "@studio/core/domain";
import { ClipView, mediaUrl } from "./ClipView.tsx";
import { fontStack, loadFonts } from "./fonts.ts";

// A type alias, not an interface: Remotion requires props assignable to Record<string, unknown>.
export type VideoProps = {
  timeline: Timeline;
  /** URL prefix that the timeline's relative media paths are resolved against. */
  mediaBase: string;
};

function Captions({ captions, kit }: { captions: TimelineCaption[]; kit: StyleKit }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const current = captions.find((caption) => frame >= caption.startFrame && frame < caption.endFrame);
  if (!current) return null;
  const unit = Math.min(width, height) / 100;
  const size = height * kit.captions.size * (height > width ? 0.75 : 1);
  const position = kit.captions.position;
  const pop = interpolate(frame - current.startFrame, [0, 4], [0.94, 1], { extrapolateRight: "clamp" });
  return (
    <AbsoluteFill
      style={{
        justifyContent: position === "top" ? "flex-start" : position === "center" ? "center" : "flex-end",
        alignItems: "center",
        padding: `${height * 0.08}px ${width * 0.07}px`,
      }}
    >
      <div
        style={{
          fontFamily: fontStack(kit.fonts.body), fontWeight: 700, fontSize: size, lineHeight: 1.3, color: kit.palette.text, textAlign: "center",
          textWrap: "balance", transform: `scale(${pop})`, maxWidth: "100%",
          ...(kit.captions.box
            ? { background: "rgba(0,0,0,0.62)", padding: `${unit * 1.2}px ${unit * 2.6}px`, borderRadius: unit * 1.2 }
            : { textShadow: `0 0 ${unit}px rgba(0,0,0,0.9), 0 ${unit * 0.3}px ${unit * 0.6}px rgba(0,0,0,0.9)`, WebkitTextStroke: `${unit * 0.12}px rgba(0,0,0,0.6)` }),
        }}
      >
        {current.text}
      </div>
    </AbsoluteFill>
  );
}

/**
 * The whole video. Everything it shows comes from the timeline, and every
 * styling decision from the channel's style kit inside it, so two videos of
 * one channel differ only in content.
 */
export function VideoComposition({ timeline, mediaBase }: VideoProps) {
  const { kit, clips } = timeline;
  const [handle] = useState(() => delayRender("Loading fonts"));
  useEffect(() => {
    loadFonts([kit.fonts.heading, kit.fonts.body]).finally(() => continueRender(handle));
  }, [handle, kit.fonts.heading, kit.fonts.body]);

  const overlap = Math.max(0, Math.round(kit.motion.transitionFrames));
  const musicFade = Math.max(1, Math.min(timeline.fps * 2, Math.floor(timeline.durationFrames / 2)));

  return (
    <AbsoluteFill style={{ background: kit.palette.background }}>
      {clips.map((clip, index) => {
        const next = clips[index + 1];
        // Stay visible under the next clip while it makes its entrance.
        const tail = next && next.transition !== "cut" ? Math.min(overlap, next.durationFrames) : 0;
        const entrance = clip.transition === "cut" ? 0 : Math.min(overlap, clip.durationFrames);
        return (
          <Sequence key={clip.beatId} from={clip.startFrame} durationInFrames={clip.durationFrames + tail} premountFor={timeline.fps}>
            <ClipView clip={clip} kit={kit} base={mediaBase} transitionFrames={entrance} />
          </Sequence>
        );
      })}
      {clips.map((clip) => clip.voice && (
        <Sequence key={`voice-${clip.beatId}`} from={clip.startFrame} durationInFrames={Math.max(1, clip.voice.durationFrames)}>
          <Audio src={mediaUrl(mediaBase, clip.voice.src)} />
        </Sequence>
      ))}
      {timeline.music && (
        <Audio
          src={mediaUrl(mediaBase, timeline.music.src)}
          loop
          volume={(frame) => timeline.music!.volume * interpolate(frame, [timeline.durationFrames - musicFade, timeline.durationFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}
        />
      )}
      <Captions captions={timeline.captions} kit={kit} />
    </AbsoluteFill>
  );
}
