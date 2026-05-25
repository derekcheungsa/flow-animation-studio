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

  // The text sent to ElevenLabs may have raw newlines / runs of whitespace;
  // splitSentences normalizes those away. Build a normalized view of the
  // reconstructed string for searching, and a parallel index map so we can
  // still look up the original char-level timestamps.
  //
  // We walk only the slice between the first and last non-whitespace char so
  // leading / trailing whitespace never enters the normalized string. Internal
  // whitespace runs collapse to a single space whose normToRaw entry points to
  // the first whitespace char in that run.
  const rawReconstructed = alignment.chars.join("");
  let firstNS = -1;
  let lastNS = -1;
  for (let i = 0; i < rawReconstructed.length; i++) {
    if (!/\s/.test(rawReconstructed[i])) {
      if (firstNS === -1) firstNS = i;
      lastNS = i;
    }
  }
  if (firstNS === -1) return null;

  const normToRaw: number[] = [];
  let normalizedReconstructed = "";
  let prevWasSpace = false;
  for (let i = firstNS; i <= lastNS; i++) {
    const ch = rawReconstructed[i];
    if (/\s/.test(ch)) {
      if (!prevWasSpace) { normalizedReconstructed += " "; normToRaw.push(i); }
      prevWasSpace = true;
    } else {
      normalizedReconstructed += ch;
      normToRaw.push(i);
      prevWasSpace = false;
    }
  }

  const out: { startMs: number; endMs: number }[] = [];
  let cursor = 0;

  for (const sentence of sentences) {
    const idx = normalizedReconstructed.indexOf(sentence, cursor);
    if (idx < 0) return null; // mismatch — caller falls back

    const startCharIdx = normToRaw[idx];
    const endCharIdx = normToRaw[idx + sentence.length - 1];
    if (startCharIdx == null || endCharIdx == null) return null;
    if (endCharIdx >= alignment.startMs.length) return null;

    const startMs = alignment.startMs[startCharIdx];
    const endMs = alignment.endMs[endCharIdx];
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
      return null;
    }

    out.push({ startMs, endMs });
    cursor = idx + sentence.length;
  }

  // Sanity: must be monotonic non-decreasing.
  for (let i = 1; i < out.length; i++) {
    if (out[i].startMs < out[i - 1].startMs) return null;
  }

  return out;
}
