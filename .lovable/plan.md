## Goal
Make the exported video file actually contain the narration audio track generated during "Align to script".

## Current state
- `ImageDiagramExport.tsx` already muxes AAC audio into MP4 **when WebCodecs + AAC are supported** (Chrome/Edge).
- On Firefox/Safari (or any browser missing `VideoEncoder`/`AudioEncoder`), it falls back to `webm-writer` and **drops the audio** with a toast.
- So depending on the user's browser, audio may already be in the MP4 — or be silently missing in the WebM fallback.

## Plan

### 1. Verify the MP4 path actually works
Add a quick diagnostic toast/log when exporting:
- which path (`WebCodecs MP4` vs `WebM fallback`) is used
- whether `audioBlob` was present
- whether AAC encode was supported

This tells us if the user's "no audio" issue is the fallback path or a bug in the MP4 path.

### 2. Add audio to the WebM fallback via post-mux with ffmpeg.wasm
For browsers without WebCodecs, mux audio in after rendering using `@ffmpeg/ffmpeg` (WASM):
1. Render the WebM (video-only) as today.
2. If `audioBlob` exists, load ffmpeg.wasm, write `video.webm` and `audio.mp3` to its FS, run
   `ffmpeg -i video.webm -i audio.mp3 -c:v copy -c:a aac -shortest out.mp4`,
   read `out.mp4` back, download as `.mp4`.
3. If ffmpeg fails to load, fall back to today's behavior (video-only WebM + toast).

### 3. Make the MP4 path more robust
Small fixes in the existing WebCodecs path:
- If AAC isn't supported but Opus is, configure muxer with Opus audio instead of silently dropping.
- Ensure `totalSeconds` (driven by `audioDuration`) is used for both video frame count *and* audio encode length, so they line up exactly.
- Guarantee the audio encoder is flushed **before** `muxer.finalize()` (already done — just double-check ordering after the changes).

### 4. UX
- Keep the existing "Export video" + "Export audio" buttons.
- Show progress for the ffmpeg mux step ("Adding audio…") when the fallback path runs.
- If `audioBlob` is missing at export time, show a clear toast: "Run Align first to generate narration audio."

## Out of scope
- Per-segment audio / re-timing.
- Replacing webm-writer with a different video encoder.
- Subtitles/captions track in the MP4.

## Files touched
- `src/components/ImageDiagramExport.tsx` (export logic, ffmpeg.wasm mux, diagnostics).
- `package.json` (add `@ffmpeg/ffmpeg`, `@ffmpeg/util`).
