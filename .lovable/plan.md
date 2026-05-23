## Fix
Remove the fade-in on the background image in `AnimatedImageCanvas.tsx`.

Currently the full image opacity is driven by `Math.min(1, t * 6) * bgOpacity`, which starts at 0 when t=0 and ramps up. This makes the image appear blacked out at the start and then fade in.

Change to `opacity={bgOpacity}` so the image is immediately visible at the chosen opacity level (default 0.95). The masked reveal layer already handles showing highlighted regions at 100% on top.

## Files
- `src/components/AnimatedImageCanvas.tsx` — line 427