import { useEffect, useMemo, useRef, useState } from "react";
import { layoutChart, windowProgress } from "@/lib/flowchart/layout";
import type { Flowchart } from "@/lib/flowchart/types";

interface Props {
  chart: Flowchart;
  loop?: boolean;
  className?: string;
  showControls?: boolean;
  /** key to restart animation when changed */
  animationKey?: string | number;
}

export function FlowchartCanvas({ chart, loop = true, className, showControls = false, animationKey }: Props) {
  const laid = useMemo(() => layoutChart(chart), [chart]);
  const [t, setT] = useState(0); // 0..1 progress over duration
  const [playing, setPlaying] = useState(true);
  const rafRef = useRef<number>(0);
  const startRef = useRef<number>(0);

  useEffect(() => {
    startRef.current = 0;
    setT(0);
    setPlaying(true);
  }, [animationKey]);

  useEffect(() => {
    if (!playing) return;
    let cancelled = false;
    function frame(now: number) {
      if (cancelled) return;
      if (!startRef.current) startRef.current = now;
      const elapsed = (now - startRef.current) / 1000;
      const totalCycle = laid.duration + 1.5; // hold at end
      const cycleT = loop ? (elapsed % totalCycle) : Math.min(elapsed, laid.duration);
      const progress = Math.min(1, cycleT / laid.duration);
      setT(progress);
      if (loop || cycleT < laid.duration) {
        rafRef.current = requestAnimationFrame(frame);
      }
    }
    rafRef.current = requestAnimationFrame(frame);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
    };
  }, [laid, loop, playing]);

  const seconds = t * laid.duration;
  const viewBox = `0 0 ${laid.width} ${laid.height}`;

  return (
    <div className={className}>
      <svg viewBox={viewBox} className="w-full h-full" preserveAspectRatio="xMidYMid meet">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#888" />
          </marker>
        </defs>

        {/* Edges */}
        {laid.edges.map((e) => {
          const win = laid.edgeWindows.get(e.id)!;
          const p = windowProgress(seconds, win.start, win.end);
          if (p <= 0) return null;
          const dash = e.length;
          const offset = dash * (1 - p);
          const complete = p >= 0.98;
          return (
            <g key={e.id}>
              <path
                d={e.pathD}
                fill="none"
                stroke="#bbb"
                strokeWidth={1.5}
                strokeDasharray={dash}
                strokeDashoffset={offset}
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd={complete ? "url(#arrow)" : undefined}
              />
              {e.label && complete && (
                <text
                  x={e.points[Math.floor(e.points.length / 2)]?.x}
                  y={e.points[Math.floor(e.points.length / 2)]?.y - 6}
                  fontSize={10}
                  fill="#888"
                  textAnchor="middle"
                >
                  {e.label}
                </text>
              )}
            </g>
          );
        })}

        {/* Nodes */}
        {laid.nodes.map((n) => {
          const win = laid.nodeWindows.get(n.id)!;
          const p = windowProgress(seconds, win.start, win.end);
          if (p <= 0) return null;
          const scale = 0.95 + p * 0.05;
          const cx = n.x + n.w / 2;
          const cy = n.y + n.h / 2;
          const isDecision = n.shape === "diamond";
          return (
            <g
              key={n.id}
              opacity={p}
              transform={`translate(${cx} ${cy}) scale(${scale}) translate(${-n.w / 2} ${-n.h / 2})`}
            >
              {isDecision ? (
                <polygon
                  points={`${n.w / 2},0 ${n.w},${n.h / 2} ${n.w / 2},${n.h} 0,${n.h / 2}`}
                  fill="#fff"
                  stroke="#e5e5e5"
                />
              ) : (
                <rect
                  width={n.w}
                  height={n.h}
                  rx={8}
                  fill="#fff"
                  stroke="#e5e5e5"
                  style={{ filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.05))" }}
                />
              )}
              {n.kind ? (
                <>
                  <text x={n.w / 2} y={n.h / 2 - 8} fontSize={9} fontWeight={500} fill="#999" textAnchor="middle" style={{ letterSpacing: 0.5 }}>
                    {n.kind.toUpperCase()}
                  </text>
                  <text x={n.w / 2} y={n.h / 2 + 12} fontSize={13} fontWeight={600} fill="#111" textAnchor="middle">
                    {n.label}
                  </text>
                </>
              ) : (
                <text x={n.w / 2} y={n.h / 2 + 4} fontSize={13} fontWeight={600} fill="#111" textAnchor="middle">
                  {n.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {showControls && (
        <div className="flex items-center gap-2 mt-3 text-xs text-muted-foreground">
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
          <span className="ml-auto">{(seconds).toFixed(1)}s / {laid.duration.toFixed(1)}s</span>
        </div>
      )}
    </div>
  );
}
