import { useState } from "react";
import { toast } from "sonner";
import type { Flowchart } from "@/lib/flowchart/types";

interface Props {
  chart: Flowchart | null;
  fileName: string;
}

type AspectKey = "16:9" | "9:16" | "1:1";
type Quality = "720p" | "1080p";

const DIMENSIONS: Record<AspectKey, Record<Quality, { w: number; h: number }>> = {
  "16:9": { "720p": { w: 1280, h: 720 },  "1080p": { w: 1920, h: 1080 } },
  "9:16": { "720p": { w: 720,  h: 1280 }, "1080p": { w: 1080, h: 1920 } },
  "1:1":  { "720p": { w: 720,  h: 720 },  "1080p": { w: 1080, h: 1080 } },
};

export function FlowchartExport({ chart, fileName }: Props) {
  const [exporting, setExporting] = useState(false);
  const [aspect, setAspect] = useState<AspectKey>("16:9");
  const [quality, setQuality] = useState<Quality>("720p");

  async function exportVideo() {
    if (!chart) return;
    setExporting(true);
    try {
      const { w, h } = DIMENSIONS[aspect][quality];
      const safeName = fileName.replace(/[^a-z0-9-_]+/gi, "-");

      const res = await fetch("/api/export-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chart, width: w, height: h }),
      });

      if (!res.ok) throw new Error(`Export failed (${res.status})`);

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeName}.mp4`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Exported as MP4");
    } catch (e) {
      console.error(e);
      toast.error("Export failed. Please try again.");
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
      <select
        value={quality}
        onChange={(e) => setQuality(e.target.value as Quality)}
        className="text-xs border border-border rounded-md px-2 py-1.5 bg-background"
      >
        <option value="720p">720p</option>
        <option value="1080p">1080p</option>
      </select>
      <button
        onClick={exportVideo}
        disabled={!chart || exporting}
        className="bg-primary text-primary-foreground text-sm px-3 py-1.5 rounded-md disabled:opacity-50"
      >
        {exporting ? "Generating…" : "Export video"}
      </button>
    </div>
  );
}
