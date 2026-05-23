export type VoicePreset = "natural" | "consistent" | "expressive" | "custom";

export interface VoiceSettings {
  voiceId: string;
  modelId: string;
  preset: VoicePreset;
  stability: number;
  similarityBoost: number;
  style: number;
}

export const PRESET_VALUES = {
  natural:    { stability: 0.45, similarityBoost: 0.78, style: 0.30 },
  consistent: { stability: 0.70, similarityBoost: 0.85, style: 0.15 },
  expressive: { stability: 0.30, similarityBoost: 0.70, style: 0.55 },
} as const;

export const AVAILABLE_MODELS = [
  { id: "eleven_v3", label: "Eleven v3 (richest)" },
  { id: "eleven_multilingual_v2", label: "Multilingual v2" },
  { id: "eleven_turbo_v2_5", label: "Turbo v2.5 (fast)" },
  { id: "eleven_flash_v2_5", label: "Flash v2.5 (fastest)" },
] as const;

export const DEFAULT_SETTINGS: VoiceSettings = {
  voiceId: "bfRLHFDgAQNtohbAeODN",
  modelId: "eleven_v3",
  preset: "consistent",
  ...PRESET_VALUES.consistent,
};

export function mergeWithDefaults(loaded: Partial<VoiceSettings> | null | undefined): VoiceSettings {
  return { ...DEFAULT_SETTINGS, ...(loaded ?? {}) };
}
