## Goal

Stop fading the entire image. Render the base image at full (or near-full) brightness, and apply a dark/dim overlay only OUTSIDE the currently-revealed node regions. The active regions stay crisp and bright; everything else is darkened so highlights still pop.

## Approach (spotlight mask)

For both the live SVG preview and the canvas export in `src/components/AnimatedImageCanvas.tsx`:

1. **Draw base image at full opacity** (replace the `bgOpacity * 0.4` dimming).
2. **Overlay a dark rectangle** covering the whole image at an adjustable opacity (the "dim" level — driven by the existing `bgOpacity` slider, repurposed as "dim outside highlights").
3. **Cut holes in the overlay** for each currently-active node's reveal shape (same rect/clip geometry already computed for the highlight reveal). Reveal progress `p` controls hole size, matching the existing reveal-style animations (grow/fade/sweep/pop).

### SVG implementation
- Use a `<mask>` where the full image area is white (visible dim) and each active node rect is black (hole). Apply that mask to a dark `<rect>` overlay drawn above the base image.
- Remove the per-node duplicated `<image>` highlight layers — no longer needed, since the base image is already full-brightness underneath the holes.

### Canvas (export) implementation
- Draw base image at `globalAlpha = 1`.
- Draw a dark fill rect over the full image area using `globalCompositeOperation = "source-over"`, then punch holes by drawing the node reveal shapes with `globalCompositeOperation = "destination-out"`.
- Then draw edges/arrows on top as today.

### UI control
- Rename the "Background opacity" slider to "Dim outside highlights" (0 = no dimming, 1 = fully black outside). Default ~0.55. Keep the same state variable to avoid churn.

## Files

- `src/components/AnimatedImageCanvas.tsx` — both the SVG render block and `renderFrameToCanvas` updated; slider label changed.

## Out of scope

- No changes to `ImageDiagramExport.tsx`, timeline logic, edges, narration, or audio sync.
