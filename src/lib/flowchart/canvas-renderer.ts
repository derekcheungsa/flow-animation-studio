import type { LaidOutChart } from "./types";
import { windowProgress } from "./layout";

/**
 * Renders the flowchart to a 2D canvas at progress t in [0, 1].
 * Shared semantics with the SVG live preview so live and exported video match.
 */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  laid: LaidOutChart,
  t: number,
  opts: { width: number; height: number; bg?: string; fg?: string; noShadow?: boolean }
) {
  const { width, height, bg = "#fafafa", fg = "#111", noShadow = false } = opts;
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Fit chart into canvas with padding
  const pad = 40;
  const scale = Math.min((width - pad * 2) / laid.width, (height - pad * 2) / laid.height);
  const offsetX = (width - laid.width * scale) / 2;
  const offsetY = (height - laid.height * scale) / 2;
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  const seconds = t * laid.duration;

  // Edges first (under nodes)
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const e of laid.edges) {
    const win = laid.edgeWindows.get(e.id);
    if (!win) continue;
    const p = windowProgress(seconds, win.start, win.end);
    if (p <= 0) continue;

    ctx.strokeStyle = "#bbb";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let drawn = 0;
    const target = e.length * p;
    for (let i = 1; i < e.points.length; i++) {
      const a = e.points[i - 1];
      const b = e.points[i];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (drawn + segLen <= target) {
        if (i === 1) ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        drawn += segLen;
      } else {
        const remain = target - drawn;
        const ratio = remain / segLen;
        const x = a.x + (b.x - a.x) * ratio;
        const y = a.y + (b.y - a.y) * ratio;
        if (i === 1) ctx.moveTo(a.x, a.y);
        ctx.lineTo(x, y);
        break;
      }
    }
    ctx.stroke();

    // arrowhead when complete
    if (p >= 0.98 && e.points.length >= 2) {
      const b = e.points[e.points.length - 1];
      const a = e.points[e.points.length - 2];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const ah = 6;
      ctx.fillStyle = "#888";
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - ah * Math.cos(ang - 0.4), b.y - ah * Math.sin(ang - 0.4));
      ctx.lineTo(b.x - ah * Math.cos(ang + 0.4), b.y - ah * Math.sin(ang + 0.4));
      ctx.closePath();
      ctx.fill();
    }
  }

  // Nodes
  ctx.font = "600 13px Inter, system-ui, sans-serif";
  for (const n of laid.nodes) {
    const win = laid.nodeWindows.get(n.id);
    if (!win) continue;
    const p = windowProgress(seconds, win.start, win.end);
    if (p <= 0) continue;

    const s = 0.95 + p * 0.05;
    const cx = n.x + n.w / 2;
    const cy = n.y + n.h / 2;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.translate(-n.w / 2, -n.h / 2);

    const r = 8;
    const isDecision = n.shape === "diamond";
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#e5e5e5";
    ctx.lineWidth = 1;
    // shadow (skipped during export — too expensive at high resolution)
    if (!noShadow) {
      ctx.shadowColor = "rgba(0,0,0,0.05)";
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
    }

    if (isDecision) {
      const mx = n.w / 2, my = n.h / 2;
      ctx.beginPath();
      ctx.moveTo(mx, 0);
      ctx.lineTo(n.w, my);
      ctx.lineTo(mx, n.h);
      ctx.lineTo(0, my);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.roundRect(0, 0, n.w, n.h, r);
      ctx.fill();
      ctx.stroke();
    }

    ctx.shadowColor = "transparent";
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (n.kind) {
      ctx.fillStyle = "#999";
      ctx.font = "500 9px Inter, system-ui, sans-serif";
      ctx.fillText(n.kind.toUpperCase(), n.w / 2, n.h / 2 - 10);
      ctx.fillStyle = fg;
      ctx.font = "600 13px Inter, system-ui, sans-serif";
      ctx.fillText(n.label, n.w / 2, n.h / 2 + 8);
    } else {
      ctx.fillText(n.label, n.w / 2, n.h / 2);
    }

    ctx.restore();
  }

  ctx.restore();
}
