// Highlight visual styling — colors, glow, dim. Shared by the live SVG
// preview and the server-side MP4 renderer.

export type HighlightPreset = "subtle" | "bold" | "dramatic" | "cinema" | "custom";

export interface HighlightStyle {
  haloColor: string;       // tint fill on the active element
  outlineColor: string;    // stroke around the active element
  glowEnabled: boolean;
  glowColor: string;
  dimAmount: number;       // 0..1, alpha on the dim overlay
  dimColor: string;        // overlay color in hex
}

export const PRESETS: Record<Exclude<HighlightPreset, "custom">, HighlightStyle> = {
  subtle: {
    haloColor: "#3b82f6",
    outlineColor: "#ffffff",
    glowEnabled: false,
    glowColor: "#ffffff",
    dimAmount: 0.0,
    dimColor: "#000000",
  },
  bold: {
    haloColor: "#3b82f6",
    outlineColor: "#ffffff",
    glowEnabled: false,
    glowColor: "#ffffff",
    dimAmount: 0.3,
    dimColor: "#000000",
  },
  dramatic: {
    haloColor: "#f59e0b",
    outlineColor: "#ffffff",
    glowEnabled: true,
    glowColor: "#f59e0b",
    dimAmount: 0.55,
    dimColor: "#000000",
  },
  cinema: {
    haloColor: "#3b82f6",
    outlineColor: "#3b82f6",
    glowEnabled: true,
    glowColor: "#3b82f6",
    dimAmount: 0.75,
    dimColor: "#0b0d14",
  },
};

export const DEFAULT_STYLE: HighlightStyle = PRESETS.subtle;

export function stylesEqual(a: HighlightStyle, b: HighlightStyle): boolean {
  return (
    a.haloColor === b.haloColor &&
    a.outlineColor === b.outlineColor &&
    a.glowEnabled === b.glowEnabled &&
    a.glowColor === b.glowColor &&
    a.dimAmount === b.dimAmount &&
    a.dimColor === b.dimColor
  );
}

export function detectPreset(style: HighlightStyle): HighlightPreset {
  for (const [name, preset] of Object.entries(PRESETS) as [
    Exclude<HighlightPreset, "custom">,
    HighlightStyle,
  ][]) {
    if (stylesEqual(style, preset)) return name;
  }
  return "custom";
}

// Convert a hex color + alpha into an rgba() string usable in both CSS and
// canvas fillStyle. Accepts "#rgb", "#rrggbb", with or without leading hash.
export function dimRgba(style: HighlightStyle): string {
  const hex = style.dimColor.replace(/^#/, "");
  const expand = hex.length === 3
    ? hex.split("").map((c) => c + c).join("")
    : hex.padEnd(6, "0").slice(0, 6);
  const r = parseInt(expand.slice(0, 2), 16) || 0;
  const g = parseInt(expand.slice(2, 4), 16) || 0;
  const b = parseInt(expand.slice(4, 6), 16) || 0;
  const a = Math.max(0, Math.min(1, style.dimAmount));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
