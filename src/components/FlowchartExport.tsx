import { useState } from "react";
import { toast } from "sonner";
import { layoutChart } from "@/lib/flowchart/layout";
import { renderFrame } from "@/lib/flowchart/canvas-renderer";
import type { Flowchart } from "@/lib/flowchart/types";

interface Props {
  chart: Flowchart | null;
  fileName: string;
}

type AspectKey = "16:9" | "9:16" | "1:1";
const DIMENSIONS: Record<AspectKey, { w: number; h: number }> = {
  "16:9": { w: 1920, h: 1080 },
  "9:16": { w: 1080, h: 1920 },
  "1:1": { w: 1080, h: 1080 },
};

export function FlowchartExport({ chart, fileName }: Props) {
  const [exporting, setExporting] = useState(false);
  const [aspect, setAspect] = useState<AspectKey>("16:9");

  async function exportVideo() {
    if (!chart) return;
    setExporting(true);
    try {
      const laid = layoutChart(chart);
      const { w, h } = DIMENSIONS[aspect];
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;

      const fps = 30;
      const holdMs = 1200;
      const totalMs = laid.duration * 1000 + holdMs;

      const stream = canvas.captureStream(fps);
      // Try MP4 first, fall back to webm
      const mimeCandidates = [
        "video/mp4;codecs=avc1",
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
      ];
      const mime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

      const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";

      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
      });

      recorder.start();

      // Render frames
      const startedAt = performance.now();
      await new Promise<void>((resolve) => {
        function tick(now: number) {
          const elapsed = now - startedAt;
          const animMs = Math.min(elapsed, laid.duration * 1000);
          const t = animMs / (laid.duration * 1000);
          renderFrame(ctx, laid, t, { width: w, height: h, bg: "#fafafa", fg: "#111" });
          if (elapsed < totalMs) {
            requestAnimationFrame(tick);
          } else {
            resolve();
          }
        }
        requestAnimationFrame(tick);
      });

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
      console.error(e);
      toast.error("Export failed. Try a different browser.");
    } finally {
      setExporting(false);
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
      </select>
      <button
        onClick={exportVideo}
        disabled={!chart || exporting}
        className="bg-primary text-primary-foreground text-sm px-3 py-1.5 rounded-md disabled:opacity-50"
      >
        {exporting ? "Exporting…" : "Export video"}
      </button>
    </div>
  );
}
