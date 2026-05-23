import { useEffect, useMemo, useRef, useState } from "react";
import { windowProgress } from "@/lib/flowchart/layout";
import type { ImageDiagram } from "@/lib/flowchart/image-diagram";

interface Props {
  imageDataUrl: string;
  diagram: ImageDiagram;
  loop?: boolean;
  className?: string;
  showControls?: boolean;
  animationKey?: string | number;
  speed?: number;
  onSpeedChange?: (s: number) => void;
}

const VB = 1000; // virtual viewBox width unit; height derived from aspect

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

export function AnimatedImageCanvas({
  imageDataUrl,
  diagram,
  loop = true,
  className,
  showControls = false,
  animationKey,
  speed: speedProp,
  onSpeedChange,
}: Props) {
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [bgOpacity, setBgOpacity] = useState(0.6);
  const [speedInternal, setSpeedInternal] = useState(1);
  const speed = speedProp ?? speedInternal;
  const setSpeed = (s: number) => {
    const clamped = Math.max(0.1, Math.min(4, s));
    if (onSpeedChange) onSpeedChange(clamped);
    else setSpeedInternal(clamped);
  };
  const rafRef = useRef<number>(0);
  const startRef = useRef<number>(0);

  // Load image to get real aspect ratio
  useEffect(() => {
    const img = new Image();
    img.onload = () => setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = imageDataUrl;
  }, [imageDataUrl]);

  // Compute timeline
  const timeline = useMemo(() => {
    const nodeDur = 0.45;
    const edgeDur = 0.8;
    const gap = 0.15;
    const nodeWindows = new Map<string, { start: number; end: number }>();
    const edgeWindows = new Map<string, { start: number; end: number }>();
    let cursor = 0.2;

    // Order: walk edges in input order. Reveal "from" node, then edge, then "to" node.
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
    // Any orphan nodes
    for (const n of diagram.nodes) placeNode(n.id);

    return { nodeWindows, edgeWindows, duration: Math.max(cursor, 1) };
  }, [diagram]);

  useEffect(() => {
    startRef.current = 0;
    setT(0);
    setPlaying(true);
  }, [animationKey, diagram]);

  useEffect(() => {
    if (!playing) return;
    let cancelled = false;
    function frame(now: number) {
      if (cancelled) return;
      if (!startRef.current) startRef.current = now;
      const elapsed = ((now - startRef.current) / 1000) * speed;
      const cycle = timeline.duration + 1.5;
      const cycleT = loop ? elapsed % cycle : Math.min(elapsed, timeline.duration);
      setT(Math.min(1, cycleT / timeline.duration));
      if (loop || cycleT < timeline.duration) {
        rafRef.current = requestAnimationFrame(frame);
      }
    }
    rafRef.current = requestAnimationFrame(frame);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
    };
  }, [timeline, loop, playing, speed]);

  const seconds = t * timeline.duration;
  const aspect = imgSize ? imgSize.h / imgSize.w : 0.6;
  const vbW = VB;
  const vbH = VB * aspect;
  const maskId = `reveal-${animationKey ?? "x"}`;

  return (
    <div className={className}>
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="w-full h-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <mask id={maskId}>
            <rect x={0} y={0} width={vbW} height={vbH} fill="black" />
            {diagram.nodes.map((n) => {
              const win = timeline.nodeWindows.get(n.id);
              if (!win) return null;
              const p = windowProgress(seconds, win.start, win.end);
              if (p <= 0) return null;
              const cx = (n.bbox.x + n.bbox.w / 2) * vbW;
              const cy = (n.bbox.y + n.bbox.h / 2) * vbH;
              const fullW = n.bbox.w * vbW;
              const fullH = n.bbox.h * vbH;
              // Grow from center
              const w = fullW * p;
              const h = fullH * p;
              return (
                <rect
                  key={n.id}
                  x={cx - w / 2}
                  y={cy - h / 2}
                  width={w}
                  height={h}
                  rx={Math.min(w, h) * 0.08}
                  fill="white"
                  opacity={p}
                />
              );
            })}
            {/* Also reveal a thin band along edges so the original arrow shows through */}
            {diagram.edges.map((e) => {
              const win = timeline.edgeWindows.get(e.id);
              if (!win) return null;
              const p = windowProgress(seconds, win.start, win.end);
              if (p <= 0) return null;
              const len = polylineLength(e.points, vbW, vbH);
              const d = polylineD(e.points, vbW, vbH);
              return (
                <path
                  key={`m-${e.id}`}
                  d={d}
                  fill="none"
                  stroke="white"
                  strokeWidth={Math.max(18, vbH * 0.04)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={len}
                  strokeDashoffset={len * (1 - p)}
                />
              );
            })}
          </mask>

          <marker
            id={`arr-${animationKey ?? "x"}`}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="hsl(var(--primary, 220 90% 56%))" />
          </marker>
        </defs>

        {/* Faint base so the page doesn't flash empty */}
        <rect x={0} y={0} width={vbW} height={vbH} fill="hsl(var(--muted, 0 0% 96%))" />

        {/* Original image as preserved background (faded in quickly at the start) */}
        <image
          href={imageDataUrl}
          x={0}
          y={0}
          width={vbW}
          height={vbH}
          preserveAspectRatio="xMidYMid slice"
          opacity={Math.min(1, t * 6) * bgOpacity}
        />

        {/* Original image, revealed at full opacity by the mask */}
        <image
          href={imageDataUrl}
          x={0}
          y={0}
          width={vbW}
          height={vbH}
          preserveAspectRatio="xMidYMid slice"
          mask={`url(#${maskId})`}
        />

        {/* Accent stroke traced over each arrow */}
        {diagram.edges.map((e) => {
          const win = timeline.edgeWindows.get(e.id);
          if (!win) return null;
          const p = windowProgress(seconds, win.start, win.end);
          if (p <= 0) return null;
          const len = polylineLength(e.points, vbW, vbH);
          const d = polylineD(e.points, vbW, vbH);
          const complete = p >= 0.98;
          return (
            <path
              key={`s-${e.id}`}
              d={d}
              fill="none"
              stroke="hsl(var(--primary, 220 90% 56%))"
              strokeOpacity={0.85}
              strokeWidth={Math.max(2.5, vbH * 0.006)}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={len}
              strokeDashoffset={len * (1 - p)}
              markerEnd={complete ? `url(#arr-${animationKey ?? "x"})` : undefined}
            />
          );
        })}
      </svg>

      {showControls && (
        <div className="flex flex-col gap-2 mt-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                startRef.current = 0;
                setT(0);
                setPlaying(true);
              }}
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
            <span className="ml-auto">
              {seconds.toFixed(1)}s / {timeline.duration.toFixed(1)}s
            </span>
          </div>
          <div className="flex items-center gap-3">
            <label htmlFor="bg-opacity" className="whitespace-nowrap">
              Background opacity
            </label>
            <input
              id="bg-opacity"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={bgOpacity}
              onChange={(e) => setBgOpacity(parseFloat(e.target.value))}
              className="flex-1 accent-primary h-1.5"
            />
            <span className="w-8 text-right">{(bgOpacity * 100).toFixed(0)}%</span>
          </div>
          <div className="flex items-center gap-3">
            <label htmlFor="anim-speed" className="whitespace-nowrap">
              Speed
            </label>
            <input
              id="anim-speed"
              type="range"
              min={0.25}
              max={3}
              step={0.05}
              value={speed}
              onChange={(e) => setSpeed(parseFloat(e.target.value))}
              className="flex-1 accent-primary h-1.5"
            />
            <span className="w-10 text-right">{speed.toFixed(2)}×</span>
          </div>
        </div>
      )}
    </div>
  );
}
