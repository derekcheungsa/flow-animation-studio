## Problem
The token-overlap filter I added is too aggressive: it drops valid reveals when the narrator paraphrases (e.g. label is "The Problem" but the opening sentence doesn't include "problem" as a token, or the label words are mostly stopwords). Result: the first node never highlights.

## Fix
In `src/lib/flowchart/ai.functions.ts`, change the validation from a **drop-if-no-overlap** filter to a **reassign-if-better-match-exists** pass:

1. Keep the AI's mapping as the default — never drop a reveal just because the assigned sentence lacks token overlap.
2. For each reveal, compute token overlap between the label and the assigned sentence. If overlap is zero AND some OTHER sentence has clear overlap with that label, move the reveal to that better sentence (earliest such sentence).
3. If no sentence has overlap, trust the AI's assignment and keep it as-is.
4. Preserve the "reveal each id only once" and unknown-id filters.

This way:
- Pro's intended mapping wins when it's plausible.
- Obvious wrong-sentence assignments (label discussed at sentence 14, AI put it at sentence 2 but sentence 14 has the matching word) get corrected.
- Paraphrased intros where no sentence contains the label tokens still highlight, on the AI's chosen sentence.

## Files
- `src/lib/flowchart/ai.functions.ts` — replace the overlap-drop logic with the reassign pass (lines ~603-670 area).