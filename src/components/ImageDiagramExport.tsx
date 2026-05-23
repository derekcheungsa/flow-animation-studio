import { useState, RefObject } from "react";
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

// Serialize an SVG element into a self-contained string with explicit width/height.
function serializeSvg(svg: SVGSVGElement, w: number, h: number): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  // Ensure <image href> also has xlink:href for broader compat when loaded via <img>.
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

export function ImageDiagramExport({ canvasRef, fileName, disabled }: Props) {
  const [exporting, setExporting] = useState(false);
  const [aspect, setAspect] = useState<AspectKey>("16:9");

  async function exportVideo() {
    const handle = canvasRef.current;
    const svg = handle?.getSvg();
    if (!handle || !svg) { toast.error("Canvas not ready"); return; }

    setExporting(true);
    try {
      handle.pause();

      // Determine output dimensions
      const vb = svg.viewBox.baseVal;
      let outW: number, outH: number;
      if (aspect === "source") {
        const scale = vb.width > 1920 ? 1920 / vb.width : 1;
        outW = Math.round(vb.width * scale);
        outH = Math.round(vb.height * scale);
      } else {
        ({ w: outW, h: outH } = DIMENSIONS[aspect]);
      }

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d")!;

      // Fit svg viewBox into output (letterbox)
      const svgW = vb.width, svgH = vb.height;
      const scale = Math.min(outW / svgW, outH / svgH);
      const drawW = svgW * scale;
      const drawH = svgH * scale;
      const drawX = (outW - drawW) / 2;
      const drawY = (outH - drawH) / 2;

      const fps = 30;
      const duration = handle.getDuration();
      const holdMs = 1200;
      const totalFrames = Math.ceil(duration * fps) + Math.ceil((holdMs / 1000) * fps);

      const stream = canvas.captureStream(fps);
      const mimeCandidates = [
        "video/mp4;codecs=avc1",
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
      ];
      const mime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";
      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
      });

      recorder.start();

      for (let f = 0; f < totalFrames; f++) {
        const seconds = Math.min(duration, f / fps);
        handle.setSeconds(seconds);
        // Wait for React + SVG to commit the new frame
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        await new Promise((r) => requestAnimationFrame(() => r(null)));

        const svgStr = serializeSvg(svg, drawW, drawH);
        const img = await svgToImage(svgStr);

        ctx.fillStyle = "#fafafa";
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, drawX, drawY, drawW, drawH);

        // Advance the canvas stream by one frame
        await new Promise((r) => setTimeout(r, 1000 / fps));
      }

      recorder.stop();
      const blob = await done;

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
        {exporting ? "Exporting…" : "Export video"}
      </button>
    </div>
  );
}
