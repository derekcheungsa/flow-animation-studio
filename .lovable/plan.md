# Animate an Uploaded Diagram PNG

## Goal
Let users drop a PNG of a diagram (hand-drawn or digital) on the Create page. The app sends it to a vision model, extracts the flowchart structure (nodes + edges + labels), and animates it using the existing path-tracing renderer — same export pipeline as today.

## User flow
1. On `/create`, show an "Upload diagram" affordance next to the chat (drag-and-drop + file picker, PNG/JPG, ≤5MB).
2. Show a small thumbnail preview + "Analyzing diagram…" state.
3. Vision model returns structured flowchart JSON → canvas renders the animation immediately.
4. User can then refine via chat ("rename node 3 to Approved", "add a decision after Start") — reuses the existing `generateFlowchart` flow with `currentChart`.
5. Save/Export work unchanged.

## Technical approach

**New server function** `extractFlowchartFromImage` in `src/lib/flowchart/ai.functions.ts`:
- Input: base64 PNG/JPG (validated: mime, size ≤5MB).
- Calls Lovable AI Gateway with `google/gemini-2.5-pro` (strong vision + structured output).
- Uses the same `emit_flowchart` tool schema already defined for `generateFlowchart`, so output drops straight into the existing `Flowchart` type.
- Prompt instructs the model to identify boxes/diamonds/circles, labels, and arrow connections, infer layout direction (TB vs LR), and emit clean node ids.
- Returns `{ ok: true, chart } | { ok: false, error }` matching existing shape.

**New component** `DiagramUploader.tsx`:
- Drag/drop zone + hidden file input, uses `FileReader` → base64.
- Calls the server fn via `useServerFn`, surfaces toast errors, emits `onExtracted(chart)`.

**Wire into `create.tsx`**:
- Render `DiagramUploader` above `FlowchartChat` in the sidebar (collapsible "Upload diagram" panel).
- On extract success: `setChart(chart); setAnimKey(k => k+1); setName(chart.title ?? 'Imported diagram')`.

**No DB / storage changes** — the image is only sent to the model, not persisted. (We can add storage later if users want to keep the source.)

## Notes / limits
- Quality depends on the input: clean digital diagrams will reconstruct nearly perfectly; messy whiteboard photos may need chat refinement afterward.
- The output is a *re-drawn* animated flowchart in the app's visual style, not an animation overlaid on the original PNG. That's the right tradeoff for export quality and matches how easymotion.io works.
- 5MB cap keeps the base64 payload comfortably under serverless limits.

## Files
- `src/lib/flowchart/ai.functions.ts` — add `extractFlowchartFromImage` server fn.
- `src/components/DiagramUploader.tsx` — new.
- `src/routes/create.tsx` — mount uploader, handle extracted chart.
