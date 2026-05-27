import { createCanvas, loadImage } from "@napi-rs/canvas";
import { spawn } from "node:child_process";
import { writeFile, readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowProgress } from "./layout";
import { computeCameraBox } from "./camera";
import { DEFAULT_STYLE, dimRgba, type HighlightStyle } from "./highlight-style";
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
  cinematicCamera?: boolean;
  highlightStyle?: HighlightStyle;
}

export interface ImageExportRequest {
  imageDataUrl: string;
  diagram: ImageDiagram;
  scriptTimeline?: ScriptTimeline | null;
  settings: AnimationSettings;
  audioBase64?: string | null;
  audioDurationMs?: number | null;
  musicBase64?: string | null;
  musicVolume?: number;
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
    // Minimum gap between reveal starts within the same sentence; reveals
    // extend past segment end if needed for visual clarity. Keep in sync with
    // AnimatedImageCanvas.tsx.
    const MIN_STEP = 0.35;
    let maxEnd = scriptTimeline.totalMs / 1000;
    for (const seg of scriptTimeline.segments) {
      const start = seg.startMs / 1000;
      const end = seg.endMs / 1000;
      const items = seg.reveal;
      const natural = items.length > 1 ? (end - start) / items.length : 0;
      const step = items.length > 1 ? Math.max(natural, MIN_STEP) : 0;
      items.forEach((r, i) => {
        const ws = start + step * i;
        const we = ws + (r.kind === "edge" ? edgeDur : nodeDur);
        if (we > maxEnd) maxEnd = we;
        if (r.kind === "node") nodeWindows.set(r.id, { start: ws, end: we });
        else edgeWindows.set(r.id, { start: ws, end: we });
      });
    }
    // Outro: when cinematic camera is on, extend duration past the last
    // segment so the camera has time to tween back to the full overview
    // (~0.55s) and hold on it. Mirror of AnimatedImageCanvas.tsx.
    const OUTRO_DUR = 1.5;
    const finalDur = s.cinematicCamera ? maxEnd + OUTRO_DUR : maxEnd;
    return { nodeWindows, edgeWindows, duration: Math.max(1, finalDur) };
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

// dimCanvas is allocated once per export and reused across frames to avoid GC churn.
function renderFrame(
  ctx: CanvasRenderingContext2D,
  dimCtx: CanvasRenderingContext2D | null,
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

  // Cinematic camera: zoom/pan the viewport to frame the active sentence.
  // Falls back to the full viewBox when disabled or there's no script timeline.
  const camBox = settings.cinematicCamera
    ? computeCameraBox({ seconds, segments: scriptTimeline?.segments ?? null, diagram, vbW, vbH })
    : { x: 0, y: 0, w: vbW, h: vbH };

  // Fit the (possibly cropped) camera box into the output frame, then shift
  // the origin so viewBox-coord positions land in the right pixel positions.
  // All downstream math uses `offX + x*scale` / `offY + y*scale` and is
  // already in viewBox coords, so the camera transform "just works".
  const scale = Math.min(outW / camBox.w, outH / camBox.h);
  const offX = (outW - camBox.w * scale) / 2 - camBox.x * scale;
  const offY = (outH - camBox.h * scale) / 2 - camBox.y * scale;

  ctx.fillStyle = "#f5f5f5";
  ctx.fillRect(0, 0, outW, outH);
  // The image always fills the FULL viewBox (0..vbW × 0..vbH). offX/offY are
  // already positioned so viewBox-coord (0,0) lands at the correct pixel
  // given the camera transform — draw the image at the full viewBox size
  // and the canvas clips whatever's outside the output frame.
  img.draw(ctx, offX, offY, vbW * scale, vbH * scale);

  // Dim overlay — reuse the pre-allocated dimCtx
  const style = settings.highlightStyle ?? DEFAULT_STYLE;
  const dimAmount = Math.max(0, Math.min(1, style.dimAmount));
  if (dimAmount > 0 && dimCtx) {
    dimCtx.clearRect(0, 0, outW, outH);
    dimCtx.globalCompositeOperation = "source-over";
    dimCtx.globalAlpha = 1;
    dimCtx.fillStyle = dimRgba(style);
    dimCtx.fillRect(0, 0, outW, outH);

    dimCtx.globalCompositeOperation = "destination-out";
    for (const n of diagram.nodes) {
      const win = nodeWindows.get(n.id);
      if (!win) continue;
      const p = windowProgress(seconds, win.start, win.end);
      const rr = getRevealRect(n.bbox, p, settings.revealStyle, vbW, vbH);
      if (!rr) continue;
      dimCtx.globalAlpha = rr.alpha;
      dimCtx.beginPath();
      dimCtx.roundRect(offX + rr.x * scale, offY + rr.y * scale, Math.max(0, rr.width * scale), Math.max(0, rr.height * scale), rr.radius * scale);
      dimCtx.fill();
    }
    dimCtx.globalAlpha = 1;
    (ctx as unknown as { drawImage: (c: unknown, x: number, y: number) => void }).drawImage(
      (dimCtx as unknown as { canvas: unknown }).canvas, 0, 0,
    );
  }

  // Halo borders — colored tint fill + customizable outline + optional glow
  const haloStrokeW = Math.max(2, vbH * 0.005) * scale;
  const glowBlur = style.glowEnabled ? Math.max(6, vbH * 0.012) * scale : 0;
  for (const n of diagram.nodes) {
    const win = nodeWindows.get(n.id);
    if (!win) continue;
    const p = windowProgress(seconds, win.start, win.end);
    const rr = getRevealRect(n.bbox, p, settings.revealStyle, vbW, vbH);
    if (!rr) continue;
    const rx = offX + rr.x * scale;
    const ry = offY + rr.y * scale;
    const rw = Math.max(0, rr.width * scale);
    const rh = Math.max(0, rr.height * scale);
    const rr2 = rr.radius * scale;
    ctx.save();
    // Glow shadow is only applied to the (18%-alpha) tint fill. If we leave
    // it on for the outline draw, the outline at ~90% alpha casts a heavy
    // shadow that visually covers nearby image text — looks like an opaque
    // halo instead of a soft glow.
    if (glowBlur > 0) {
      ctx.shadowColor = style.glowColor;
      ctx.shadowBlur = glowBlur;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    // colored tint fill
    ctx.globalAlpha = rr.alpha * 0.18;
    ctx.fillStyle = style.haloColor;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, rr2);
    ctx.fill();
    // Disable shadow before the outline so the stroke doesn't glow.
    ctx.shadowBlur = 0;
    ctx.shadowColor = "rgba(0,0,0,0)";
    // outline
    ctx.globalAlpha = 0.3 + rr.alpha * 0.6;
    ctx.strokeStyle = style.outlineColor;
    ctx.lineWidth = haloStrokeW;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, rr2);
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
    const scaledPts = e.points.map((pt) => ({
      x: (offX + pt.x * vbW * scale) / outW,
      y: (offY + pt.y * vbH * scale) / outH,
    }));
    ctx.save();
    ctx.strokeStyle = settings.arrowColor;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = baseStrokeW;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    drawPolyline(ctx, scaledPts, outW, outH, p);
    ctx.stroke();
    if (p >= 0.98) drawArrowHead(ctx, scaledPts, outW, outH, settings.arrowColor, baseStrokeW * 3);
    ctx.restore();
  }

}

// ─── FFmpeg helpers ───────────────────────────────────────────────────────────

// Encodes frames to a file (not stdout) to avoid accumulating the entire
// compressed video in memory during encoding.
async function encodeVideoToFile(
  frames: () => AsyncGenerator<Buffer>,
  width: number, height: number, fps: number,
  outputPath: string,
): Promise<void> {
  const ff = spawn("ffmpeg", [
    "-f", "rawvideo", "-pixel_format", "rgba",
    "-video_size", `${width}x${height}`,
    "-framerate", String(fps),
    "-i", "pipe:0",
    "-c:v", "libx264", "-pix_fmt", "yuv420p",
    "-preset", "fast", "-crf", "23",
    "-movflags", "+faststart",
    "-y", outputPath,
  ]);

  const stderrChunks: Buffer[] = [];
  ff.stderr.on("data", (c: Buffer) => stderrChunks.push(c));
  ff.stdin.on("error", () => {});

  const done = new Promise<void>((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString().slice(-500);
        reject(new Error(`ffmpeg exited ${code}: ${stderr}`));
      } else {
        resolve();
      }
    });
  });

  for await (const frame of frames()) {
    const ok = ff.stdin.write(frame);
    if (!ok) await new Promise<void>((r) => ff.stdin.once("drain", r));
  }
  ff.stdin.end();
  return done;
}

async function probeAudioDuration(audioPath: string): Promise<number> {
  return new Promise<number>((resolve) => {
    const ff = spawn("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      audioPath,
    ]);
    let out = "";
    ff.stdout.on("data", (d: Buffer) => { out += d.toString(); });
    ff.on("close", () => resolve(parseFloat(out.trim()) || 0));
    ff.on("error", () => resolve(0));
  });
}

async function muxAudioWithDuration(
  videoPath: string,
  audioPath: string,
  audioDurSecs: number,
  outputPath: string,
): Promise<void> {
  // Use -t <exact_duration> instead of -shortest. -shortest cuts at whichever
  // stream ends first; if the video stream is even 1 frame shorter than the
  // audio, the audio tail is silently dropped. With -t we cut at the actual
  // probed audio duration, and the caller has guaranteed the video is at
  // least that long.
  const muxArgs = [
    "-i", videoPath, "-i", audioPath,
    "-map", "0:v:0", "-map", "1:a:0",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
    ...(audioDurSecs > 0 ? ["-t", String(audioDurSecs)] : ["-shortest"]),
    "-y", outputPath,
  ];

  const stderrChunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const ff = spawn("ffmpeg", muxArgs);
    ff.stderr.on("data", (c: Buffer) => stderrChunks.push(c));
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString().slice(-300);
        reject(new Error(`mux ffmpeg exited ${code}: ${stderr}`));
      } else {
        resolve();
      }
    });
  });
}

// Mux video + (optional) narration + looped music with automatic ducking.
// When narrationPath is null the music plays at constant volume. When music
// is shorter than the cut length it is looped via -stream_loop -1.
async function muxWithMusic(args: {
  videoPath: string;
  narrationPath: string | null;
  musicPath: string;
  musicVolume: number;
  cutSecs: number;
  outputPath: string;
}): Promise<void> {
  const { videoPath, narrationPath, musicPath, musicVolume, cutSecs, outputPath } = args;
  const v = Math.max(0, Math.min(1, musicVolume));

  // Inputs: [0]=video, [1]=narration (optional), [2 or 1]=music (loops)
  const inputs: string[] = ["-i", videoPath];
  if (narrationPath) inputs.push("-i", narrationPath);
  inputs.push("-stream_loop", "-1", "-i", musicPath);

  const musicIdx = narrationPath ? 2 : 1;
  let filterComplex: string;
  let audioOutLabel: string;
  if (narrationPath) {
    // sidechaincompress automatically lowers music whenever narration is loud.
    // Then we mix narration on top. duration=longest keeps music going through
    // the cinematic outro tail; -t cuts at cutSecs.
    filterComplex =
      `[${musicIdx}:a]volume=${v}[mv];` +
      `[mv][1:a]sidechaincompress=threshold=0.05:ratio=8:attack=20:release=300:level_sc=1[ducked];` +
      `[1:a][ducked]amix=inputs=2:duration=longest:dropout_transition=0[mixed]`;
    audioOutLabel = "[mixed]";
  } else {
    filterComplex = `[${musicIdx}:a]volume=${v}[mixed]`;
    audioOutLabel = "[mixed]";
  }

  const muxArgs = [
    ...inputs,
    "-filter_complex", filterComplex,
    "-map", "0:v:0", "-map", audioOutLabel,
    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
    ...(cutSecs > 0 ? ["-t", String(cutSecs)] : []),
    "-y", outputPath,
  ];

  const stderrChunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const ff = spawn("ffmpeg", muxArgs);
    ff.stderr.on("data", (c: Buffer) => stderrChunks.push(c));
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString().slice(-500);
        reject(new Error(`mux+music ffmpeg exited ${code}: ${stderr}`));
      } else {
        resolve();
      }
    });
  });
}

// ─── Main export entry point ──────────────────────────────────────────────────

export async function renderImageVideoToBuffer(req: ImageExportRequest): Promise<Buffer> {
  const { imageDataUrl, diagram, scriptTimeline, settings, audioBase64, musicBase64, musicVolume, width, height, fps, holdMs } = req;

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

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const audioPath = join(tmpdir(), `audio-${id}.mp3`);
  const musicPath = join(tmpdir(), `music-${id}.audio`);
  const videoPath = join(tmpdir(), `video-${id}.mp4`);
  const finalPath = join(tmpdir(), `final-${id}.mp4`);

  // Probe the actual audio duration BEFORE computing totalMs. The browser-
  // measured duration sent in req.audioDurationMs can be off by several
  // seconds (VBR-ish MP3 estimation in HTMLAudioElement). If the video is
  // built shorter than the audio FFmpeg will actually decode, the audio tail
  // gets dropped at mux time. Using the probed duration to size the video
  // guarantees the video is always >= audio length.
  let probedAudioMs = 0;
  let hasAudio = false;
  if (audioBase64) {
    await writeFile(audioPath, Buffer.from(audioBase64, "base64"));
    hasAudio = true;
    const probedSecs = await probeAudioDuration(audioPath);
    if (probedSecs > 0) probedAudioMs = probedSecs * 1000;
  }
  let hasMusic = false;
  if (musicBase64) {
    await writeFile(musicPath, Buffer.from(musicBase64, "base64"));
    hasMusic = true;
  }

  const { nodeWindows, edgeWindows, duration } = computeTimeline(diagram, scriptTimeline, settings);
  const audioMs = Math.max(probedAudioMs, req.audioDurationMs ?? 0);
  // Video must cover the longer of: animation timeline, or actual audio.
  // holdMs adds a tail buffer (truncated by -t at mux time if audio present).
  const totalMs = Math.max(duration * 1000, audioMs) + holdMs;
  const totalFrames = Math.max(1, Math.ceil((totalMs / 1000) * fps));

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;

  // Pre-allocate dim canvas once — reused across all frames
  const dimAmount = Math.max(0, Math.min(1, settings.bgOpacity));
  const dimCanvas = dimAmount > 0 ? createCanvas(width, height) : null;
  const dimCtx = dimCanvas ? (dimCanvas.getContext("2d") as unknown as CanvasRenderingContext2D) : null;

  try {
    async function* generateFrames() {
      for (let f = 0; f < totalFrames; f++) {
        const seconds = Math.min(duration, f / fps);
        renderFrame(ctx, dimCtx, imgProxy, diagram, nodeWindows, edgeWindows, settings, scriptTimeline, seconds, width, height);
        const { data } = ctx.getImageData(0, 0, width, height);
        yield Buffer.from(data.buffer);
      }
    }

    await encodeVideoToFile(generateFrames, width, height, fps, videoPath);

    if (hasAudio || hasMusic) {
      // Cut at whichever is longer: the audio or the animation. When a
      // sentence is packed with reveals they spill past segment end (and may
      // run past audio end), and we want those trailing reveals to survive in
      // the exported video instead of being chopped at audio end.
      const cutSecs = Math.max(probedAudioMs / 1000, duration);
      if (hasMusic) {
        await muxWithMusic({
          videoPath,
          narrationPath: hasAudio ? audioPath : null,
          musicPath,
          musicVolume: musicVolume ?? 0.5,
          cutSecs,
          outputPath: finalPath,
        });
      } else {
        await muxAudioWithDuration(videoPath, audioPath, cutSecs, finalPath);
      }
      return await readFile(finalPath);
    }

    return await readFile(videoPath);
  } finally {
    await Promise.allSettled([
      unlink(audioPath).catch(() => {}),
      unlink(musicPath).catch(() => {}),
      unlink(videoPath).catch(() => {}),
      unlink(finalPath).catch(() => {}),
    ]);
  }
}
