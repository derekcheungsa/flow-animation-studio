import { createCanvas } from "@napi-rs/canvas";
import { spawn } from "node:child_process";
import { layoutChart } from "./layout";
import { renderFrame } from "./canvas-renderer";
import type { Flowchart } from "./types";

export async function renderVideoToBuffer(
  chart: Flowchart,
  width: number,
  height: number
): Promise<Buffer> {
  const laid = layoutChart(chart);
  const fps = 30;
  const totalMs = laid.duration * 1000 + 1200;
  const totalFrames = Math.ceil((totalMs / 1000) * fps);

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;

  const ff = spawn("ffmpeg", [
    "-f", "rawvideo",
    "-pixel_format", "rgba",
    "-video_size", `${width}x${height}`,
    "-framerate", String(fps),
    "-i", "pipe:0",
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-preset", "fast",
    "-crf", "23",
    "-movflags", "frag_keyframe+empty_moov",
    "-f", "mp4",
    "pipe:1",
  ]);

  const outChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  ff.stdout.on("data", (chunk: Buffer) => outChunks.push(chunk));
  ff.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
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

  // Pipe raw RGBA frames with backpressure to avoid OOM
  for (let f = 0; f < totalFrames; f++) {
    const elapsedMs = (f / fps) * 1000;
    const t = Math.min(elapsedMs, laid.duration * 1000) / (laid.duration * 1000);
    renderFrame(ctx, laid, t, { width, height, bg: "#fafafa", fg: "#111", noShadow: true });
    const { data } = ctx.getImageData(0, 0, width, height);
    const ok = ff.stdin.write(Buffer.from(data.buffer));
    if (!ok) await new Promise<void>((r) => ff.stdin.once("drain", r));
  }

  ff.stdin.end();
  return done;
}
