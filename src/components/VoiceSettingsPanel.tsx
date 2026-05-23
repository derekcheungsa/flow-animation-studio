import { useState } from "react";
import { AVAILABLE_MODELS, PRESET_VALUES, type VoicePreset, type VoiceSettings } from "@/types/voiceover";

interface Props {
  settings: VoiceSettings;
  onChange: (s: VoiceSettings) => void;
  disabled?: boolean;
}

export function VoiceSettingsPanel({ settings, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false);

  function setPreset(preset: VoicePreset) {
    if (preset === "custom") {
      onChange({ ...settings, preset });
      return;
    }
    const v = PRESET_VALUES[preset];
    onChange({ ...settings, preset, ...v });
  }

  function setSlider(key: "stability" | "similarityBoost" | "style", value: number) {
    onChange({ ...settings, [key]: value, preset: "custom" });
  }

  return (
    <div className="bg-card ring-1 ring-black/5 rounded-2xl">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-4 py-3 flex items-center justify-between text-left"
      >
        <div>
          <p className="text-sm font-semibold">Voice</p>
          <p className="text-xs text-muted-foreground">
            {settings.modelId} · {settings.preset}
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <label className="w-24">Voice ID</label>
            <input
              value={settings.voiceId}
              onChange={(e) => onChange({ ...settings, voiceId: e.target.value })}
              disabled={disabled}
              className="flex-1 bg-background border border-border rounded px-2 py-1 font-mono"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24">Model</label>
            <select
              value={settings.modelId}
              onChange={(e) => onChange({ ...settings, modelId: e.target.value })}
              disabled={disabled}
              className="flex-1 bg-background border border-border rounded px-2 py-1"
            >
              {AVAILABLE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24">Preset</label>
            <select
              value={settings.preset}
              onChange={(e) => setPreset(e.target.value as VoicePreset)}
              disabled={disabled}
              className="flex-1 bg-background border border-border rounded px-2 py-1"
            >
              <option value="natural">Natural</option>
              <option value="consistent">Consistent</option>
              <option value="expressive">Expressive</option>
              <option value="custom">Custom</option>
            </select>
          </div>
          {([
            ["Stability", "stability"],
            ["Similarity", "similarityBoost"],
            ["Style", "style"],
          ] as const).map(([label, key]) => (
            <div key={key} className="flex items-center gap-3">
              <label className="w-24">{label}</label>
              <input
                type="range" min={0} max={1} step={0.05}
                value={settings[key]}
                onChange={(e) => setSlider(key, parseFloat(e.target.value))}
                disabled={disabled}
                className="flex-1 accent-primary h-1.5"
              />
              <span className="w-10 text-right text-muted-foreground">{settings[key].toFixed(2)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
