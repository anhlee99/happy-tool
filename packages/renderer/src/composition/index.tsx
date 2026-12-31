import { Composition, registerRoot } from "remotion";
import { defaultStyleKit, type Timeline } from "@studio/core/domain";
import { VideoComposition, type VideoProps } from "./VideoComposition.tsx";

/** Entry point of the Remotion bundle. The real timeline arrives as input props at render time. */
const placeholder: Timeline = {
  fps: 30, width: 1920, height: 1080, durationFrames: 30, kit: defaultStyleKit(), title: "", clips: [], captions: [], music: null, credits: [],
};

function Root() {
  return (
    <Composition
      id="Video"
      component={VideoComposition}
      defaultProps={{ timeline: placeholder, mediaBase: "" } satisfies VideoProps}
      fps={30}
      width={1920}
      height={1080}
      durationInFrames={30}
      calculateMetadata={({ props }) => ({
        fps: props.timeline.fps,
        width: props.timeline.width,
        height: props.timeline.height,
        durationInFrames: Math.max(1, props.timeline.durationFrames),
      })}
    />
  );
}

registerRoot(Root);
