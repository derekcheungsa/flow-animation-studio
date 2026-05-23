## Goal

After a user uploads a PNG/JPG diagram, animate the **original image** (not a re-drawn block diagram) by progressively revealing each detected shape and tracing each arrow over the image in sequence.

## Approach

1. **Extend vision extraction to return coordinates.** Update `extractFlowchartFromImage` in `src/lib/flowchart/ai.functions.ts`:
   - Add a separate tool `emit_image_diagram` whose schema returns, in normalized [0..1] image coordinates:
     - `imageWidth`, `imageHeight` (the model's perceived dims, used only as a hint)
     - `nodes[]`: `{ id, label?, bbox: {x,y,w,h}, shape: "rect"|"diamond"|"ellipse" }`
     - `edges[]`: `{ id, from, to, points: [{x,y}, ...] }` (polyline traced along the arrow, last point at arrowhead tip)
   - New `VISION_SYSTEM` prompt instructs the model to return geometry over the image, not abstract block structure.
   - Validate with a zod schema, clamp coords to [0,1], require ≥2 points per edge.
   - Return `{ ok, imageDataUrl, diagram }` — the original data URL travels with the result so the canvas can render it.

2. **New type + component `AnimatedImageCanvas.tsx`.** Replaces `FlowchartCanvas` for image-derived results:
   - Renders an SVG sized to the image's natural aspect ratio with `<image href={imageDataUrl} />` as the base layer.
   - Above the image, an SVG `<mask>` starts fully black (image hidden) and reveals each node's bbox region in sequence (animated white rect with a short fade-in window per node, using the same `windowProgress` timing helper from `layout.ts`).
   - Arrows: for each edge, build a path from `points`, animate `stroke-dashoffset` from full length to 0 in its time window, drawn directly on top of the image with a subtle accent color and arrowhead marker. The underlying arrow in the image becomes visible at the same time because its node endpoints' bboxes are unmasked.
   - Loops with a small end-hold, same as `FlowchartCanvas`. Includes the same Restart/Pause controls when `showControls`.

3. **Wire into `create.tsx`:**
   - Add state `imageResult: { imageDataUrl, diagram } | null`.
   - `DiagramUploader`'s `onExtracted` now receives the full result (not a `Flowchart`): set `imageResult`, clear `chart`, bump `animKey`, set name to "Imported diagram".
   - In the preview area: if `imageResult` is set, render `<AnimatedImageCanvas …/>`; else if `chart` is set, render existing `<FlowchartCanvas …/>`.
   - Chat-driven refinement (`runGenerate`) still produces a `Flowchart` and clears `imageResult`. Save/export are disabled for image-mode in this iteration (out of scope).

4. **Update `DiagramUploader.tsx`:** change `onExtracted` prop signature to `(result: { imageDataUrl: string; diagram: ImageDiagram }) => void`, call the updated server fn, surface errors via toast as today.

## Out of scope

- Saving image-mode animations to projects, PNG/MP4 export of image-mode, and chat refinement of the image-mode geometry. The existing flowchart path keeps all of those.

## Files

- edit `src/lib/flowchart/ai.functions.ts` — add `ImageDiagram` schema, `extractFlowchartFromImage` returns geometry + data URL.
- add `src/lib/flowchart/image-diagram.ts` — shared `ImageDiagram` type + timing helpers.
- add `src/components/AnimatedImageCanvas.tsx` — image + mask reveal + arrow tracing.
- edit `src/components/DiagramUploader.tsx` — updated callback shape.
- edit `src/routes/create.tsx` — render `AnimatedImageCanvas` when an image was uploaded.