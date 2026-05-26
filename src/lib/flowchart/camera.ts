// Cinematic camera — pan/zoom the viewport to frame the active sentence's
// reveals. Pure function shared by the live SVG preview and the server-side
// MP4 renderer so they stay locked in step.

import type { ImageDiagram, ScriptRevealRef, ScriptSegment } from "./image-diagram";

export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Frame {
  startSec: number;
  box: BBox;
}

function unionRevealBBox(
  reveals: ScriptRevealRef[],
  diagram: ImageDiagram,
): BBox | null {
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  let any = false;
  for (const r of reveals) {
    if (r.kind === "node") {
      const n = diagram.nodes.find((nn) => nn.id === r.id);
      if (!n) continue;
      any = true;
      if (n.bbox.x < xMin) xMin = n.bbox.x;
      if (n.bbox.y < yMin) yMin = n.bbox.y;
      if (n.bbox.x + n.bbox.w > xMax) xMax = n.bbox.x + n.bbox.w;
      if (n.bbox.y + n.bbox.h > yMax) yMax = n.bbox.y + n.bbox.h;
    } else {
      const e = diagram.edges.find((ee) => ee.id === r.id);
      if (!e) continue;
      any = true;
      for (const p of e.points) {
        if (p.x < xMin) xMin = p.x;
        if (p.y < yMin) yMin = p.y;
        if (p.x > xMax) xMax = p.x;
        if (p.y > yMax) yMax = p.y;
      }
    }
  }
  if (!any) return null;
  return { x: xMin, y: yMin, w: xMax - xMin, h: yMax - yMin };
}

function expandAndClamp(
  unitBox: BBox, // in 0..1 normalized coords
  vbW: number,
  vbH: number,
  padding: number,
  minFrac: number,
): BBox {
  // Convert to viewBox coords
  let x = unitBox.x * vbW;
  let y = unitBox.y * vbH;
  let w = unitBox.w * vbW;
  let h = unitBox.h * vbH;
  // Pad
  const padX = w * padding;
  const padY = h * padding;
  x -= padX;
  y -= padY;
  w += padX * 2;
  h += padY * 2;
  // Enforce minimum size (centered)
  const minW = vbW * minFrac;
  const minH = vbH * minFrac;
  if (w < minW) {
    const cx = x + w / 2;
    w = minW;
    x = cx - w / 2;
  }
  if (h < minH) {
    const cy = y + h / 2;
    h = minH;
    y = cy - h / 2;
  }
  // Clamp inside the viewBox
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x + w > vbW) x = vbW - w;
  if (y + h > vbH) y = vbH - h;
  if (w > vbW) {
    x = 0;
    w = vbW;
  }
  if (h > vbH) {
    y = 0;
    h = vbH;
  }
  return { x, y, w, h };
}

function easeInOutCubic(p: number): number {
  const t = Math.max(0, Math.min(1, p));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerpBox(a: BBox, b: BBox, t: number): BBox {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    w: a.w + (b.w - a.w) * t,
    h: a.h + (b.h - a.h) * t,
  };
}

export function computeCameraBox(args: {
  seconds: number;
  segments: ScriptSegment[] | null;
  diagram: ImageDiagram;
  vbW: number;
  vbH: number;
  padding?: number;
  minFrac?: number;
  tweenSecs?: number;
}): BBox {
  const {
    seconds,
    segments,
    diagram,
    vbW,
    vbH,
    padding = 0.18,
    minFrac = 0.35,
    tweenSecs = 0.55,
  } = args;
  const overview: BBox = { x: 0, y: 0, w: vbW, h: vbH };
  if (!segments || segments.length === 0) return overview;

  // Build the frame list: an overview at t=0, then a frame per segment with
  // any reveals, then an overview at the very end.
  const frames: Frame[] = [{ startSec: 0, box: overview }];
  for (const seg of segments) {
    if (!seg.reveal.length) continue;
    const unit = unionRevealBBox(seg.reveal, diagram);
    if (!unit) continue;
    const box = expandAndClamp(unit, vbW, vbH, padding, minFrac);
    frames.push({ startSec: seg.startMs / 1000, box });
  }
  // Outro: snap back to overview a beat after the last segment ends.
  const lastSeg = segments[segments.length - 1];
  if (lastSeg) {
    frames.push({ startSec: lastSeg.endMs / 1000, box: overview });
  }
  if (frames.length === 1) return overview;

  // Find the active frame at `seconds`: the latest with startSec <= seconds.
  let activeIdx = 0;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].startSec <= seconds) activeIdx = i;
    else break;
  }
  const active = frames[activeIdx];
  if (activeIdx === 0) {
    // We're in the lead-in: tween from overview (at t=0) to the FIRST real
    // frame as we approach its startSec. But active IS the overview frame here.
    // If there's a next frame, ease into it as we get close (over tweenSecs
    // before the start? — simpler: just hold overview until next frame starts).
    return active.box;
  }
  const prev = frames[activeIdx - 1];
  // Smooth transition into the active frame's start.
  const dt = seconds - active.startSec;
  if (dt < tweenSecs) {
    const p = easeInOutCubic(dt / tweenSecs);
    return lerpBox(prev.box, active.box, p);
  }
  return active.box;
}
