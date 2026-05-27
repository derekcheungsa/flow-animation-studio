import { useState, type RefObject } from "react";
import { toast } from "sonner";
import type { AnimatedImageCanvasHandle } from "./AnimatedImageCanvas";

interface Props {
  canvasRef: RefObject<AnimatedImageCanvasHandle | null>;
  fileName: string;
  disabled?: boolean;
  audioBlob?: Blob | null;
  audioDuration?: number | null;
  musicBlob?: Blob | null;
  musicVolume?: number;
}

type AspectKey = "16:9" | "9:16" | "1:1" | "source";

const FIXED_DIMENSIONS: Record<Exclude<AspectKey, "source">, { w: number; h: number }> = {
  "16:9": { w: 1920, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
};

function evenize(n: number): number {
  return n % 2 === 0 ? n : n - 1;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function ImageDiagramExport({ canvasRef, fileName, disabled, audioBlob, audioDuration, musicBlob, musicVolume = 0.5 }: Props) {
  const [exporting, setExporting] = useState(false);
  const [aspect, setAspect] = useState<AspectKey>("16:9");

  async function exportVideo() {
    const handle = canvasRef.current;
    if (!handle) { toast.error("Canvas not ready"); return; }

    setExporting(true);
    try {
      handle.pause();

      const exportData = handle.getExportData();
      const { naturalWidth, naturalHeight } = exportData;

      let outW: number, outH: number;
      if (aspect === "source") {
        const scale = naturalWidth > 1920 ? 1920 / naturalWidth : 1;
        outW = evenize(Math.round(naturalWidth * scale));
        outH = evenize(Math.round(naturalHeight * scale));
      } else {
        const dims = FIXED_DIMENSIONS[aspect];
        outW = dims.w;
        outH = dims.h;
      }

      const audioBase64 = audioBlob ? await blobToBase64(audioBlob) : null;
      const musicBase64 = musicBlob ? await blobToBase64(musicBlob) : null;
      const fps = 24;
      // 2s tail padding guarantees the generated video is longer than the
      // audio FFmpeg will decode. The server probes the actual audio duration
      // and uses ffmpeg -t to cut precisely at audio end; the padding just
      // ensures the video stream is long enough for that cut to land cleanly.
      const holdMs = 2000;

      const res = await fetch("/api/export-image-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageDataUrl: exportData.imageDataUrl,
          diagram: exportData.diagram,
          scriptTimeline: exportData.scriptTimeline,
          settings: exportData.settings,
          audioBase64,
          audioDurationMs: audioDuration ? audioDuration * 1000 : null,
          musicBase64,
          musicVolume,
          width: outW,
          height: outH,
          fps,
          holdMs,
        }),
      });

      if (!res.ok) throw new Error(`Export failed (${res.status})`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileName.replace(/[^a-z0-9-_]+/gi, "-")}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Exported as MP4");
    } catch (e) {
      console.error("Export failed:", e);
      toast.error(`Export failed: ${(e as Error)?.message ?? "unknown"}`);
    } finally {
      setExporting(false);
      canvasRef.current?.play();
    }
  }

  function exportAudio() {
    if (!audioBlob) { toast.error("No narration audio yet — run Align first"); return; }
    const url = URL.createObjectURL(audioBlob);
    const a = document.createElement("a");
    const ext = audioBlob.type.includes("wav") ? "wav" : "mp3";
    a.href = url;
    a.download = `${fileName.replace(/[^a-z0-9-_]+/gi, "-")}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported audio as ${ext.toUpperCase()}`);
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
        {exporting ? "Generating…" : "Export video"}
      </button>
      <button
        onClick={exportAudio}
        disabled={disabled || exporting || !audioBlob}
        className="bg-secondary text-secondary-foreground text-sm px-3 py-1.5 rounded-md disabled:opacity-50"
        title={audioBlob ? "Download narration audio" : "Run Align to generate audio first"}
      >
        Export audio
      </button>
    </div>
  );
}
