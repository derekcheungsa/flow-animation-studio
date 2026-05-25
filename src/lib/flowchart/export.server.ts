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
  ff.stdout.on("data", (chunk: Buffer) => outChunks.push(chunk));

  const done = new Promise<Buffer>((resolve, reject) => {
    ff.stdout.on("end", () => resolve(Buffer.concat(outChunks)));
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code !== 0) reject(new Error(`ffmpeg exited with code ${code}`));
    });
  });

  // Pipe raw RGBA frames into ffmpeg stdin
  for (let f = 0; f < totalFrames; f++) {
    const elapsedMs = (f / fps) * 1000;
    const t = Math.min(elapsedMs, laid.duration * 1000) / (laid.duration * 1000);
    renderFrame(ctx, laid, t, { width, height, bg: "#fafafa", fg: "#111", noShadow: true });
    const { data } = ctx.getImageData(0, 0, width, height);
    ff.stdin.write(Buffer.from(data.buffer));
  }

  ff.stdin.end();
  return done;
}
