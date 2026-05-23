import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Upload, Loader2, X } from "lucide-react";
import { extractFlowchartFromImage } from "@/lib/flowchart/ai.functions";
import type { ImageExtractResult } from "@/lib/flowchart/image-diagram";

interface Props {
  onExtracted: (result: ImageExtractResult) => void;
}

const MAX_BYTES = 5 * 1024 * 1024;

export function DiagramUploader({ onExtracted }: Props) {
  const extract = useServerFn(extractFlowchartFromImage);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  async function handleFile(file: File) {
    if (!file.type.startsWith("image/")) {
      toast.error("Please upload an image (PNG or JPG).");
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error("Image too large (max 5MB).");
      return;
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
    setPreview(dataUrl);
    setBusy(true);
    try {
      const res = await extract({ data: { imageDataUrl: dataUrl } });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onExtracted(res.chart);
      toast.success("Diagram imported — refine it with chat below.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border border-border rounded-xl p-3 bg-card">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold tracking-tight text-foreground">Import from image</h3>
        {preview && !busy && (
          <button
            onClick={() => setPreview(null)}
            className="text-muted-foreground hover:text-foreground"
            aria-label="Clear preview"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <div
        onClick={() => !busy && inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleFile(f);
        }}
        className={`cursor-pointer rounded-lg border border-dashed transition-colors flex flex-col items-center justify-center text-center p-4 min-h-[120px] ${
          dragOver ? "border-primary bg-accent" : "border-border hover:bg-accent"
        } ${busy ? "pointer-events-none opacity-80" : ""}`}
      >
        {busy ? (
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
            <span className="text-xs">Reading diagram…</span>
          </div>
        ) : preview ? (
          <img src={preview} alt="Uploaded diagram" className="max-h-24 rounded" />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
            <Upload className="size-4" />
            <span className="text-xs font-medium text-foreground">Drop a PNG of your diagram</span>
            <span className="text-[10px]">or click to choose · max 5MB</span>
          </div>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
          e.target.value = "";
        }}
      />
    </div>
  );
}
