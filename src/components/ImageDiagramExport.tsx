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
  const [progress, setProgress] = useState<number | null>(null);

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
      const { default: WebMWriterCtor } = await import("webm-writer");
      const WebMWriter = WebMWriterCtor as unknown as new (options: {
        quality: number;
        frameRate: number;
        transparent: boolean;
      }) => {
        addFrame: (frame: HTMLCanvasElement) => void;
        complete: () => Promise<Blob>;
      };
      const writer = new WebMWriter({
        quality: 0.95,
        frameRate: fps,
        transparent: false,
      });

      for (let f = 0; f < totalFrames; f++) {
        const seconds = Math.min(duration, f / fps);
        handle.setSeconds(seconds);
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        await new Promise((r) => requestAnimationFrame(() => r(null)));

        const svgStr = serializeSvg(svg, drawW, drawH);
        const img = await svgToImage(svgStr);

        ctx.fillStyle = "#fafafa";
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        writer.addFrame(canvas);
        setProgress((f + 1) / totalFrames);
      }

      const blob = await writer.complete();

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileName.replace(/[^a-z0-9-_]+/gi, "-")}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Exported as WEBM");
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
