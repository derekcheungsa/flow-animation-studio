## Goal
Make script-aligned playback look like pre-align playback: no yellow outline around the currently-narrated nodes/edges. The mask-reveal animation (grow/fade/sweep/pop on nodes, dash-draw on edges) already conveys "this is what's being talked about right now" because each script segment reveals its own items at that moment.

## Change
In `src/components/AnimatedImageCanvas.tsx`:

1. Remove the `<g key="hl-seg-...">` block (lines ~432–482) that draws the yellow (`#facc15`) outline rectangles/paths around `activeSegment.reveal` items.
2. Remove the now-unused `activeSegmentIdx` / `activeSegment` computations (lines ~252–257).

No other behavior changes:
- Mask reveal logic stays the same in both pre-align and script-aligned modes.
- Audio sync, timeline computation, export (flushSync), and controls are untouched.
- Yellow color and glow filter become unused; the glow filter `<defs>` entry can stay (harmless) or be removed — I'll remove it for cleanliness since nothing else references it.

## Files
- `src/components/AnimatedImageCanvas.tsx` — delete the highlight overlay group, the active-segment lookup, and the now-unused `glow-*` filter def.
