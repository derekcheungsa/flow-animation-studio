## Goal

Make image-diagram video export continue running at full speed when the browser tab is backgrounded or unfocused.

## Root cause

`ImageDiagramExport.tsx` paces its frame loop with `requestAnimationFrame`:

```ts
await new Promise((r) => requestAnimationFrame(() => r(null)));
```

Browsers throttle `requestAnimationFrame` to ~1 Hz (or pause it) in background tabs, so the export crawls or appears to hang when the user switches away.

We don't actually need a paint cycle here — we serialize the SVG to a string with `XMLSerializer` and rasterize it via an offscreen `<img>`. That path doesn't depend on the live SVG being painted to the screen; it only needs the SVG attributes to be updated, which `handle.setSeconds()` does synchronously.

## Change

### `src/components/ImageDiagramExport.tsx`

Replace the rAF yield with a microtask/macrotask yield that isn't throttled in background tabs:

```ts
// before
await new Promise((r) => requestAnimationFrame(() => r(null)));

// after
await new Promise((r) => setTimeout(r, 0));
```

`setTimeout(0)` is clamped to ~4ms in background tabs but keeps firing — it does not get throttled to 1 Hz the way rAF does. That's plenty for our purposes since each frame already spends most of its time in `svgToImage` (Blob URL + image decode) and `encoder.encode`.

No other changes. Hold-frame logic, WebCodecs path, WebM fallback, progress UI, and aspect-ratio selector stay as-is.

## Out of scope

- No Web Worker / OffscreenCanvas refactor.
- No silent-audio keepalive trick (not needed for option 1; revisit if browsers ever throttle `setTimeout` more aggressively).
- No change to `AnimatedImageCanvas` or `FlowchartExport`.

## Expected result

Users can start an export, switch tabs or minimize the window, and the export completes in roughly the same time as a focused tab.
