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
// each sentence.
//
// ElevenLabs raw `alignment` returns `characters` that are 1:1 with the text
// we sent. We rebuild the original script from `chars`, locate each sentence
// inside it by substring search (advancing a cursor), then read timestamps
// at those indices. Returns null on any mismatch so caller can fall back.
export function buildSentenceTimings(
  script: string,
  alignment: CharAlignment | undefined | null
): { startMs: number; endMs: number }[] | null {
  if (!alignment || !alignment.chars?.length) return null;
  if (alignment.chars.length !== alignment.startMs.length) return null;
  if (alignment.chars.length !== alignment.endMs.length) return null;

  const sentences = splitSentences(script);
  if (!sentences.length) return null;

  const reconstructed = alignment.chars.join("");
  const out: { startMs: number; endMs: number }[] = [];
  let cursor = 0;

  for (const sentence of sentences) {
    const idx = reconstructed.indexOf(sentence, cursor);
    if (idx < 0) return null; // mismatch — caller falls back

    const startCharIdx = idx;
    const endCharIdx = idx + sentence.length - 1;
    if (endCharIdx >= alignment.startMs.length) return null;

    const startMs = alignment.startMs[startCharIdx];
    const endMs = alignment.endMs[endCharIdx];
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
      return null;
    }

    out.push({ startMs, endMs });
    cursor = endCharIdx + 1;
  }

  // Sanity: must be monotonic non-decreasing.
  for (let i = 1; i < out.length; i++) {
    if (out[i].startMs < out[i - 1].startMs) return null;
  }

  return out;
}
