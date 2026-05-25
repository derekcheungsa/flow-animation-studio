import { createCanvas } from "@napi-rs/canvas";
import { spawn } from "node:child_process";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const outPath = join(tmpdir(), `flowchart-${id}.mp4`);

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
    "-movflags", "+faststart",
    "-y", outPath,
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

  for (let f = 0; f < totalFrames; f++) {
    const elapsedMs = (f / fps) * 1000;
    const t = Math.min(elapsedMs, laid.duration * 1000) / (laid.duration * 1000);
    renderFrame(ctx, laid, t, { width, height, bg: "#fafafa", fg: "#111", noShadow: true });
    const { data } = ctx.getImageData(0, 0, width, height);
    const ok = ff.stdin.write(Buffer.from(data.buffer));
    if (!ok) await new Promise<void>((r) => ff.stdin.once("drain", r));
  }

  ff.stdin.end();
  await done;

  try {
    return await readFile(outPath);
  } finally {
    await unlink(outPath).catch(() => {});
  }
}
