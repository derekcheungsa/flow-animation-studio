import { useState } from "react";

interface Props {
  script: string;
  onScriptChange: (s: string) => void;
  wpm: number;
  onWpmChange: (n: number) => void;
  onAlign: () => void;
  onClear: () => void;
  loading: boolean;
  hasTimeline: boolean;
  stale: boolean;
  disabled: boolean;
}

export function ScriptPanel({
  script, onScriptChange, wpm, onWpmChange,
  onAlign, onClear, loading, hasTimeline, stale, disabled,
}: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className="bg-card ring-1 ring-black/5 rounded-2xl">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-4 py-3 flex items-center justify-between text-left"
      >
        <div>
          <p className="text-sm font-semibold">Narration script</p>
          <p className="text-xs text-muted-foreground">
            {hasTimeline
              ? stale ? "Script changed — re-align to apply" : "Animation follows your script"
              : "Paste your script to time the animation"}
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-2">
          <textarea
            value={script}
            onChange={(e) => onScriptChange(e.target.value)}
            placeholder="Paste the narration that goes with this diagram. Each sentence becomes a timed segment that reveals the parts it describes."
            rows={6}
            className="w-full bg-background border border-border rounded-md px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring resize-y min-h-[120px]"
            disabled={loading}
          />
          <div className="flex items-center gap-3 text-xs">
            <label className="whitespace-nowrap">Pace</label>
            <input
              type="range" min={80} max={240} step={5} value={wpm}
              onChange={(e) => onWpmChange(parseInt(e.target.value, 10))}
              className="flex-1 accent-primary h-1.5"
              disabled={loading}
            />
            <span className="w-16 text-right text-muted-foreground">{wpm} wpm</span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onAlign}
              disabled={loading || disabled || !script.trim()}
              className="flex-1 bg-primary text-primary-foreground text-sm px-3 py-2 rounded-md disabled:opacity-50"
            >
              {loading ? "Aligning…" : hasTimeline && !stale ? "Re-align" : "Align to script"}
            </button>
            {hasTimeline && (
              <button
                type="button"
                onClick={onClear}
                className="text-sm px-3 py-2 rounded-md border border-border hover:bg-accent"
              >
                Clear
              </button>
            )}
          </div>
          {disabled && (
            <p className="text-[11px] text-muted-foreground">
              Upload a diagram first to enable alignment.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
