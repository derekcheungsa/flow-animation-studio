import { useRef, useState } from "react";
import { toast } from "sonner";

interface Props {
  fileName: string | null;
  volume: number;
  onFile: (blob: Blob | null, name: string | null) => void;
  onVolumeChange: (v: number) => void;
}

export function MusicPanel({ fileName, volume, onFile, onVolumeChange }: Props) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFile = (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("audio/") && !/\.(mp3|wav|m4a|ogg|aac)$/i.test(file.name)) {
      toast.error("Please choose an audio file (MP3, WAV, M4A, OGG, AAC).");
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      toast.error("Music file is too large (50MB max).");
      return;
    }
    onFile(file, file.name);
  };

  return (
    <div className="bg-card ring-1 ring-black/5 rounded-2xl">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-4 py-3 flex items-center justify-between text-left"
      >
        <div>
          <p className="text-sm font-semibold">Background music</p>
          <p className="text-xs text-muted-foreground">
            {fileName
              ? `${fileName} · auto-ducks under narration`
              : "Add a track that plays under the narration"}
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3">
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex-1 text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent"
            >
              {fileName ? "Replace track" : "Choose music file"}
            </button>
            {fileName && (
              <button
                type="button"
                onClick={() => {
                  onFile(null, null);
                  if (inputRef.current) inputRef.current.value = "";
                }}
                className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent text-muted-foreground"
              >
                Remove
              </button>
            )}
          </div>
          <div className="flex items-center gap-3 text-xs">
            <label className="whitespace-nowrap w-28">Volume</label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
              disabled={!fileName}
              className="flex-1 accent-primary h-1.5 disabled:opacity-50"
            />
            <span className="w-10 text-right text-muted-foreground">{(volume * 100).toFixed(0)}%</span>
          </div>
        </div>
      )}
    </div>
  );
}
