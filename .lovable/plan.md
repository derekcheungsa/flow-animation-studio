## Problem

In the MediaRecorder (WebM) fallback path in `src/components/ImageDiagramExport.tsx`, the export now renders correctly but the resulting video is much longer than the preview (~41s preview → ~100s export).

## Root cause

The current loop does:

```
for each frame:
  await renderFrameToCanvas(...)   // takes R ms
  requestFrame()
  await sleep(1000/fps)            // 41 ms at 24 fps
```

`MediaRecorder` records the canvas in **wall-clock time**, not by frame count. Each iteration takes `R + 41ms`, so total recording time becomes `totalFrames * (R + 41ms)`, which is well over the intended `totalFrames / fps` seconds whenever rasterizing an SVG frame takes more than a couple of ms. Audio (~41s) plays for its real duration and the rest of the video is just the final frame held — producing the ~100s output the user is seeing.

The previous bug (skipped middle animations) came from the opposite mistake: sampling by wall clock and dropping frames. We need pacing that is both **deterministic per frame** and **real-time aligned**.

## Fix

Anchor each frame to an absolute wall-clock target relative to a `startTime = performance.now()` captured right before `recorder.start()` (and right when `audioSource.start()` is called, so A/V stay aligned):

```
target_for_frame_f = startTime + (f * 1000 / fps)
render frame f
requestFrame()
sleep until performance.now() >= target_for_frame_f + 1000/fps  // i.e. target of next frame
```

If a frame renders faster than the budget, we sleep the remainder (recorder captures it for the full 1/fps slice). If it renders slower, we skip the sleep and continue immediately — the recorder will have held the previous canvas contents for that gap, but total duration stays bounded to roughly `totalFrames / fps` instead of `totalFrames * (R + 1/fps)`.

After the loop, sleep only a short settle delay (`~120ms`) before `recorder.stop()` so the final frame is captured but we don't tack on extra tail.

### Files

- `src/components/ImageDiagramExport.tsx` — replace the fixed `setTimeout(frameDelayMs)` pacing inside the fallback `for` loop with wall-clock target pacing anchored to `startTime` taken at `recorder.start()` / `audioSource.start()`. WebCodecs branch is unchanged (it uses explicit per-frame timestamps and is already correct).

## Verification

- Export a clip whose preview is ~41s and confirm the resulting WebM is ~41s (±~0.5s), audio aligned.
- Confirm all reveal segments still appear (no regression of the earlier "first animation only" bug) since every frame index `f` is still rendered exactly once in order.
