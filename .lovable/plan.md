## Goal
Improve the narration playback visuals in `AnimatedImageCanvas`: keep more of the source diagram visible and add a glowing pulse highlight on whatever the current narration segment is discussing.

## Changes (all in `src/components/AnimatedImageCanvas.tsx`)

### 1. Raise default background opacity
- Change `useState(0.6)` → `useState(0.95)` for `bgOpacity` so the underlying diagram is almost fully visible at rest.
- The existing reveal mask still renders the highlighted regions at full 100% opacity on top, so the "reveal" still reads.

### 2. Add a pulsing glow highlight on the active segment's targets
When `scriptTimeline` is present and there is an `activeSegment`, render an overlay layer (above the masked image, below the arrow edges) that draws a glowing pulse around each `reveal` item of the current segment:

- For each `reveal` of `kind: "node"`: draw a rounded `<rect>` matching that node's `bbox`, no fill, with `stroke = arrowColor`, animated stroke width + opacity (CSS `@keyframes pulse-glow`) and an SVG `filter: url(#glow)` for a soft blur halo.
- For each `reveal` of `kind: "edge"`: draw a `<path>` along `e.points` with the same pulsing stroke + glow, no marker.

Implementation details:
- Add an SVG `<filter id="glow-{key}">` in `<defs>` using `feGaussianBlur` + `feMerge` for the halo.
- Add a `<style>` block (or inline keyframes in `src/styles.css`) for `@keyframes kc-pulse { 0%,100% { opacity: .55; stroke-width: X } 50% { opacity: 1; stroke-width: Y } }` applied via a className on the highlight shapes.
- Highlight only renders for items that have already been revealed (i.e. `windowProgress(seconds, win.start, win.end) >= 1`) so it doesn't fight the reveal animation.
- Stroke color uses the existing `arrowColor` token so it stays consistent with arrows.

### 3. Minor: bump the bgOpacity slider/range (if present in settings panel)
- Ensure the customize panel's bgOpacity control still functions; default just moves up.

## Non-goals
- No changes to export pipeline, audio, timeline computation, or layout.
- No changes outside `AnimatedImageCanvas.tsx` (keyframes can live inline in a `<style>` tag inside the SVG component to keep the change scoped).
