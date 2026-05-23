## Goal

When the user aligns a script, generate an ElevenLabs TTS narration for the full script, play it in sync with the in-app preview, and mux it into the exported MP4. The visual timeline is re-stretched to match the actual audio duration so audio and animation stay in sync.

## 1. Secret

Prompt the user to add `ELEVENLABS_API_KEY` via Lovable Cloud secrets. Block TTS calls until it's present.

## 2. Server function (TanStack, not Edge Function)

New file `src/lib/flowchart/tts.functions.ts` exporting `synthesizeNarration`:

- Input (Zod): `{ text, voiceId, modelId?, stability?, similarityBoost?, style? }`.
- Defaults: `voiceId = "bfRLHFDgAQNtohbAeODN"`, `modelId = "eleven_v3"`, preset = `consistent` (`stability 0.70, similarity 0.85, style 0.15`).
- Calls `https://api.elevenlabs.io/v1/text-to-speech/{voiceId}?output_format=mp3_44100_128` with `model_id`, `voice_settings: { stability, similarity_boost, style, use_speaker_boost: true }`. Omit `previous_text`/`next_text` (single-call mode; v3 doesn't support stitching anyway).
- Reads raw MP3 bytes server-side, returns a JSON DTO `{ audioBase64: string, mimeType: "audio/mpeg", byteLength: number }` (server fns can't return Response/streams).
- Errors map to `{ ok: false, error }` shape used elsewhere in the project.

## 3. Voice settings types + presets

New `src/types/voiceover.ts` with `VoicePreset`, `VoiceSettings`, `PRESET_VALUES`, `DEFAULT_SETTINGS` (preset `consistent`, model `eleven_v3`, voice `bfRLHFDgAQNtohbAeODN`). Models exposed: `eleven_v3`, `eleven_multilingual_v2`, `eleven_turbo_v2_5`, `eleven_flash_v2_5`. Persisted settings always merged with defaults.

## 4. Settings UI

Add a collapsible "Voice" panel in `ScriptPanel.tsx` (or a sibling component used from `create.tsx`):
- Voice ID input
- Model select
- Preset select (Natural / Consistent / Expressive / Custom)
- Three sliders (0–1, step 0.05): stability, similarity, style
- Changing any slider switches preset to "custom"; selecting a preset writes its values back

Settings stored in component state on `CreatePage` (no persistence needed in this pass; can add localStorage later).

## 5. Auto-generate on Align + timeline re-stretch

In `create.tsx`, extend the existing `onAlign` flow:
1. Call `alignScript` as today → get `ScriptTimeline`.
2. Call `synthesizeNarration({ text: script, ...voiceSettings })`.
3. Decode base64 → `Blob` → object URL; create an `HTMLAudioElement` to read `audio.duration`.
4. Re-scale the timeline so its total duration equals `audio.duration` (multiply each segment's start/end by `audioDuration / timeline.totalDuration`). Store the rescaled timeline.
5. Store `{ audioUrl, audioBlob, audioDuration }` in state on `CreatePage`; toast on failure but keep visual alignment working.

Stale check: if `script` changes after generation, treat as stale (existing pattern) and require re-align.

## 6. Preview playback

`AnimatedImageCanvas` already exposes `setSeconds`/`play`/`pause` via ref. Wire audio playback at the `CreatePage` level:
- Pass `audioUrl` down to `AnimatedImageCanvas` (new optional prop) OR keep audio handling in `CreatePage` and add a small effect that creates an `<audio>` element and syncs `play()`/`pause()`/`currentTime` with the canvas controls.
- Simpler: extend `AnimatedImageCanvas` to accept `audioUrl?: string` and own a hidden `<audio>` element it keeps in sync with its internal time loop (single source of truth for play state).

## 7. Export with audio

Update `ImageDiagramExport.tsx`:
- Accept new prop `audioBlob?: Blob` (passed from `CreatePage`).
- When present, decode the MP3 to PCM via `AudioContext.decodeAudioData`, then in the WebCodecs branch:
  - Configure `mp4-muxer` with an `audio` track (AAC, 44.1 kHz, 2 ch, ~128 kbps).
  - Create an `AudioEncoder` (`mp4a.40.2`), feed `AudioData` chunks from the decoded PCM, mux alongside video frames.
  - Use `audioDuration` (not `getDuration()`) as the export length when audio is present; drop the 1.2s hold tail in that case so video ends with audio.
- WebM fallback path: skip audio (webm-writer is video-only) and warn the user once.

## 8. Out of scope

- Per-segment TTS, request stitching, voice cloning UI, persistence of voice settings to Supabase, audio waveform UI, captions/subtitles export.

## Technical notes

- Server fn returns base64 to stay within the createServerFn DTO contract; ~30 s of 128 kbps MP3 ≈ 480 KB → ~640 KB base64, fine over RPC.
- AAC encoding via WebCodecs `AudioEncoder` is widely supported in Chromium-based browsers; if `AudioEncoder.isConfigSupported` fails, export falls back to video-only MP4 with a toast.
- All audio work happens in the browser after the server fn returns — no streaming endpoint needed.
- `eleven_v3` has no stitching, matching the "one call for full script" decision.
