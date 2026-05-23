import { useState, type RefObject } from "react";
import { toast } from "sonner";
import type { AnimatedImageCanvasHandle } from "./AnimatedImageCanvas";

interface Props {
  canvasRef: RefObject<AnimatedImageCanvasHandle | null>;
  fileName: string;
  disabled?: boolean;
}

type AspectKey = "16:9" | "9:16" | "1:1" | "source";
const DIMENSIONS: Record<Exclude<AspectKey, "source">, { w: number; h: number }> = {
  "16:9": { w: 1920, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
};

function serializeSvg(svg: SVGSVGElement, w: number, h: number): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  clone.querySelectorAll("image").forEach((img) => {
    const href = img.getAttribute("href");
    if (href && !img.getAttribute("xlink:href")) {
      img.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", href);
    }
  });
  return new XMLSerializer().serializeToString(clone);
}

function svgToImage(svgStr: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { resolve(img); URL.revokeObjectURL(url); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

// Ensure dimensions are even (required by H.264).
function evenize(n: number): number {
  return n % 2 === 0 ? n : n - 1;
}

async function canWebCodecsH264(w: number, h: number, fps: number): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  try {
    const res = await VideoEncoder.isConfigSupported({
      codec: "avc1.42E01F",
      width: w,
      height: h,
      framerate: fps,
      bitrate: 6_000_000,
    });
    return !!res.supported;
  } catch {
    return false;
  }
}

export function ImageDiagramExport({ canvasRef, fileName, disabled }: Props) {
  const [exporting, setExporting] = useState(false);
  const [aspect, setAspect] = useState<AspectKey>("16:9");
  const [progress, setProgress] = useState<number | null>(null);

  async function exportVideo() {
    const handle = canvasRef.current;
    const svg = handle?.getSvg();
    if (!handle || !svg) { toast.error("Canvas not ready"); return; }

    setExporting(true);
    try {
      handle.pause();

      const vb = svg.viewBox.baseVal;
      let outW: number, outH: number;
      if (aspect === "source") {
        const scale = vb.width > 1920 ? 1920 / vb.width : 1;
        outW = Math.round(vb.width * scale);
        outH = Math.round(vb.height * scale);
      } else {
        ({ w: outW, h: outH } = DIMENSIONS[aspect]);
      }
      outW = evenize(outW);
      outH = evenize(outH);

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d", { alpha: false })!;

      const svgW = vb.width, svgH = vb.height;
      const scale = Math.min(outW / svgW, outH / svgH);
      const drawW = svgW * scale;
      const drawH = svgH * scale;
      const drawX = (outW - drawW) / 2;
      const drawY = (outH - drawH) / 2;

      const fps = 24;
      const duration = handle.getDuration();
      const holdMs = 1200;
      const totalFrames = Math.ceil(duration * fps) + Math.ceil((holdMs / 1000) * fps);

      const useWebCodecs = await canWebCodecsH264(outW, outH, fps);

      const renderFrame = async (f: number) => {
        const seconds = Math.min(duration, f / fps);
        handle.setSeconds(seconds);
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        const svgStr = serializeSvg(svg, drawW, drawH);
        const img = await svgToImage(svgStr);
        ctx.fillStyle = "#fafafa";
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, drawX, drawY, drawW, drawH);
      };

      let blob: Blob;
      let ext: "mp4" | "webm";

      if (useWebCodecs) {
        const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
          target,
          video: { codec: "avc", width: outW, height: outH, frameRate: fps },
          fastStart: "in-memory",
        });
        const encoder = new VideoEncoder({
          output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
          error: (e) => { throw e; },
        });
        encoder.configure({
          codec: "avc1.42E01F",
          width: outW,
          height: outH,
          framerate: fps,
          bitrate: 6_000_000,
        });

        const usPerFrame = 1_000_000 / fps;
        for (let f = 0; f < totalFrames; f++) {
          await renderFrame(f);
          const frame = new VideoFrame(canvas, {
            timestamp: Math.round(f * usPerFrame),
            duration: Math.round(usPerFrame),
          });
          encoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
          frame.close();
          setProgress((f + 1) / totalFrames);
          // Backpressure: don't queue more than ~30 frames ahead.
          if (encoder.encodeQueueSize > 30) {
            await new Promise<void>((r) => {
              const wait = () => encoder.encodeQueueSize > 10
                ? setTimeout(wait, 5)
                : r();
              wait();
            });
          }
        }
        await encoder.flush();
        encoder.close();
        muxer.finalize();
        blob = new Blob([target.buffer], { type: "video/mp4" });
        ext = "mp4";
      } else {
        const { default: WebMWriterCtor } = await import("webm-writer");
        const WebMWriter = WebMWriterCtor as unknown as new (options: {
          quality: number;
          frameRate: number;
          transparent: boolean;
        }) => {
          addFrame: (frame: HTMLCanvasElement) => void;
          complete: () => Promise<Blob>;
        };
        const writer = new WebMWriter({ quality: 0.95, frameRate: fps, transparent: false });
        for (let f = 0; f < totalFrames; f++) {
          await renderFrame(f);
          writer.addFrame(canvas);
          setProgress((f + 1) / totalFrames);
        }
        blob = await writer.complete();
        ext = "webm";
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileName.replace(/[^a-z0-9-_]+/gi, "-")}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported as ${ext.toUpperCase()}`);
    } catch (e) {
      console.error("Export failed:", e);
      toast.error(`Export failed: ${(e as Error)?.message ?? "unknown"}`);
    } finally {
      setProgress(null);
      setExporting(false);
      canvasRef.current?.play();
    }
  }

  return (
    <div className="flex items-center gap-1">
      <select
        value={aspect}
        onChange={(e) => setAspect(e.target.value as AspectKey)}
        className="text-xs border border-border rounded-md px-2 py-1.5 bg-background"
      >
        <option value="16:9">16:9</option>
        <option value="9:16">9:16</option>
        <option value="1:1">1:1</option>
        <option value="source">Source</option>
      </select>
      <button
        onClick={exportVideo}
        disabled={disabled || exporting}
        className="bg-primary text-primary-foreground text-sm px-3 py-1.5 rounded-md disabled:opacity-50"
      >
        {exporting ? `Exporting${progress !== null ? ` ${Math.round(progress * 100)}%` : "…"}` : "Export video"}
      </button>
    </div>
  );
}
