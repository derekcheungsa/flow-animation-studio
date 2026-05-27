import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { windowProgress } from "@/lib/flowchart/layout";
import { computeCameraBox } from "@/lib/flowchart/camera";
import {
  DEFAULT_STYLE,
  PRESETS,
  detectPreset,
  dimRgba,
  type HighlightPreset,
  type HighlightStyle,
} from "@/lib/flowchart/highlight-style";
import type { ImageDiagram, ScriptTimeline } from "@/lib/flowchart/image-diagram";

export interface AnimatedImageCanvasHandle {
  getSvg: () => SVGSVGElement | null;
  getDuration: () => number;
  setSeconds: (s: number) => void;
  renderFrameToCanvas: (ctx: CanvasRenderingContext2D, options: { width: number; height: number; seconds?: number; backgroundFill?: string }) => Promise<void>;
  pause: () => void;
  play: () => void;
  getExportData: () => {
    imageDataUrl: string;
    diagram: ImageDiagram;
    scriptTimeline: ScriptTimeline | null | undefined;
    naturalWidth: number;
    naturalHeight: number;
    settings: {
      revealStyle: "grow" | "fade" | "sweep" | "pop";
      revealOrder: "sequential" | "all" | "top-down" | "random";
      nodeDur: number;
      edgeDur: number;
      gap: number;
      endPause: number;
      arrowColor: string;
      arrowWidth: number;
      arrowDashed: boolean;
      bgOpacity: number;
      cinematicCamera: boolean;
      highlightStyle: HighlightStyle;
    };
  };
}

type RevealStyle = "grow" | "fade" | "sweep" | "pop";
type RevealOrder = "sequential" | "all" | "top-down" | "random";

interface RevealRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  alpha: number;
}

interface Props {
  imageDataUrl: string;
  diagram: ImageDiagram;
  loop?: boolean;
  className?: string;
  showControls?: boolean;
  animationKey?: string | number;
  speed?: number;
  onSpeedChange?: (s: number) => void;
  scriptTimeline?: ScriptTimeline | null;
  narrationAudioUrl?: string | null;
  musicUrl?: string | null;
  musicVolume?: number;
}


const VB = 1000;

function polylineLength(pts: { x: number; y: number }[], w: number, h: number) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot((pts[i].x - pts[i - 1].x) * w, (pts[i].y - pts[i - 1].y) * h);
  }
  return len;
}

function polylineD(pts: { x: number; y: number }[], w: number, h: number) {
  if (pts.length < 2) return "";
  let d = `M ${pts[0].x * w} ${pts[0].y * h}`;
  for (let i = 1; i < pts.length; i++) d += ` L ${pts[i].x * w} ${pts[i].y * h}`;
  return d;
}

// Ease for pop overshoot
function easeOutBack(p: number) {
  const c = 1.70158;
  return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
}

function getRevealRect(
  bbox: { x: number; y: number; w: number; h: number },
  progress: number,
  revealStyle: RevealStyle,
  width: number,
  height: number,
): RevealRect | null {
  if (progress <= 0) return null;

  const cx = (bbox.x + bbox.w / 2) * width;
  const cy = (bbox.y + bbox.h / 2) * height;
  const fullW = bbox.w * width;
  const fullH = bbox.h * height;
  const x0 = bbox.x * width;
  const y0 = bbox.y * height;

  let x = 0;
  let y = 0;
  let w = fullW;
  let h = fullH;
  let radius = Math.min(fullW, fullH) * 0.08;
  let alpha = 1;

  if (revealStyle === "fade") {
    x = x0;
    y = y0;
    alpha = progress;
  } else if (revealStyle === "sweep") {
    x = x0;
    y = y0;
    w = fullW * progress;
  } else if (revealStyle === "pop") {
    const scale = Math.max(0, easeOutBack(progress));
    w = fullW * scale;
    h = fullH * scale;
    x = cx - w / 2;
    y = cy - h / 2;
    radius = Math.min(Math.abs(w), Math.abs(h)) * 0.08;
    alpha = Math.min(1, progress * 2);
  } else {
    w = fullW * progress;
    h = fullH * progress;
    x = cx - w / 2;
    y = cy - h / 2;
    radius = Math.min(w, h) * 0.08;
  }

  return {
    x,
    y,
    width: Math.max(0, w),
    height: Math.max(0, h),
    radius: Math.max(0, radius),
    alpha,
  };
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), Math.max(0, Math.min(r, w / 2, h / 2)));
}

function drawPolyline(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], w: number, h: number, progress: number) {
  if (pts.length < 2 || progress <= 0) return;

  const target = polylineLength(pts, w, h) * Math.min(1, Math.max(0, progress));
  let drawn = 0;

  ctx.beginPath();
  for (let i = 1; i < pts.length; i++) {
    const a = { x: pts[i - 1].x * w, y: pts[i - 1].y * h };
    const b = { x: pts[i].x * w, y: pts[i].y * h };
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (i === 1) ctx.moveTo(a.x, a.y);

    if (drawn + segLen <= target) {
      ctx.lineTo(b.x, b.y);
      drawn += segLen;
      continue;
    }

    const remain = Math.max(0, target - drawn);
    const ratio = segLen > 0 ? remain / segLen : 0;
    ctx.lineTo(a.x + (b.x - a.x) * ratio, a.y + (b.y - a.y) * ratio);
    break;
  }
}

function drawArrowHead(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], w: number, h: number, color: string, size: number) {
  if (pts.length < 2) return;
  const b = { x: pts[pts.length - 1].x * w, y: pts[pts.length - 1].y * h };
  let a = { x: pts[pts.length - 2].x * w, y: pts[pts.length - 2].y * h };

  for (let i = pts.length - 2; i >= 0; i--) {
    const candidate = { x: pts[i].x * w, y: pts[i].y * h };
    if (Math.hypot(b.x - candidate.x, b.y - candidate.y) > 0.01) {
      a = candidate;
      break;
    }
  }

  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - size * Math.cos(ang - 0.45), b.y - size * Math.sin(ang - 0.45));
  ctx.lineTo(b.x - size * Math.cos(ang + 0.45), b.y - size * Math.sin(ang + 0.45));
  ctx.closePath();
  ctx.fill();
}

export const AnimatedImageCanvas = forwardRef<AnimatedImageCanvasHandle, Props>(function AnimatedImageCanvas({
  imageDataUrl,
  diagram,
  loop = true,
  className,
  showControls = false,
  animationKey,
  speed: speedProp,
  onSpeedChange,
  scriptTimeline,
  narrationAudioUrl,
  musicUrl,
  musicVolume = 0.5,
}, ref) {

  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [highlightStyle, setHighlightStyle] = useState<HighlightStyle>(DEFAULT_STYLE);
  const highlightPreset = detectPreset(highlightStyle);
  const updateStyle = (patch: Partial<HighlightStyle>) =>
    setHighlightStyle((s) => ({ ...s, ...patch }));
  const [speedInternal, setSpeedInternal] = useState(1);
  const speed = speedProp ?? speedInternal;
  const setSpeed = (s: number) => {
    const clamped = Math.max(0.1, Math.min(4, s));
    if (onSpeedChange) onSpeedChange(clamped);
    else setSpeedInternal(clamped);
  };

  // Animation knobs
  const [revealStyle, setRevealStyle] = useState<RevealStyle>("grow");
  const [revealOrder, setRevealOrder] = useState<RevealOrder>("sequential");
  const [nodeDur, setNodeDur] = useState(0.45);
  const [edgeDur, setEdgeDur] = useState(0.8);
  const [gap, setGap] = useState(0.15);
  const [endPause, setEndPause] = useState(1.5);
  const [arrowColor, setArrowColor] = useState("#3b82f6");
  const [arrowWidth, setArrowWidth] = useState(1); // 1 = default
  const [arrowDashed, setArrowDashed] = useState(false);
  const [cinematic, setCinematic] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const imageElRef = useRef<HTMLImageElement | null>(null);
  const imageLoadRef = useRef<Promise<HTMLImageElement> | null>(null);


  const rafRef = useRef<number>(0);
  const startRef = useRef<number>(0);
  const pausedRef = useRef<boolean>(false);
  // Wall-clock anchor for advancing the timeline past audio end (needed for
  // the cinematic camera outro that runs after the narration finishes).
  const audioOutroStartRef = useRef<number | null>(null);


  useEffect(() => {
    const img = new Image();
    imageLoadRef.current = new Promise<HTMLImageElement>((resolve, reject) => {
      img.onload = () => {
        imageElRef.current = img;
        setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
        resolve(img);
      };
      img.onerror = () => reject(new Error("Failed to load diagram image"));
    });
    img.src = imageDataUrl;
    return () => {
      if (imageElRef.current === img) imageElRef.current = null;
    };
  }, [imageDataUrl]);

  // Compute timeline based on reveal order, or from script alignment when present.
  const timeline = useMemo(() => {
    const nodeWindows = new Map<string, { start: number; end: number }>();
    const edgeWindows = new Map<string, { start: number; end: number }>();

    if (scriptTimeline && scriptTimeline.segments.length) {
      // Minimum gap between reveal starts within the same sentence. If the
      // sentence is too short to fit items at this pace they extend past the
      // segment end — better to drift a beat past the narration than to flash
      // four chips simultaneously.
      const MIN_STEP = 0.35;
      let maxEnd = scriptTimeline.totalMs / 1000;
      for (const seg of scriptTimeline.segments) {
        const start = seg.startMs / 1000;
        const end = seg.endMs / 1000;
        const items = seg.reveal;
        const natural = items.length > 1 ? (end - start) / items.length : 0;
        const step = items.length > 1 ? Math.max(natural, MIN_STEP) : 0;
        items.forEach((r, i) => {
          const s = start + step * i;
          const e = s + (r.kind === "edge" ? edgeDur : nodeDur);
          if (e > maxEnd) maxEnd = e;
          if (r.kind === "node") nodeWindows.set(r.id, { start: s, end: e });
          else edgeWindows.set(r.id, { start: s, end: e });
        });
      }
      // Outro: when the cinematic camera is on, leave time after the last
      // segment ends for the camera to tween back to the full overview
      // (~0.55s tween) and hold on it for a beat. Without cinematic the
      // camera never moved, so no extra time is needed.
      const OUTRO_DUR = 1.5;
      const finalDur = cinematic ? maxEnd + OUTRO_DUR : maxEnd;
      return { nodeWindows, edgeWindows, duration: Math.max(1, finalDur) };
    }

    if (revealOrder === "all") {
      const start = 0.2;
      const end = start + Math.max(nodeDur, edgeDur);
      for (const n of diagram.nodes) nodeWindows.set(n.id, { start, end: start + nodeDur });
      for (const e of diagram.edges) edgeWindows.set(e.id, { start, end });
      return { nodeWindows, edgeWindows, duration: end + 0.3 };
    }

    if (revealOrder === "top-down") {
      const sortedNodes = [...diagram.nodes].sort(
        (a, b) => a.bbox.y + a.bbox.h / 2 - (b.bbox.y + b.bbox.h / 2)
      );
      let cursor = 0.2;
      for (const n of sortedNodes) {
        nodeWindows.set(n.id, { start: cursor, end: cursor + nodeDur });
        cursor += nodeDur + gap;
      }
      for (const e of diagram.edges) {
        const a = nodeWindows.get(e.from)?.end ?? 0;
        const b = nodeWindows.get(e.to)?.end ?? 0;
        const start = Math.max(a, b);
        edgeWindows.set(e.id, { start, end: start + edgeDur });
        cursor = Math.max(cursor, start + edgeDur + gap);
      }
      return { nodeWindows, edgeWindows, duration: Math.max(cursor, 1) };
    }

    if (revealOrder === "random") {
      const shuffled = [...diagram.nodes].sort(() => Math.random() - 0.5);
      let cursor = 0.2;
      for (const n of shuffled) {
        nodeWindows.set(n.id, { start: cursor, end: cursor + nodeDur });
        cursor += nodeDur * 0.4 + gap;
      }
      const shuffledEdges = [...diagram.edges].sort(() => Math.random() - 0.5);
      for (const e of shuffledEdges) {
        const a = nodeWindows.get(e.from)?.end ?? 0;
        const b = nodeWindows.get(e.to)?.end ?? 0;
        const start = Math.max(a, b);
        edgeWindows.set(e.id, { start, end: start + edgeDur });
        cursor = Math.max(cursor, start + edgeDur + gap);
      }
      return { nodeWindows, edgeWindows, duration: Math.max(cursor, 1) };
    }

    // sequential (default): walk edges, reveal from→edge→to
    let cursor = 0.2;
    const revealed = new Set<string>();
    const placeNode = (id: string) => {
      if (revealed.has(id)) return;
      revealed.add(id);
      nodeWindows.set(id, { start: cursor, end: cursor + nodeDur });
      cursor += nodeDur + gap;
    };
    for (const e of diagram.edges) {
      placeNode(e.from);
      edgeWindows.set(e.id, { start: cursor, end: cursor + edgeDur });
      cursor += edgeDur + gap;
      placeNode(e.to);
    }
    for (const n of diagram.nodes) placeNode(n.id);
    return { nodeWindows, edgeWindows, duration: Math.max(cursor, 1) };
  }, [diagram, revealOrder, nodeDur, edgeDur, gap, scriptTimeline, cinematic]);


  useEffect(() => {
    startRef.current = 0;
    audioOutroStartRef.current = null;
    setT(0);
    setPlaying(true);
  }, [animationKey, diagram, revealOrder]);

  useEffect(() => {
    if (!playing) return;
    let cancelled = false;
    function frame(now: number) {
      if (cancelled || pausedRef.current) return;
      const a = audioElRef.current;
      // When narration audio is set, always drive from a.currentTime so the
      // animation stays locked to the voiceover. Use timeline.duration as the
      // divisor before loadedmetadata fires (a.duration is NaN); once metadata
      // loads the real duration is used. This prevents the clock-based fallback
      // from diverging during the first ~200ms of audio buffering.
      if (narrationAudioUrl && a) {
        const audioDur = !isNaN(a.duration) && a.duration > 0 ? a.duration : timeline.duration;
        // Map a.currentTime to t via timeline.duration (NOT audioDur) so the
        // visual is locked to wall-clock seconds — required because timeline
        // can extend past audio when the cinematic outro adds a zoom-out tail.
        // Once audio ends, advance the remaining timeline with wall clock so
        // the outro zoom-out actually plays.
        if (a.currentTime >= audioDur - 0.01) {
          if (audioOutroStartRef.current === null) audioOutroStartRef.current = now;
          const extra = (now - audioOutroStartRef.current) / 1000;
          const sec = Math.min(timeline.duration, audioDur + extra);
          setT(sec / Math.max(timeline.duration, 0.0001));
        } else {
          audioOutroStartRef.current = null;
          setT(Math.min(1, a.currentTime / Math.max(timeline.duration, 0.0001)));
        }
      } else {
        if (!startRef.current) startRef.current = now;
        const elapsed = ((now - startRef.current) / 1000) * speed;
        const cycle = timeline.duration + endPause;
        const cycleT = loop ? elapsed % cycle : Math.min(elapsed, timeline.duration);
        setT(Math.min(1, cycleT / timeline.duration));
      }
      rafRef.current = requestAnimationFrame(frame);
    }
    rafRef.current = requestAnimationFrame(frame);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
    };
  }, [timeline, loop, playing, speed, endPause, narrationAudioUrl]);

  // Narration audio sync
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (!narrationAudioUrl) {
      if (audioElRef.current) { audioElRef.current.pause(); audioElRef.current = null; }
      return;
    }
    const a = new Audio(narrationAudioUrl);
    a.preload = "auto";
    audioElRef.current = a;
    return () => { a.pause(); audioElRef.current = null; };
  }, [narrationAudioUrl]);

  const seconds = t * timeline.duration;
  useEffect(() => {
    const a = audioElRef.current;
    if (!a) return;
    a.playbackRate = Math.max(0.25, Math.min(4, speed));
    if (!playing) { a.pause(); return; }
    if (a.paused) { void a.play().catch(() => {}); }
  }, [playing, speed, narrationAudioUrl]);

  // Background music — loop, auto-duck while narrator speaks
  const musicElRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (!musicUrl) {
      if (musicElRef.current) { musicElRef.current.pause(); musicElRef.current = null; }
      return;
    }
    const m = new Audio(musicUrl);
    m.loop = true;
    m.preload = "auto";
    m.volume = 0;
    musicElRef.current = m;
    return () => { m.pause(); musicElRef.current = null; };
  }, [musicUrl]);
  useEffect(() => {
    const m = musicElRef.current;
    if (!m) return;
    if (!playing) { m.pause(); return; }
    if (m.paused) { void m.play().catch(() => {}); }
  }, [playing, musicUrl]);

  // Music volume modulated per RAF based on whether we're inside an active
  // narration segment. Ducks to 30% of master while narrator speaks, full
  // volume between sentences and during the outro tail. Smooth lerp avoids
  // pops at segment boundaries.
  useEffect(() => {
    if (!musicElRef.current) return;
    const m = musicElRef.current;
    const ms = seconds * 1000;
    const inSegment = scriptTimeline?.segments.some(
      (s) => ms >= s.startMs && ms < s.endMs,
    );
    const target = inSegment ? musicVolume * 0.3 : musicVolume;
    // Lerp by 25% per frame toward target so transitions feel natural.
    m.volume = m.volume + (target - m.volume) * 0.25;
  }, [seconds, scriptTimeline, musicVolume]);

  const aspect = imgSize ? imgSize.h / imgSize.w : 0.6;
  const vbW = VB;
  const vbH = VB * aspect;
  const camBox = useMemo(
    () =>
      cinematic
        ? computeCameraBox({
            seconds,
            segments: scriptTimeline?.segments ?? null,
            diagram,
            vbW,
            vbH,
          })
        : { x: 0, y: 0, w: vbW, h: vbH },
    [cinematic, seconds, scriptTimeline, diagram, vbW, vbH],
  );
  const dimAmount = Math.max(0, Math.min(1, highlightStyle.dimAmount));
  const clipPrefix = `clip-${animationKey ?? "x"}`;
  const arrowId = `arr-${animationKey ?? "x"}`;
  const baseStrokeW = Math.max(2.5, vbH * 0.006) * arrowWidth;

  const activeSegmentIdx = scriptTimeline
    ? scriptTimeline.segments.findIndex((s, i) => {
        const displayEnd = scriptTimeline.segments[i + 1]?.startMs ?? scriptTimeline.totalMs;
        return seconds * 1000 >= s.startMs && seconds * 1000 < displayEnd;
      })
    : -1;
  const activeSegment = activeSegmentIdx >= 0 ? scriptTimeline!.segments[activeSegmentIdx] : null;

  // MessageChannel-based yield. Unlike rAF (paused in background tabs) and
  // setTimeout (clamped to ~1s in background), MessagePort messages keep
  // firing at full speed when the tab is hidden, so exports keep progressing.
  const yieldToEventLoop = () =>
    new Promise<void>((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        resolve();
      };
      ch.port2.postMessage(0);
    });
  const waitForSvgCommit = yieldToEventLoop;

  // Keep current timeline reachable from export closures so a new upload
  // (which rebuilds the timeline) doesn't leave the export stuck on a stale
  // duration captured at handle-creation time.
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;

  const renderFrameToCanvas = async (
    ctx: CanvasRenderingContext2D,
    options: { width: number; height: number; seconds?: number; backgroundFill?: string }
  ) => {
    await imageLoadRef.current;
    const svg = svgRef.current;
    if (!svg) throw new Error("SVG not ready");

    const dur = timelineRef.current.duration;
    if (typeof options.seconds === "number") {
      const target = Math.max(0, Math.min(dur, options.seconds));
      flushSync(() => setT(target / Math.max(dur, 0.0001)));
      await waitForSvgCommit();
    }

    const scale = Math.min(options.width / vbW, options.height / vbH);
    const rawW = vbW * scale;
    const rawH = vbH * scale;
    const drawX = Math.floor((options.width - rawW) / 2);
    const drawY = Math.floor((options.height - rawH) / 2);
    const drawW = Math.ceil(rawW + ((options.width - rawW) / 2 - drawX));
    const drawH = Math.ceil(rawH + ((options.height - rawH) / 2 - drawY));

    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
    clone.setAttribute("width", String(vbW));
    clone.setAttribute("height", String(vbH));

    const serialized = new XMLSerializer().serializeToString(clone);
    const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    try {
      // Prefer createImageBitmap when available — unlike <img>.decode it runs
      // off-thread and is not deferred when the tab is in the background.
      let drew = false;
      if (typeof createImageBitmap === "function") {
        try {
          const bmp = await createImageBitmap(svgBlob);
          ctx.save();
          ctx.fillStyle = options.backgroundFill ?? "#fafafa";
          ctx.fillRect(0, 0, options.width, options.height);
          ctx.drawImage(bmp, drawX, drawY, drawW, drawH);
          ctx.restore();
          bmp.close?.();
          drew = true;
        } catch {
          // Some browsers (Safari) can't decode SVG via createImageBitmap;
          // fall through to the <img> path below.
        }
      }
      if (!drew) {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const i = new Image();
          i.onload = () => resolve(i);
          i.onerror = () => reject(new Error("Failed to rasterize SVG frame"));
          i.src = url;
        });
        ctx.save();
        ctx.fillStyle = options.backgroundFill ?? "#fafafa";
        ctx.fillRect(0, 0, options.width, options.height);
        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        ctx.restore();
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  };


  function seekToMs(ms: number) {
    if (!timeline.duration) return;
    const cycle = timeline.duration + endPause;
    const target = Math.max(0, Math.min(timeline.duration, ms / 1000));
    startRef.current = performance.now() - (target / speed) * 1000;
    setT(target / timeline.duration);
    void cycle;
  }


  useImperativeHandle(ref, () => ({
    getSvg: () => svgRef.current,
    getDuration: () => timelineRef.current.duration,
    setSeconds: (s: number) => {
      const dur = timelineRef.current.duration;
      const target = Math.max(0, Math.min(dur, s));
      flushSync(() => setT(target / Math.max(dur, 0.0001)));
    },
    renderFrameToCanvas,
    pause: () => { pausedRef.current = true; cancelAnimationFrame(rafRef.current); setPlaying(false); },
    play: () => { pausedRef.current = false; startRef.current = 0; setPlaying(true); },
    getExportData: () => ({
      imageDataUrl,
      diagram,
      scriptTimeline,
      naturalWidth: imageElRef.current?.naturalWidth ?? 1,
      naturalHeight: imageElRef.current?.naturalHeight ?? 1,
      settings: { revealStyle, revealOrder, nodeDur, edgeDur, gap, endPause, arrowColor, arrowWidth, arrowDashed, bgOpacity: highlightStyle.dimAmount, cinematicCamera: cinematic, highlightStyle },
    }),
  }), [imageDataUrl, diagram, scriptTimeline, revealStyle, revealOrder, nodeDur, edgeDur, gap, endPause, arrowColor, arrowWidth, arrowDashed, highlightStyle, cinematic]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (stageRef.current) {
        await stageRef.current.requestFullscreen();
      }
    } catch (e) {
      console.error("Fullscreen failed:", e);
    }
  };

  return (
    <div className={`${className ?? ""} flex flex-col min-h-0`}>
      <div ref={stageRef} className={isFullscreen ? "bg-background flex min-h-screen items-center justify-center p-0" : "flex-1 min-h-0 w-full"}>
      <svg
        ref={svgRef}
        viewBox={`${camBox.x} ${camBox.y} ${camBox.w} ${camBox.h}`}
        className={isFullscreen ? "max-h-screen w-auto max-w-screen h-auto" : "w-full h-full"}
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <mask id={`${clipPrefix}-dim-mask`}>
            <rect x={0} y={0} width={vbW} height={vbH} fill="white" />
            {diagram.nodes.map((n) => {
              const win = timeline.nodeWindows.get(n.id);
              if (!win) return null;
              const p = windowProgress(seconds, win.start, win.end);
              const revealRect = getRevealRect(n.bbox, p, revealStyle, vbW, vbH);
              if (!revealRect) return null;
              return (
                <rect
                  key={`hole-${n.id}`}
                  x={revealRect.x}
                  y={revealRect.y}
                  width={revealRect.width}
                  height={revealRect.height}
                  rx={revealRect.radius}
                  ry={revealRect.radius}
                  fill="black"
                  fillOpacity={revealRect.alpha}
                />
              );
            })}
          </mask>

          <marker
            id={arrowId}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill={arrowColor} />
          </marker>

          {highlightStyle.glowEnabled && (
            <filter
              id={`halo-glow-${clipPrefix}`}
              x="-50%"
              y="-50%"
              width="200%"
              height="200%"
            >
              <feGaussianBlur in="SourceAlpha" stdDeviation="6" />
              <feFlood floodColor={highlightStyle.glowColor} floodOpacity="0.7" />
              <feComposite in2="SourceAlpha" operator="in" />
              <feMerge>
                <feMergeNode />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          )}
        </defs>


        <rect x={0} y={0} width={vbW} height={vbH} fill="hsl(var(--muted, 0 0% 96%))" />

        <image
          href={imageDataUrl}
          x={0}
          y={0}
          width={vbW}
          height={vbH}
          preserveAspectRatio="xMidYMid slice"
        />

        {dimAmount > 0 && (
          <rect
            x={0}
            y={0}
            width={vbW}
            height={vbH}
            fill={dimRgba(highlightStyle)}
            mask={`url(#${clipPrefix}-dim-mask)`}
          />
        )}

        {diagram.nodes.map((n) => {
          const win = timeline.nodeWindows.get(n.id);
          if (!win) return null;
          const p = windowProgress(seconds, win.start, win.end);
          const revealRect = getRevealRect(n.bbox, p, revealStyle, vbW, vbH);
          if (!revealRect) return null;

          return (
            <g key={`halo-${n.id}`}>
              {/* colored tint fill so the highlight is visible on any
                  background; glow filter is applied here only so the
                  outline doesn't cast a heavy shadow over nearby text. */}
              <rect
                x={revealRect.x}
                y={revealRect.y}
                width={revealRect.width}
                height={revealRect.height}
                rx={revealRect.radius}
                ry={revealRect.radius}
                fill={highlightStyle.haloColor}
                fillOpacity={revealRect.alpha * 0.18}
                filter={highlightStyle.glowEnabled ? `url(#halo-glow-${clipPrefix})` : undefined}
              />
              <rect
                x={revealRect.x}
                y={revealRect.y}
                width={revealRect.width}
                height={revealRect.height}
                rx={revealRect.radius}
                ry={revealRect.radius}
                fill="none"
                stroke={highlightStyle.outlineColor}
                strokeWidth={Math.max(2, vbH * 0.005)}
                strokeOpacity={0.3 + revealRect.alpha * 0.6}
              />
            </g>
          );
        })}


        {diagram.edges.map((e) => {
          const win = timeline.edgeWindows.get(e.id);
          if (!win) return null;
          const p = windowProgress(seconds, win.start, win.end);
          if (p <= 0) return null;
          const len = polylineLength(e.points, vbW, vbH);
          const d = polylineD(e.points, vbW, vbH);
          const complete = p >= 0.98;
          const dash = arrowDashed ? `${baseStrokeW * 4} ${baseStrokeW * 3}` : `${len}`;
          return (
            <path
              key={`s-${e.id}`}
              d={d}
              fill="none"
              stroke={arrowColor}
              strokeOpacity={0.9}
              strokeWidth={baseStrokeW}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={dash}
              strokeDashoffset={arrowDashed ? 0 : len * (1 - p)}
              markerEnd={complete ? `url(#${arrowId})` : undefined}
            />
          );
        })}
      </svg>
      </div>

      {scriptTimeline && scriptTimeline.segments.length > 0 && (
        <div className="mt-3 space-y-2">
          {activeSegment && (
            <div className="px-4 py-2 rounded-lg bg-foreground/90 text-background text-sm text-center leading-snug">
              {activeSegment.text}
            </div>
          )}
          <div className="flex gap-0.5 h-1.5">
            {scriptTimeline.segments.map((s, i) => {
              const isActive = i === activeSegmentIdx;
              const isPast = seconds * 1000 >= s.endMs;
              return (
                <button
                  key={i}
                  type="button"
                  title={s.text}
                  onClick={() => seekToMs(s.startMs)}
                  style={{ flexGrow: Math.max(1, s.endMs - s.startMs) }}
                  className={`rounded-full transition-colors ${
                    isActive ? "bg-primary" : isPast ? "bg-primary/40" : "bg-border hover:bg-primary/30"
                  }`}
                />
              );
            })}
          </div>
        </div>
      )}



      {showControls && (
        <div className="flex flex-col gap-2 mt-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <button
              onClick={() => { startRef.current = 0; setT(0); setPlaying(true); }}
              className="px-2 py-1 rounded border border-border hover:bg-accent"
            >
              Restart
            </button>
            <button
              onClick={() => setPlaying((p) => !p)}
              className="px-2 py-1 rounded border border-border hover:bg-accent"
            >
              {playing ? "Pause" : "Play"}
            </button>
            <button
              onClick={() => setSettingsOpen((s) => !s)}
              className="px-2 py-1 rounded border border-border hover:bg-accent"
            >
              {settingsOpen ? "Hide settings" : "Customize"}
            </button>
            <button
              onClick={toggleFullscreen}
              className="px-2 py-1 rounded border border-border hover:bg-accent"
              title="Toggle fullscreen (useful for screen recording)"
            >
              {isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            </button>
            <span className="ml-auto">
              {seconds.toFixed(1)}s / {timeline.duration.toFixed(1)}s
            </span>
          </div>

          <div className="flex items-center gap-3">
            <label className="whitespace-nowrap w-32">Speed</label>
            <input type="range" min={0.25} max={3} step={0.05} value={speed}
              onChange={(e) => setSpeed(parseFloat(e.target.value))}
              className="flex-1 accent-primary h-1.5" />
            <span className="w-10 text-right">{speed.toFixed(2)}×</span>
          </div>
          <div className="rounded-md border border-border p-2 space-y-2">
            <div className="flex items-center gap-3">
              <label className="whitespace-nowrap w-32">Highlight preset</label>
              <select
                value={highlightPreset}
                onChange={(e) => {
                  const p = e.target.value as HighlightPreset;
                  if (p !== "custom") setHighlightStyle(PRESETS[p]);
                }}
                className="flex-1 bg-background border border-border rounded px-2 py-1"
              >
                <option value="subtle">Subtle</option>
                <option value="bold">Bold</option>
                <option value="dramatic">Dramatic</option>
                <option value="cinema">Cinema</option>
                {highlightPreset === "custom" && <option value="custom">Custom</option>}
              </select>
            </div>
            <div className="flex items-center gap-3">
              <label className="whitespace-nowrap w-32">Halo color</label>
              <input
                type="color"
                value={highlightStyle.haloColor}
                onChange={(e) => updateStyle({ haloColor: e.target.value })}
                className="h-7 w-12 rounded border border-border bg-background"
              />
              <label className="whitespace-nowrap ml-2">Outline</label>
              <input
                type="color"
                value={highlightStyle.outlineColor}
                onChange={(e) => updateStyle({ outlineColor: e.target.value })}
                className="h-7 w-12 rounded border border-border bg-background"
              />
              <span className="flex-1" />
            </div>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 w-32 cursor-pointer">
                <input
                  type="checkbox"
                  checked={highlightStyle.glowEnabled}
                  onChange={(e) => updateStyle({ glowEnabled: e.target.checked })}
                  className="accent-primary"
                />
                Glow
              </label>
              {highlightStyle.glowEnabled && (
                <input
                  type="color"
                  value={highlightStyle.glowColor}
                  onChange={(e) => updateStyle({ glowColor: e.target.value })}
                  className="h-7 w-12 rounded border border-border bg-background"
                />
              )}
              <span className="flex-1" />
            </div>
            <div className="flex items-center gap-3">
              <label className="whitespace-nowrap w-32">Dim background</label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={highlightStyle.dimAmount}
                onChange={(e) => updateStyle({ dimAmount: parseFloat(e.target.value) })}
                className="flex-1 accent-primary h-1.5"
              />
              <input
                type="color"
                value={highlightStyle.dimColor}
                onChange={(e) => updateStyle({ dimColor: e.target.value })}
                className="h-7 w-10 rounded border border-border bg-background"
                title="Dim overlay color"
              />
              <span className="w-10 text-right">{(highlightStyle.dimAmount * 100).toFixed(0)}%</span>
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer select-none" title="Pan and zoom the viewport to frame each sentence's reveals">
            <input
              type="checkbox"
              checked={cinematic}
              onChange={(e) => setCinematic(e.target.checked)}
              className="accent-primary"
            />
            <span>Cinematic camera</span>
            {!scriptTimeline && (
              <span className="text-muted-foreground text-[10px]">(needs an aligned script)</span>
            )}
          </label>

          {settingsOpen && (
            <div className="mt-2 p-3 rounded-lg border border-border bg-card grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex items-center gap-2">
                <label className="w-28">Reveal style</label>
                <select value={revealStyle} onChange={(e) => setRevealStyle(e.target.value as RevealStyle)}
                  className="flex-1 bg-background border border-border rounded px-2 py-1">
                  <option value="grow">Grow from center</option>
                  <option value="fade">Fade in</option>
                  <option value="sweep">Sweep left→right</option>
                  <option value="pop">Pop (overshoot)</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <label className="w-28">Reveal order</label>
                <select value={revealOrder} onChange={(e) => setRevealOrder(e.target.value as RevealOrder)}
                  className="flex-1 bg-background border border-border rounded px-2 py-1">
                  <option value="sequential">Sequential (follow arrows)</option>
                  <option value="all">All at once</option>
                  <option value="top-down">Top to bottom</option>
                  <option value="random">Random</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <label className="w-28">Node duration</label>
                <input type="range" min={0.1} max={2} step={0.05} value={nodeDur}
                  onChange={(e) => setNodeDur(parseFloat(e.target.value))}
                  className="flex-1 accent-primary h-1.5" />
                <span className="w-10 text-right">{nodeDur.toFixed(2)}s</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="w-28">Edge duration</label>
                <input type="range" min={0.1} max={3} step={0.05} value={edgeDur}
                  onChange={(e) => setEdgeDur(parseFloat(e.target.value))}
                  className="flex-1 accent-primary h-1.5" />
                <span className="w-10 text-right">{edgeDur.toFixed(2)}s</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="w-28">Step gap</label>
                <input type="range" min={0} max={1} step={0.05} value={gap}
                  onChange={(e) => setGap(parseFloat(e.target.value))}
                  className="flex-1 accent-primary h-1.5" />
                <span className="w-10 text-right">{gap.toFixed(2)}s</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="w-28">Loop pause</label>
                <input type="range" min={0} max={5} step={0.1} value={endPause}
                  onChange={(e) => setEndPause(parseFloat(e.target.value))}
                  className="flex-1 accent-primary h-1.5" />
                <span className="w-10 text-right">{endPause.toFixed(1)}s</span>
              </div>

              <div className="flex items-center gap-2">
                <label className="w-28">Arrow color</label>
                <input type="color" value={arrowColor}
                  onChange={(e) => setArrowColor(e.target.value)}
                  className="h-7 w-12 rounded border border-border bg-background" />
                <span className="flex-1" />
              </div>
              <div className="flex items-center gap-2">
                <label className="w-28">Arrow thickness</label>
                <input type="range" min={0.5} max={4} step={0.1} value={arrowWidth}
                  onChange={(e) => setArrowWidth(parseFloat(e.target.value))}
                  className="flex-1 accent-primary h-1.5" />
                <span className="w-10 text-right">{arrowWidth.toFixed(1)}×</span>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={arrowDashed}
                    onChange={(e) => setArrowDashed(e.target.checked)} />
                  Dashed arrows
                </label>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

