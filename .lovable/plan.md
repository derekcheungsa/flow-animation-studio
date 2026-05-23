## Problem
The AI mapper is putting reveals on the wrong sentence index — e.g. "the whole thing runs on a single message" lights up as the 2nd reveal instead of near the end. The current model (`google/gemini-3-flash-preview`) is fast but inconsistent at precise index mapping over long scripts.

## Fix
In `src/lib/flowchart/ai.functions.ts` `alignScriptToDiagram`:

1. **Upgrade model** to `google/gemini-3.1-pro-preview` (Gemini 3 Pro — stronger reasoning, much better at structured index mapping).

2. **Tighten the system prompt** with stricter rules:
   - "Only map an id to a sentence if that sentence contains a literal or clearly paraphrased reference to the node's label or the edge's from→to relationship."
   - "When in doubt, leave the sentence empty rather than guessing."
   - "Scan ALL sentences before assigning — pick the EARLIEST sentence where the id is actually discussed, not the first plausible one."

3. **Post-process validation**: after parsing, do a token-overlap sanity check — for each reveal, verify the assigned sentence contains a non-stopword token from the node's label (or from/to labels for edges). If not, drop that reveal so it stays unhighlighted rather than wrongly highlighted.

## Files
- `src/lib/flowchart/ai.functions.ts` — update `ALIGN_SYSTEM`, model in the fetch body (line ~578), and add token-overlap validation in the reveal-building loop.