# Better script ↔ animation alignment

## Why it's off today

Two independent things are called "alignment", and one of them is the real culprit:

1. **Mapping** — which node/edge each sentence reveals. Done by `google/gemini-3.1-pro-preview` in `alignScriptToDiagram` with a token-overlap repair pass. This part is usually fine.
2. **Timing** — *when* each sentence starts. Today this is faked: `tts.functions.ts` returns only the MP3, and `alignScriptToDiagram` estimates each sentence's duration as `wordCount * (60000 / wpm)` (default 160 wpm, 600 ms floor). Real speech doesn't obey that — pauses, commas, names, emphasis, breath, and ElevenLabs's own prosody all drift it. After a few sentences the cumulative error is a second or more, so reveals fire on the wrong words even when the mapping is correct.

The fix that actually moves the needle is replacing the estimate with **real timestamps from the TTS**.

## Plan

### 1. Get real per-character timestamps from ElevenLabs

Switch `synthesizeNarration` to the `/v1/text-to-speech/{voice_id}/with-timestamps` endpoint. It returns the same MP3 plus a `normalized_alignment` payload with `characters[]`, `character_start_times_seconds[]`, `character_end_times_seconds[]`.

Update the result shape:

```ts
{ ok: true,
  audioBase64, mimeType: "audio/mpeg", byteLength,
  alignment: { chars: string[]; startMs: number[]; endMs: number[] } }
```

(Keep `output_format=mp3_44100_128`.)

### 2. Derive sentence boundaries from the char timeline

In a new helper (`buildSentenceTimings(script, alignment)`):

- Run the existing `splitSentences()` on the script.
- Walk the character stream and the sentence list in parallel, matching by collapsed-whitespace position (ElevenLabs's `characters` array tracks the input string 1:1, modulo normalization — we already pass the same `script` to TTS).
- For each sentence, `startMs = startMs[firstCharIdx]`, `endMs = endMs[lastCharIdx]`.
- Fallback: if the char stream is missing/short (older model, error), fall back to the current wpm estimate so nothing breaks.

### 3. Use real timings in `alignScriptToDiagram`

- Add an optional `alignment` field to its input (same shape as #1).
- When present, replace the `msPerWord`/cursor loop at lines 670-678 with the real `startMs`/`endMs` from `buildSentenceTimings`.
- `totalMs` becomes the last sentence's `endMs` (or audio duration if we pass it through).
- Keep the mapping logic (`reassigned`) unchanged — only timing changes.

### 4. Wire the caller

Find the component that calls `synthesizeNarration` and then `alignScriptToDiagram` (likely in `src/components/AnimatedImageCanvas.tsx` or a sibling), and pass the alignment payload through. No UI change required.

### 5. Small mapping-quality wins (cheap, additive)

While we're in `ALIGN_SYSTEM`:

- Add: *"If a sentence is the first time a label is paraphrased, reveal it there even if a later sentence repeats the word."* (Reinforces the existing "earliest sentence" rule, which the model sometimes violates on long scripts.)
- Bump `tool_choice` reasoning by trying `openai/gpt-5` as a fallback when the first call returns zero reveals — current model occasionally returns empty mappings on dense diagrams.

These are optional polish; #1–#4 are the real fix.

## Files touched

- `src/lib/flowchart/tts.functions.ts` — switch endpoint, return alignment.
- `src/lib/flowchart/ai.functions.ts` — accept alignment input, replace estimated timing, minor prompt tweak.
- Whichever component orchestrates TTS + alignment — thread the new field through.

## Verification

- Generate narration + alignment for a 6–10 sentence script.
- Confirm sentence `startMs` values match where you actually hear each sentence start in the MP3 (±100 ms), not the wpm estimate (which today drifts by 1–3 s).
- Confirm reveals visually fire on the right phrase during playback and in the exported video.

## Out of scope

- Re-recording / editing audio.
- A manual drag-to-nudge timeline UI (worth considering later, but real timestamps should make it unnecessary for most scripts).
