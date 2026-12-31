import type { CSSProperties } from "react";
import { AbsoluteFill, useVideoConfig } from "remotion";
import type { StyleKit } from "@studio/core/domain";

/**
 * The channel's own background, used for title and text beats and whenever a
 * beat has no footage. It is drawn from the palette alone, so every video of a
 * channel shares it. Motion is slow and continuous across clips: it depends on
 * the absolute frame, not on the clip's local frame.
 */
export function Backdrop({ kit, absoluteFrame }: { kit: StyleKit; absoluteFrame: number }) {
  const { width, height, fps } = useVideoConfig();
  const { background, surface, primary, accent } = kit.palette;
  const t = absoluteFrame / fps;
  const style = kit.motion.backdrop;

  if (style === "plain") return <AbsoluteFill style={{ background }} />;

  if (style === "grid") {
    const cell = Math.round(Math.min(width, height) / 12);
    const shift = (t * cell * 0.15) % cell;
    const grid: CSSProperties = {
      backgroundColor: background,
      backgroundImage: `linear-gradient(${surface} 2px, transparent 2px), linear-gradient(90deg, ${surface} 2px, transparent 2px)`,
      backgroundSize: `${cell}px ${cell}px`,
      backgroundPosition: `${shift}px ${shift}px`,
    };
    return (
      <AbsoluteFill style={grid}>
        <AbsoluteFill style={{ background: `radial-gradient(ellipse at center, transparent 30%, ${background} 95%)` }} />
      </AbsoluteFill>
    );
  }

  if (style === "orbs") {
    const orb = (color: string, phase: number, size: number): CSSProperties => ({
      position: "absolute",
      width: size,
      height: size,
      borderRadius: "50%",
      background: color,
      opacity: 0.35,
      filter: `blur(${Math.round(size / 4)}px)`,
      left: width / 2 - size / 2 + Math.cos(t * 0.25 + phase) * width * 0.28,
      top: height / 2 - size / 2 + Math.sin(t * 0.2 + phase * 1.7) * height * 0.25,
    });
    const size = Math.min(width, height) * 0.7;
    return (
      <AbsoluteFill style={{ background, overflow: "hidden" }}>
        <div style={orb(primary, 0, size)} />
        <div style={orb(accent, 2.4, size * 0.7)} />
        <div style={orb(surface, 4.1, size * 0.9)} />
      </AbsoluteFill>
    );
  }

  const angle = 135 + Math.sin(t * 0.15) * 25;
  return (
    <AbsoluteFill style={{ background: `linear-gradient(${angle}deg, ${background} 0%, ${surface} 60%, ${background} 100%)` }}>
      <AbsoluteFill style={{ background: `radial-gradient(circle at ${50 + Math.cos(t * 0.2) * 30}% ${40 + Math.sin(t * 0.17) * 20}%, ${primary}33 0%, transparent 55%)` }} />
    </AbsoluteFill>
  );
}
