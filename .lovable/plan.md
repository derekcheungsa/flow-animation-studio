## Goal

Make "Export video" on imported image diagrams 5–10× faster by replacing the JS-based `webm-writer` encoder with the browser's hardware-accelerated `VideoEncoder` (WebCodecs), and lower the default frame rate to 24fps.

## Changes

### 1. `src/components/ImageDiagramExport.tsx` — new encoder pipeline

- Detect WebCodecs support: `typeof VideoEncoder !== "undefined" && (await VideoEncoder.isConfigSupported({ codec: "avc1.42E01F", width, height, framerate: 24, bitrate: 6_000_000 })).supported`.
- If supported: encode with `VideoEncoder` + an `mp4-muxer` muxer (pure-JS muxer, no encoding cost — encoding is done by the browser's hardware encoder). Output `.mp4`.
- If not supported (Firefox without flag, older Safari): keep current `webm-writer` path as fallback. Output `.webm`.
- Drop default fps from 30 → 24 (≈20% fewer frames).
- Keep the existing aspect ratio selector, hold frames, progress indicator, and `pause()`/`play()` wrapping unchanged.

### 2. Frame loop improvements (applies to both paths)

- Reuse one offscreen `HTMLCanvasElement` (already done).
- Skip the double `requestAnimationFrame` wait — replace with a single `await new Promise(r => requestAnimationFrame(r))` since `setSeconds()` updates SVG attributes synchronously.
- For the WebCodecs path, build frames via `new VideoFrame(canvas, { timestamp: f * (1_000_000 / fps) })` and call `encoder.encode(frame)` then `frame.close()`. Flush at end with `await encoder.flush()`.
- Keyframe every 2 seconds: `encoder.encode(frame, { keyFrame: f % (fps * 2) === 0 })`.

### 3. Dependencies

- `bun add mp4-muxer` (small, pure JS, ~15kb).
- No new TS type packages needed; `mp4-muxer` ships its own types. `VideoEncoder` / `VideoFrame` are in lib.dom.

### 4. UI

- Button label stays "Export video". Toast on success says "Exported as MP4" or "Exported as WEBM" depending on which path ran.
- No change to the aspect-ratio `<select>`.

## Out of scope

- Not rewriting the SVG→canvas step into a direct canvas renderer (would be the next speedup if WebCodecs alone isn't enough; can revisit).
- No change to `AnimatedImageCanvas` — its `pause`/`play`/`setSeconds` API already supports this.
- No change to flowchart export (`FlowchartExport.tsx`).

## Expected result

For a typical 10-second diagram animation: export time drops from ~60–90s to ~8–15s on Chromium-based browsers, with smaller MP4 output that plays natively everywhere.
