import { createCanvas, loadImage } from "@napi-rs/canvas";
import { spawn } from "node:child_process";
import { writeFile, readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowProgress } from "./layout";
import type { ImageDiagram, ScriptTimeline } from "./image-diagram";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AnimationSettings {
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
}

export interface ImageExportRequest {
  imageDataUrl: string;
  diagram: ImageDiagram;
  scriptTimeline?: ScriptTimeline | null;
  settings: AnimationSettings;
  audioBase64?: string | null;
  audioDurationMs?: number | null;
  width: number;
  height: number;
  fps: number;
  holdMs: number;
}

// ─── Geometry helpers (ported from AnimatedImageCanvas) ───────────────────────

const VB = 1000;

function easeOutBack(p: number) {
  const c = 1.70158;
  return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
}

interface RevealRect { x: number; y: number; width: number; height: number; radius: number; alpha: number; }

function getRevealRect(
  bbox: { x: number; y: number; w: number; h: number },
  progress: number,
  revealStyle: AnimationSettings["revealStyle"],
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
  let x = 0, y = 0, w = fullW, h = fullH;
  let radius = Math.min(fullW, fullH) * 0.08;
  let alpha = 1;
  if (revealStyle === "fade") { x = x0; y = y0; alpha = progress; }
  else if (revealStyle === "sweep") { x = x0; y = y0; w = fullW * progress; }
  else if (revealStyle === "pop") {
    const scale = Math.max(0, easeOutBack(progress));
    w = fullW * scale; h = fullH * scale;
    x = cx - w / 2; y = cy - h / 2;
    radius = Math.min(Math.abs(w), Math.abs(h)) * 0.08;
    alpha = Math.min(1, progress * 2);
  } else {
    w = fullW * progress; h = fullH * progress;
    x = cx - w / 2; y = cy - h / 2;
    radius = Math.min(w, h) * 0.08;
  }
  return { x, y, width: Math.max(0, w), height: Math.max(0, h), radius: Math.max(0, radius), alpha };
}

function polylineLength(pts: { x: number; y: number }[], w: number, h: number) {
  let len = 0;
  for (let i = 1; i < pts.length; i++)
    len += Math.hypot((pts[i].x - pts[i - 1].x) * w, (pts[i].y - pts[i - 1].y) * h);
  return len;
}

function drawPolyline(
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number }[],
  w: number, h: number, progress: number,
) {
  if (pts.length < 2 || progress <= 0) return;
  const target = polylineLength(pts, w, h) * Math.min(1, Math.max(0, progress));
  let drawn = 0;
  ctx.beginPath();
  for (let i = 1; i < pts.length; i++) {
    const a = { x: pts[i - 1].x * w, y: pts[i - 1].y * h };
    const b = { x: pts[i].x * w, y: pts[i].y * h };
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (i === 1) ctx.moveTo(a.x, a.y);
    if (drawn + segLen <= target) { ctx.lineTo(b.x, b.y); drawn += segLen; continue; }
    const remain = Math.max(0, target - drawn);
    const ratio = segLen > 0 ? remain / segLen : 0;
    ctx.lineTo(a.x + (b.x - a.x) * ratio, a.y + (b.y - a.y) * ratio);
    break;
  }
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  pts: { x: number; y: number }[],
  w: number, h: number, color: string, size: number,
) {
  if (pts.length < 2) return;
  const b = { x: pts[pts.length - 1].x * w, y: pts[pts.length - 1].y * h };
  let a = { x: pts[pts.length - 2].x * w, y: pts[pts.length - 2].y * h };
  for (let i = pts.length - 2; i >= 0; i--) {
    const c = { x: pts[i].x * w, y: pts[i].y * h };
    if (Math.hypot(b.x - c.x, b.y - c.y) > 0.01) { a = c; break; }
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

// ─── Timeline computation (ported from AnimatedImageCanvas useMemo) ───────────

function computeTimeline(
  diagram: ImageDiagram,
  scriptTimeline: ScriptTimeline | null | undefined,
  s: AnimationSettings,
) {
  const { nodeDur, edgeDur, gap } = s;
  const nodeWindows = new Map<string, { start: number; end: number }>();
  const edgeWindows = new Map<string, { start: number; end: number }>();

  if (scriptTimeline?.segments.length) {
    for (const seg of scriptTimeline.segments) {
      const start = seg.startMs / 1000;
      const end = seg.endMs / 1000;
      const items = seg.reveal;
      const step = items.length > 1 ? (end - start) / items.length : 0;
      items.forEach((r, i) => {
        const ws = start + step * i;
        const we = Math.min(end, ws + (r.kind === "edge" ? edgeDur : nodeDur));
        if (r.kind === "node") nodeWindows.set(r.id, { start: ws, end: we });
        else edgeWindows.set(r.id, { start: ws, end: we });
      });
    }
    return { nodeWindows, edgeWindows, duration: Math.max(1, scriptTimeline.totalMs / 1000) };
  }

  if (s.revealOrder === "all") {
    const start = 0.2;
    const end = start + Math.max(nodeDur, edgeDur);
    for (const n of diagram.nodes) nodeWindows.set(n.id, { start, end: start + nodeDur });
    for (const e of diagram.edges) edgeWindows.set(e.id, { start, end });
    return { nodeWindows, edgeWindows, duration: end + 0.3 };
  }

  if (s.revealOrder === "top-down") {
    const sorted = [...diagram.nodes].sort((a, b) => a.bbox.y + a.bbox.h / 2 - (b.bbox.y + b.bbox.h / 2));
    let cursor = 0.2;
    for (const n of sorted) { nodeWindows.set(n.id, { start: cursor, end: cursor + nodeDur }); cursor += nodeDur + gap; }
    for (const e of diagram.edges) {
      const a = nodeWindows.get(e.from)?.end ?? 0;
      const b = nodeWindows.get(e.to)?.end ?? 0;
      const start = Math.max(a, b);
      edgeWindows.set(e.id, { start, end: start + edgeDur });
      cursor = Math.max(cursor, start + edgeDur + gap);
    }
    return { nodeWindows, edgeWindows, duration: Math.max(cursor, 1) };
  }

  if (s.revealOrder === "random") {
    const shuffled = [...diagram.nodes].sort(() => Math.random() - 0.5);
    let cursor = 0.2;
    for (const n of shuffled) { nodeWindows.set(n.id, { start: cursor, end: cursor + nodeDur }); cursor += nodeDur * 0.4 + gap; }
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

  // sequential (default)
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
}

// ─── Frame renderer ───────────────────────────────────────────────────────────

function renderFrame(
  ctx: CanvasRenderingContext2D,
  img: { width: number; height: number; draw: (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void },
  diagram: ImageDiagram,
  nodeWindows: Map<string, { start: number; end: number }>,
  edgeWindows: Map<string, { start: number; end: number }>,
  settings: AnimationSettings,
  scriptTimeline: ScriptTimeline | null | undefined,
  seconds: number,
  outW: number,
  outH: number,
) {
  const aspect = img.height / img.width;
  const vbW = VB;
  const vbH = VB * aspect;

  const scale = Math.min(outW / vbW, outH / vbH);
  const renderW = vbW * scale;
  const renderH = vbH * scale;
  const offX = (outW - renderW) / 2;
  const offY = (outH - renderH) / 2;

  // Background
  ctx.fillStyle = "#f5f5f5";
  ctx.fillRect(0, 0, outW, outH);

  // Base image (fill VB area)
  img.draw(ctx, offX, offY, renderW, renderH);

  // Dim overlay with reveal holes
  const dimAmount = Math.max(0, Math.min(1, settings.bgOpacity));
  if (dimAmount > 0) {
    const dimCanvas = createCanvas(outW, outH);
    const dimCtx = dimCanvas.getContext("2d") as unknown as CanvasRenderingContext2D;
    dimCtx.fillStyle = `rgba(0,0,0,${dimAmount})`;
    dimCtx.fillRect(0, 0, outW, outH);

    dimCtx.globalCompositeOperation = "destination-out";
    for (const n of diagram.nodes) {
      const win = nodeWindows.get(n.id);
      if (!win) continue;
      const p = windowProgress(seconds, win.start, win.end);
      const rr = getRevealRect(n.bbox, p, settings.revealStyle, vbW, vbH);
      if (!rr) continue;
      const rx = offX + rr.x * scale;
      const ry = offY + rr.y * scale;
      const rw = rr.width * scale;
      const rh = rr.height * scale;
      dimCtx.globalAlpha = rr.alpha;
      dimCtx.beginPath();
      dimCtx.roundRect(rx, ry, Math.max(0, rw), Math.max(0, rh), rr.radius * scale);
      dimCtx.fill();
      dimCtx.globalAlpha = 1;
    }

    (ctx as unknown as { drawImage: (c: unknown, x: number, y: number) => void }).drawImage(dimCanvas, 0, 0);
  }

  // Halo borders around revealed nodes
  const haloStrokeW = Math.max(2, vbH * 0.004) * scale;
  for (const n of diagram.nodes) {
    const win = nodeWindows.get(n.id);
    if (!win) continue;
    const p = windowProgress(seconds, win.start, win.end);
    const rr = getRevealRect(n.bbox, p, settings.revealStyle, vbW, vbH);
    if (!rr) continue;
    const rx = offX + rr.x * scale;
    const ry = offY + rr.y * scale;
    const rw = rr.width * scale;
    const rh = rr.height * scale;
    ctx.save();
    ctx.globalAlpha = 0.15 + rr.alpha * 0.5;
    ctx.strokeStyle = "white";
    ctx.lineWidth = haloStrokeW;
    ctx.beginPath();
    ctx.roundRect(rx, ry, Math.max(0, rw), Math.max(0, rh), rr.radius * scale);
    ctx.stroke();
    ctx.restore();
  }

  // Edge paths
  const baseStrokeW = Math.max(2.5, vbH * 0.006) * settings.arrowWidth * scale;
  for (const e of diagram.edges) {
    const win = edgeWindows.get(e.id);
    if (!win) continue;
    const p = windowProgress(seconds, win.start, win.end);
    if (p <= 0) continue;

    // Scale points to canvas space
    const scaledPts = e.points.map((pt) => ({
      x: (offX + pt.x * vbW * scale) / (outW),
      y: (offY + pt.y * vbH * scale) / (outH),
    }));

    ctx.save();
    ctx.strokeStyle = settings.arrowColor;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = baseStrokeW;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    drawPolyline(ctx, scaledPts, outW, outH, p);
    ctx.stroke();

    if (p >= 0.98) {
      drawArrowHead(ctx, scaledPts, outW, outH, settings.arrowColor, baseStrokeW * 3);
    }
    ctx.restore();
  }

  // Text overlay for active script segment
  if (scriptTimeline?.segments.length) {
    const ms = seconds * 1000;
    const seg = scriptTimeline.segments.find((s) => ms >= s.startMs && ms < s.endMs);
    if (seg) {
      const fontSize = Math.max(14, outH * 0.022);
      const padding = fontSize * 0.8;
      ctx.save();
      ctx.font = `${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const maxW = outW - padding * 4;
      // Simple word wrap
      const words = seg.text.split(" ");
      const lines: string[] = [];
      let line = "";
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; }
        else line = test;
      }
      if (line) lines.push(line);

      const lineH = fontSize * 1.4;
      const boxH = lines.length * lineH + padding * 2;
      const boxY = outH - boxH - padding;

      ctx.fillStyle = "rgba(0,0,0,0.82)";
      ctx.beginPath();
      ctx.roundRect(padding, boxY, outW - padding * 2, boxH, fontSize * 0.4);
      ctx.fill();

      ctx.fillStyle = "white";
      lines.forEach((l, i) => {
        ctx.fillText(l, outW / 2, boxY + padding + lineH * 0.5 + i * lineH, maxW);
      });
      ctx.restore();
    }
  }
}

// ─── FFmpeg helpers ───────────────────────────────────────────────────────────

async function encodeVideo(
  frames: () => AsyncGenerator<Buffer>,
  width: number, height: number, fps: number,
): Promise<Buffer> {
  const ff = spawn("ffmpeg", [
    "-f", "rawvideo", "-pixel_format", "rgba",
    "-video_size", `${width}x${height}`,
    "-framerate", String(fps),
    "-i", "pipe:0",
    "-c:v", "libx264", "-pix_fmt", "yuv420p",
    "-preset", "fast", "-crf", "23",
    "-movflags", "frag_keyframe+empty_moov",
    "-f", "mp4", "pipe:1",
  ]);

  const outChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  ff.stdout.on("data", (c: Buffer) => outChunks.push(c));
  ff.stderr.on("data", (c: Buffer) => stderrChunks.push(c));
  ff.stdin.on("error", () => {}); // suppress EPIPE when ffmpeg exits early

  const done = new Promise<Buffer>((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString().slice(-500);
        reject(new Error(`ffmpeg exited ${code}: ${stderr}`));
      } else {
        resolve(Buffer.concat(outChunks));
      }
    });
  });

  // Write frames with backpressure to avoid OOM
  for await (const frame of frames()) {
    const ok = ff.stdin.write(frame);
    if (!ok) await new Promise<void>((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  return done;
}

async function muxAudio(videoBuffer: Buffer, audioBuffer: Buffer): Promise<Buffer> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const tmp = tmpdir();
  const vPath = join(tmp, `v-${id}.mp4`);
  const aPath = join(tmp, `a-${id}.mp3`);
  const oPath = join(tmp, `o-${id}.mp4`);

  await Promise.all([writeFile(vPath, videoBuffer), writeFile(aPath, audioBuffer)]);

  await new Promise<void>((resolve, reject) => {
    const ff = spawn("ffmpeg", [
      "-i", vPath, "-i", aPath,
      "-map", "0:v:0", "-map", "1:a:0",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
      "-shortest", "-y", oPath,
    ]);
    ff.stderr.on("data", () => {});
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`mux ffmpeg exited ${code}`))));
  });

  const result = await readFile(oPath);
  await Promise.allSettled([unlink(vPath), unlink(aPath), unlink(oPath)]);
  return result;
}

// ─── Main export entry point ──────────────────────────────────────────────────

export async function renderImageVideoToBuffer(req: ImageExportRequest): Promise<Buffer> {
  const { imageDataUrl, diagram, scriptTimeline, settings, audioBase64, width, height, fps, holdMs } = req;

  // Decode image
  const base64Data = imageDataUrl.split(",")[1] ?? imageDataUrl;
  const imgBuffer = Buffer.from(base64Data, "base64");
  const nativeImg = await loadImage(imgBuffer);

  const imgProxy = {
    width: nativeImg.width,
    height: nativeImg.height,
    draw: (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
      (c as unknown as { drawImage: (img: unknown, x: number, y: number, w: number, h: number) => void })
        .drawImage(nativeImg, x, y, w, h);
    },
  };

  const { nodeWindows, edgeWindows, duration } = computeTimeline(diagram, scriptTimeline, settings);
  const totalMs = Math.max(duration * 1000 + holdMs, req.audioDurationMs ?? 0);
  const totalFrames = Math.max(1, Math.ceil((totalMs / 1000) * fps));

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;

  async function* generateFrames() {
    for (let f = 0; f < totalFrames; f++) {
      const seconds = Math.min(duration, (f / fps));
      renderFrame(ctx, imgProxy, diagram, nodeWindows, edgeWindows, settings, scriptTimeline, seconds, width, height);
      const { data } = ctx.getImageData(0, 0, width, height);
      yield Buffer.from(data.buffer);
    }
  }

  const videoBuffer = await encodeVideo(generateFrames, width, height, fps);

  if (audioBase64) {
    const audioBuffer = Buffer.from(audioBase64, "base64");
    return muxAudio(videoBuffer, audioBuffer);
  }

  return videoBuffer;
}
