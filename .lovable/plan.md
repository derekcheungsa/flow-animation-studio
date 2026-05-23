## Goal

Let you paste the YouTube script that goes with the diagram, and have the animation follow the script — each node/arrow reveals when its corresponding sentence is spoken, in the order the script mentions it.

## How it will work

1. **Script panel.** Add a "Narration script" textarea above the chat sidebar (collapsible, persists per project). One paragraph or many — line breaks are treated as natural pauses.

2. **AI alignment step.** When a script is present and a diagram is loaded, a new server function `alignScriptToDiagram` sends the script + the list of node ids/labels + edge ids (from→to) to Lovable AI (Gemini 3 Flash). The model returns a timeline:

   ```
   segments: [
     { text: "First, the user signs up...", startMs, endMs,
       reveal: [{ kind: "node", id: "n1" }] },
     { text: "...which triggers a verification email.",
       reveal: [{ kind: "edge", id: "e1" }, { kind: "node", id: "n2" }] },
     ...
   ]
   ```

   Timing is estimated from word count at a configurable words-per-minute (default 160 wpm). No audio file required in this iteration.

3. **Canvas uses script timeline when present.** `AnimatedImageCanvas` gets a new optional `scriptTimeline` prop. When set, it overrides the current `revealOrder` logic: each node/edge window is taken straight from the script segment that reveals it (with a small fade-in `nodeDur`/`edgeDur` inside the segment). When absent, current behavior is unchanged.

4. **Live caption + scrubber.** Below the canvas, show the currently-spoken sentence as a subtitle, and a thin progress bar broken into segments so you can see which sentence is playing. Clicking a segment jumps to it.

5. **Re-align trigger.** Buttons: "Align to script" (runs alignment), "Clear script" (reverts to current timing). Editing the script marks the alignment stale and shows a re-align prompt.

## Out of scope (for this iteration)

- Uploading actual narration audio / TTS playback / lip-syncing to a real audio file. Easy follow-up once the timeline exists.
- Saving the script with the project to Supabase.
- Per-word highlighting.

## Files

- edit `src/lib/flowchart/image-diagram.ts` — add `ScriptSegment` / `ScriptTimeline` types.
- edit `src/lib/flowchart/ai.functions.ts` — add `alignScriptToDiagram` server fn (tool-calling for structured output).
- add `src/components/ScriptPanel.tsx` — textarea + wpm + Align/Clear buttons, caption strip.
- edit `src/components/AnimatedImageCanvas.tsx` — accept `scriptTimeline`, use it to build `nodeWindows`/`edgeWindows` and total duration; render caption + segment scrubber.
- edit `src/routes/create.tsx` — hold `script`, `scriptTimeline` state; mount `ScriptPanel`; pass timeline to canvas.

## Open question

Do you also want a way to **upload an MP3 of your narration** and have the animation play in sync with the audio (with real timestamps), or is text-only with estimated timing enough for now?
