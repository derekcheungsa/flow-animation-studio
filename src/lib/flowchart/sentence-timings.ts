// Pure helpers for splitting script into sentences and deriving per-sentence
// timing from ElevenLabs char-level alignment data. Shared by server-side
// alignment and client-side reconciliation.

export interface CharAlignment {
  chars: string[];
  startMs: number[];
  endMs: number[];
}

// Mirrors splitSentences in ai.functions.ts. Keep in sync.
export function splitSentences(script: string): string[] {
  const normalized = script.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const parts = normalized
    .split(/(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9])/g)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [normalized];
}

// Given a script and the TTS char alignment, produce [startMs, endMs] for
// each sentence by walking both streams in parallel, ignoring whitespace
// differences. Returns null on mismatch so caller can fall back.
export function buildSentenceTimings(
  script: string,
  alignment: CharAlignment | undefined | null
): { startMs: number; endMs: number }[] | null {
  if (!alignment || !alignment.chars?.length) return null;
  if (alignment.chars.length !== alignment.startMs.length) return null;
  if (alignment.chars.length !== alignment.endMs.length) return null;

  const sentences = splitSentences(script);
  if (!sentences.length) return null;

  // Build a normalized char stream from alignment, remembering original index.
  const stream: { ch: string; i: number }[] = [];
  for (let i = 0; i < alignment.chars.length; i++) {
    const c = alignment.chars[i];
    if (!c) continue;
    // Skip whitespace in the matcher but track where it lands.
    if (/\s/.test(c)) continue;
    stream.push({ ch: c.toLowerCase(), i });
  }

  const out: { startMs: number; endMs: number }[] = [];
  let cursor = 0;

  for (const sentence of sentences) {
    const sChars = sentence.replace(/\s+/g, "").toLowerCase();
    if (!sChars.length) {
      out.push({ startMs: 0, endMs: 0 });
      continue;
    }

    // Find sentence start: scan forward from cursor until enough leading
    // chars match. Allow modest skip in case TTS normalized chars (e.g.
    // expanded numerals) — but cap the skip to avoid runaway drift.
    let firstIdx = -1;
    const probe = sChars.slice(0, Math.min(6, sChars.length));
    for (let k = cursor; k <= stream.length - probe.length; k++) {
      let ok = true;
      for (let p = 0; p < probe.length; p++) {
        if (stream[k + p].ch !== probe[p]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        firstIdx = k;
        break;
      }
      if (k - cursor > 200) break; // cap drift search
    }
    if (firstIdx < 0) return null; // mismatch — fall back

    // Walk the matched sentence char-by-char (best-effort) to find last idx.
    let lastIdx = firstIdx;
    let sp = 0;
    for (let k = firstIdx; k < stream.length && sp < sChars.length; k++) {
      if (stream[k].ch === sChars[sp]) {
        lastIdx = k;
        sp++;
      }
      // Tolerate small differences — don't bail, just keep walking.
      if (k - firstIdx > sChars.length * 3) break;
    }

    const startMs = alignment.startMs[stream[firstIdx].i] ?? 0;
    const endMs = alignment.endMs[stream[lastIdx].i] ?? startMs;
    out.push({ startMs, endMs });
    cursor = lastIdx + 1;
  }

  return out;
}
