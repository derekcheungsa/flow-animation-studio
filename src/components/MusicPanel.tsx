import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

interface Props {
  fileName: string | null;
  url?: string | null;
  volume: number;
  onFile: (blob: Blob | null, name: string | null) => void;
  onVolumeChange: (v: number) => void;
  /** When provided, the panel shows a "Generate from prompt" section
   *  alongside the file upload. Returns when the new blob is set. */
  onGenerate?: (prompt: string, durationSec: number) => Promise<void>;
}

const SUGGESTED_PROMPTS = [
  "soft corporate background, gentle piano, no drums",
  "uplifting tech startup, subtle synth pluck, optimistic, no vocals",
  "lo-fi explainer, mellow beats, looping, instrumental",
  "minimal ambient pads, calm, slow build, focus mood",
  "friendly tutorial opener, bright keys, gentle clap, instrumental",
  "tech ambient, futuristic textures, no melody, looping",
];

export function MusicPanel({
  fileName,
  url,
  volume,
  onFile,
  onVolumeChange,
  onGenerate,
}: Props) {
  const [open, setOpen] = useState(false);
  const [genPrompt, setGenPrompt] = useState("");
  const [genDuration, setGenDuration] = useState(15);
  const [generating, setGenerating] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Manage a preview <audio> element bound to the current music URL.
  useEffect(() => {
    if (!url) {
      if (previewAudioRef.current) previewAudioRef.current.pause();
      previewAudioRef.current = null;
      setPreviewing(false);
      return;
    }
    const a = new Audio(url);
    a.loop = true;
    a.preload = "auto";
    a.volume = volume;
    previewAudioRef.current = a;
    return () => {
      a.pause();
      previewAudioRef.current = null;
      setPreviewing(false);
    };
    // intentionally only re-init on url change — volume is handled separately
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // Keep preview volume in sync with the slider while a track is loaded.
  useEffect(() => {
    if (previewAudioRef.current) previewAudioRef.current.volume = volume;
  }, [volume]);

  const togglePreview = () => {
    const a = previewAudioRef.current;
    if (!a) return;
    if (a.paused) {
      void a.play().catch(() => {});
      setPreviewing(true);
    } else {
      a.pause();
      setPreviewing(false);
    }
  };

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

  const runGenerate = async () => {
    if (!onGenerate) return;
    if (!genPrompt.trim()) {
      toast.error("Describe the music you want (e.g. \"uplifting corporate jazz\").");
      return;
    }
    setGenerating(true);
    try {
      await onGenerate(genPrompt.trim(), genDuration);
    } finally {
      setGenerating(false);
    }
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
                title="Remove the loaded track"
              >
                Remove
              </button>
            )}
          </div>

          {url && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePreview}
                className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent inline-flex items-center gap-1.5"
              >
                <span aria-hidden>{previewing ? "❚❚" : "▶"}</span>
                <span>{previewing ? "Pause preview" : "Listen"}</span>
              </button>
              <span className="text-[11px] text-muted-foreground">
                {previewing ? "Looping at preview volume" : "Hear the track on its own"}
              </span>
            </div>
          )}

          {onGenerate && (
            <div className="border-t border-border pt-3 space-y-2">
              <p className="text-[11px] text-muted-foreground">
                Or generate from a description (Noiz AI):
              </p>
              <input
                type="text"
                value={genPrompt}
                onChange={(e) => setGenPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !generating) {
                    e.preventDefault();
                    void runGenerate();
                  }
                }}
                placeholder="e.g. uplifting corporate jazz, soft piano"
                disabled={generating}
                className="w-full bg-background border border-border rounded-md px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
              />
              <div className="flex flex-wrap gap-1">
                {SUGGESTED_PROMPTS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setGenPrompt(p)}
                    disabled={generating}
                    title="Use this prompt"
                    className="text-[10px] px-2 py-0.5 rounded-full border border-border bg-background hover:bg-accent text-muted-foreground hover:text-foreground disabled:opacity-50"
                  >
                    {p.split(",")[0]}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <label className="whitespace-nowrap text-muted-foreground">Length</label>
                <input
                  type="range"
                  min={1}
                  max={30}
                  step={1}
                  value={genDuration}
                  onChange={(e) => setGenDuration(parseInt(e.target.value, 10))}
                  disabled={generating}
                  className="flex-1 accent-primary h-1.5 disabled:opacity-50"
                />
                <span className="w-10 text-right text-muted-foreground">{genDuration}s</span>
                <button
                  type="button"
                  onClick={runGenerate}
                  disabled={generating || !genPrompt.trim()}
                  className="bg-primary text-primary-foreground text-xs px-3 py-1 rounded-md disabled:opacity-50"
                >
                  {generating ? "Generating…" : "Generate"}
                </button>
              </div>
            </div>
          )}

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
