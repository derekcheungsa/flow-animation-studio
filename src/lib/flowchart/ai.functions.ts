import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Flowchart } from "./types";
import type { ImageDiagram, ScriptTimeline } from "./image-diagram";


const NodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.string().optional(),
  shape: z.enum(["rect", "diamond", "pill", "circle"]).optional(),
});

const EdgeSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
});

const ChartSchema = z.object({
  title: z.string().optional(),
  layout: z.enum(["TB", "LR"]),
  nodes: z.array(NodeSchema).min(2).max(20),
  edges: z.array(EdgeSchema).min(1).max(30),
});

const SYSTEM = `You design clean animated flowcharts. Output a JSON flowchart matching the provided tool schema.

Guidelines:
- Use 4-10 nodes typically. Each node has a short label (1-4 words).
- Optional "kind" is a 1-2 word category tag shown above the label (e.g. "TRIGGER", "ACTION", "DECISION", "STAGE 01"). Use UPPERCASE-friendly short tags. Only set kind when it adds clarity.
- Use shape "diamond" for decision/branch nodes; otherwise omit (default rectangle).
- "layout" is "LR" (left-to-right) for sequential/horizontal flows, "TB" (top-to-bottom) for hierarchies/trees.
- Every edge connects existing node ids. Use edge labels like "yes"/"no" on decision branches.
- IDs are short lowercase tokens (a, b, c, n1...). Edge ids unique.
- Do not include any prose; only call the tool.`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "emit_flowchart",
      description: "Emit the flowchart JSON.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          layout: { type: "string", enum: ["TB", "LR"] },
          nodes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                kind: { type: "string" },
                shape: { type: "string", enum: ["rect", "diamond", "pill", "circle"] },
              },
              required: ["id", "label"],
              additionalProperties: false,
            },
          },
          edges: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                from: { type: "string" },
                to: { type: "string" },
                label: { type: "string" },
              },
              required: ["id", "from", "to"],
              additionalProperties: false,
            },
          },
        },
        required: ["layout", "nodes", "edges"],
        additionalProperties: false,
      },
    },
  },
];

const OR_URL = "https://openrouter.ai/api/v1/chat/completions";
const OR_MODEL = "google/gemini-3.5-flash";

function fetchWithTimeout(url: string, init: RequestInit, ms = 30_000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

function orHeaders(apiKey: string) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://kinetic-production-bfe8.up.railway.app",
    "X-Title": "Kinetic",
  };
}

export const generateFlowchart = createServerFn({ method: "POST" })
  .inputValidator((input: { prompt: string; currentChart?: Flowchart | null }) => input)
  .handler(async ({ data }) => {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      return { ok: false as const, error: "AI is not configured." };
    }

    const userMsg = data.currentChart
      ? `Current flowchart JSON:\n${JSON.stringify(data.currentChart)}\n\nUpdate it per this instruction:\n${data.prompt}`
      : `Create a flowchart for:\n${data.prompt}`;

    try {
      const res = await fetchWithTimeout(OR_URL, {
        method: "POST",
        headers: orHeaders(apiKey),
        body: JSON.stringify({
          model: OR_MODEL,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: userMsg },
          ],
          tools: TOOLS,
          tool_choice: { type: "function", function: { name: "emit_flowchart" } },
        }),
      });

      if (res.status === 429) return { ok: false as const, error: "Rate limit hit — try again in a moment." };
      if (!res.ok) {
        const text = await res.text();
        console.error("AI error", res.status, text);
        return { ok: false as const, error: "Generation failed. Try again." };
      }

      const body = await res.json();
      const call = body?.choices?.[0]?.message?.tool_calls?.[0];
      const argsStr = call?.function?.arguments;
      if (!argsStr) return { ok: false as const, error: "AI returned no result." };
      const parsed = ChartSchema.safeParse(JSON.parse(argsStr));
      if (!parsed.success) {
        console.error("Invalid AI chart", parsed.error);
        return { ok: false as const, error: "AI output was invalid. Try rephrasing." };
      }
      // Validate edge ids reference nodes
      const ids = new Set(parsed.data.nodes.map((n) => n.id));
      for (const e of parsed.data.edges) {
        if (!ids.has(e.from) || !ids.has(e.to)) {
          return { ok: false as const, error: "AI produced a broken edge. Try again." };
        }
      }
      return { ok: true as const, chart: parsed.data as Flowchart };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return { ok: false as const, error: "Request timed out. Try again." };
      console.error("generateFlowchart error", err);
      return { ok: false as const, error: "Network error. Try again." };
    }
  });

const VISION_SYSTEM = `You are a vision model that locates shapes and arrows in an image of a diagram, and emits their geometry via the emit_image_diagram tool.

Coordinates are NORMALIZED to the image: x and y go from 0 (top-left) to 1 (bottom-right). All bbox and point values MUST be in [0,1].

Rules:
- Find every distinct shape (box, rounded box, diamond, circle, oval). For each, emit a node with:
  - "bbox": tight bounding box {x,y,w,h} around the shape in normalized coords.
  - "shape": "diamond" for diamond/rhombus decision shapes, "ellipse" for circles/ovals, otherwise "rect".
  - "label": short text inside the shape if readable (optional).
- Find every arrow / connector between shapes. For each, emit an edge with:
  - "from" and "to": ids of the source and target nodes.
  - "points": an ordered polyline of 2-6 points tracing the arrow from the source shape's edge to the arrowhead tip. Last point MUST be the arrowhead tip.
- Use short ids: n1, n2 for nodes; e1, e2 for edges.
- Set "imageWidth" and "imageHeight" to the pixel dimensions you perceived (hint only).
- If the diagram has a clear title, set "title".
- Output ONLY by calling emit_image_diagram. No prose.`;

const IMAGE_DIAGRAM_TOOLS = [
  {
    type: "function",
    function: {
      name: "emit_image_diagram",
      description: "Emit shape bboxes and arrow polylines in normalized image coordinates.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          imageWidth: { type: "number" },
          imageHeight: { type: "number" },
          nodes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                shape: { type: "string", enum: ["rect", "diamond", "ellipse"] },
                bbox: {
                  type: "object",
                  properties: {
                    x: { type: "number" },
                    y: { type: "number" },
                    w: { type: "number" },
                    h: { type: "number" },
                  },
                  required: ["x", "y", "w", "h"],
                  additionalProperties: false,
                },
              },
              required: ["id", "bbox"],
              additionalProperties: false,
            },
          },
          edges: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                from: { type: "string" },
                to: { type: "string" },
                points: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      x: { type: "number" },
                      y: { type: "number" },
                    },
                    required: ["x", "y"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["id", "from", "to", "points"],
              additionalProperties: false,
            },
          },
        },
        required: ["nodes", "edges"],
        additionalProperties: false,
      },
    },
  },
];

const ImageDiagramSchema = z.object({
  title: z.string().optional(),
  imageWidth: z.number().optional(),
  imageHeight: z.number().optional(),
  nodes: z
    .array(
      z.object({
        id: z.string(),
        label: z.string().optional(),
        shape: z.enum(["rect", "diamond", "ellipse"]).optional(),
        bbox: z.object({
          x: z.number(),
          y: z.number(),
          w: z.number(),
          h: z.number(),
        }),
      })
    )
    .min(1)
    .max(40),
  edges: z
    .array(
      z.object({
        id: z.string(),
        from: z.string(),
        to: z.string(),
        points: z
          .array(z.object({ x: z.number(), y: z.number() }))
          .min(2)
          .max(20),
      })
    )
    .max(60),
});

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

export const extractFlowchartFromImage = createServerFn({ method: "POST" })
  .inputValidator((input: { imageDataUrl: string }) => {
    if (!input?.imageDataUrl?.startsWith("data:image/")) {
      throw new Error("imageDataUrl must be a data URL of an image");
    }
    if (input.imageDataUrl.length > 8_000_000) {
      throw new Error("Image too large (max ~5MB)");
    }
    return input;
  })
  .handler(async ({ data }) => {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) return { ok: false as const, error: "AI is not configured." };

    try {
      const res = await fetchWithTimeout(OR_URL, {
        method: "POST",
        headers: orHeaders(apiKey),
        body: JSON.stringify({
          model: OR_MODEL,
          messages: [
            { role: "system", content: VISION_SYSTEM },
            {
              role: "user",
              content: [
                { type: "text", text: "Find every shape and arrow in this diagram. Return normalized geometry." },
                { type: "image_url", image_url: { url: data.imageDataUrl } },
              ],
            },
          ],
          tools: IMAGE_DIAGRAM_TOOLS,
          tool_choice: { type: "function", function: { name: "emit_image_diagram" } },
        }),
      });

      if (res.status === 429) return { ok: false as const, error: "Rate limit hit — try again in a moment." };
      if (!res.ok) {
        const text = await res.text();
        console.error("AI vision error", res.status, text);
        return { ok: false as const, error: "Couldn't read that diagram. Try a clearer image." };
      }

      const body = await res.json();
      const call = body?.choices?.[0]?.message?.tool_calls?.[0];
      const argsStr = call?.function?.arguments;
      if (!argsStr) return { ok: false as const, error: "AI couldn't find a diagram in that image." };
      const parsed = ImageDiagramSchema.safeParse(JSON.parse(argsStr));
      if (!parsed.success) {
        console.error("Invalid vision diagram", parsed.error);
        return { ok: false as const, error: "Extracted diagram was invalid. Try another image." };
      }
      const ids = new Set(parsed.data.nodes.map((n) => n.id));
      const nodes = parsed.data.nodes.map((n) => ({
        ...n,
        bbox: {
          x: clamp01(n.bbox.x),
          y: clamp01(n.bbox.y),
          w: clamp01(n.bbox.w),
          h: clamp01(n.bbox.h),
        },
      }));
      const edges: typeof parsed.data.edges = [];
      for (const e of parsed.data.edges) {
        if (!ids.has(e.from) || !ids.has(e.to)) continue;
        edges.push({
          ...e,
          points: e.points.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) })),
        });
      }
      return {
        ok: true as const,
        result: {
          imageDataUrl: data.imageDataUrl,
          diagram: { ...parsed.data, nodes, edges },
        },
      };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return { ok: false as const, error: "Request timed out. Try again." };
      console.error("extractFlowchartFromImage error", err);
      return { ok: false as const, error: "Network error. Try again." };
    }
  });

async function extractDiagramFromDataUrl(apiKey: string, imageDataUrl: string) {
  const res = await fetchWithTimeout(OR_URL, {
    method: "POST",
    headers: orHeaders(apiKey),
    body: JSON.stringify({
      model: OR_MODEL,
      messages: [
        { role: "system", content: VISION_SYSTEM },
        {
          role: "user",
          content: [
            { type: "text", text: "Find every shape and arrow in this diagram. Return normalized geometry." },
            { type: "image_url", image_url: { url: imageDataUrl } },
          ],
        },
      ],
      tools: IMAGE_DIAGRAM_TOOLS,
      tool_choice: { type: "function", function: { name: "emit_image_diagram" } },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    console.error("vision re-extract error", res.status, text);
    return { ok: false as const, status: res.status };
  }
  const body = await res.json();
  const argsStr = body?.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!argsStr) return { ok: false as const, status: 500 };
  const parsed = ImageDiagramSchema.safeParse(JSON.parse(argsStr));
  if (!parsed.success) return { ok: false as const, status: 500 };
  const ids = new Set(parsed.data.nodes.map((n) => n.id));
  const nodes = parsed.data.nodes.map((n) => ({
    ...n,
    bbox: {
      x: clamp01(n.bbox.x),
      y: clamp01(n.bbox.y),
      w: clamp01(n.bbox.w),
      h: clamp01(n.bbox.h),
    },
  }));
  const edges = parsed.data.edges
    .filter((e) => ids.has(e.from) && ids.has(e.to))
    .map((e) => ({ ...e, points: e.points.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) })) }));
  return { ok: true as const, diagram: { ...parsed.data, nodes, edges } };
}

const IMAGE_EDIT_INSTRUCTION = `Edit this diagram image per the user's instruction. Preserve the original style, layout, color palette, line weights, fonts, and any unchanged shapes/labels exactly. Only modify what the instruction asks. Keep it a clean diagram (boxes/diamonds/circles + arrows + readable text). Output the full edited diagram image.`;

export const editImageDiagram = createServerFn({ method: "POST" })
  .inputValidator((input: { prompt: string; current: unknown; imageDataUrl: string }) => {
    if (!input?.imageDataUrl?.startsWith("data:image/")) {
      throw new Error("imageDataUrl must be a data URL of an image");
    }
    return input;
  })
  .handler(async () => {
    // Image generation (editing) requires a model that outputs images.
    // OpenRouter does not currently support image output — this feature is unavailable.
    return { ok: false as const, error: "Image editing is not supported with the current AI provider." };
  });

const ALIGN_SYSTEM = `You map a narrator's spoken script onto a diagram's nodes and edges.

You receive:
- A list of NODES (id + label) and EDGES (id, from, to with labels).
- The SCRIPT, pre-split into numbered SENTENCES (do not re-split or rewrite).

For EACH sentence index, decide which node/edge ids the narrator is talking about in THAT sentence. Strict rules:
- Only map an id to a sentence if that sentence contains a LITERAL or clearly paraphrased reference to the node's label (or, for edges, the from→to relationship between two labels).
- When in doubt, leave the sentence EMPTY rather than guessing. It is much better to under-highlight than to highlight the wrong sentence.
- Scan ALL sentences before assigning. Pick the EARLIEST sentence where the id is actually discussed, not the first plausible one. An id mentioned only at the end of the script MUST be revealed in a LATE sentence, not an early one.
- Reveal an id only ONCE, in that first sentence. Do not re-reveal in later sentences.
- A sentence may map to zero, one, or several ids. Generic intros/outros ("today we'll cover...", "that's the whole flow") should be empty.
- Use ONLY the provided ids. Do not invent.

Output ONLY by calling emit_alignment with an entry per sentence index.`;

const ALIGN_TOOLS = [
  {
    type: "function",
    function: {
      name: "emit_alignment",
      description: "For each sentence index, the node/edge ids it reveals.",
      parameters: {
        type: "object",
        properties: {
          mappings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                index: { type: "number", description: "0-based sentence index from the input." },
                reveal: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      kind: { type: "string", enum: ["node", "edge"] },
                      id: { type: "string" },
                    },
                    required: ["kind", "id"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["index", "reveal"],
              additionalProperties: false,
            },
          },
        },
        required: ["mappings"],
        additionalProperties: false,
      },
    },
  },
];

const AlignSchema = z.object({
  mappings: z
    .array(
      z.object({
        index: z.number().int().min(0),
        reveal: z.array(z.object({ kind: z.enum(["node", "edge"]), id: z.string() })),
      })
    )
    .min(1)
    .max(500),
});

function countWords(s: string) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

// Split script into sentences, preserving order. Handles ., !, ?, newlines.
function splitSentences(script: string): string[] {
  const normalized = script.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const parts = normalized
    .split(/(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9])/g)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [normalized];
}

export const alignScriptToDiagram = createServerFn({ method: "POST" })
  .inputValidator((input: { script: string; diagram: ImageDiagram; wpm?: number; overrides?: Record<string, string> }) => {
    if (!input?.script?.trim()) throw new Error("Script is empty");
    if (input.script.length > 30_000) throw new Error("Script too long (max ~30k chars)");
    if (!input.diagram?.nodes?.length) throw new Error("Diagram has no nodes");
    return input;
  })
  .handler(async ({ data }) => {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) return { ok: false as const, error: "AI is not configured." };

    const wpm = Math.max(60, Math.min(300, data.wpm ?? 160));
    const sentences = splitSentences(data.script);
    if (!sentences.length) return { ok: false as const, error: "Script has no sentences." };

    const nodesSummary = data.diagram.nodes
      .map((n) => `- ${n.id}: ${n.label ?? "(no label)"}`)
      .join("\n");
    const edgesSummary = data.diagram.edges
      .map((e) => {
        const fromLabel = data.diagram.nodes.find((n) => n.id === e.from)?.label ?? e.from;
        const toLabel = data.diagram.nodes.find((n) => n.id === e.to)?.label ?? e.to;
        return `- ${e.id}: ${e.from} (${fromLabel}) → ${e.to} (${toLabel})`;
      })
      .join("\n");

    const numberedSentences = sentences.map((s, i) => `[${i}] ${s}`).join("\n");
    const userMsg = `NODES:\n${nodesSummary}\n\nEDGES:\n${edgesSummary}\n\nSENTENCES (in order):\n${numberedSentences}`;

    try {
      const res = await fetchWithTimeout(OR_URL, {
        method: "POST",
        headers: orHeaders(apiKey),
        body: JSON.stringify({
          model: OR_MODEL,
          messages: [
            { role: "system", content: ALIGN_SYSTEM },
            { role: "user", content: userMsg },
          ],
          tools: ALIGN_TOOLS,
          tool_choice: { type: "function", function: { name: "emit_alignment" } },
        }),
      }, 60_000);
      if (res.status === 429) return { ok: false as const, error: "Rate limit hit — try again." };
      if (!res.ok) {
        const text = await res.text();
        console.error("alignScript error", res.status, text);
        return { ok: false as const, error: "Alignment failed. Try again." };
      }
      const body = await res.json();
      const argsStr = body?.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
      if (!argsStr) return { ok: false as const, error: "AI returned no alignment." };
      const parsed = AlignSchema.safeParse(JSON.parse(argsStr));
      if (!parsed.success) {
        console.error("Invalid alignment", parsed.error);
        return { ok: false as const, error: "AI output was invalid." };
      }

      const nodeIds = new Set(data.diagram.nodes.map((n) => n.id));
      const edgeIds = new Set(data.diagram.edges.map((e) => e.id));
      const nodeById = new Map(data.diagram.nodes.map((n) => [n.id, n]));
      const edgeById = new Map(data.diagram.edges.map((e) => [e.id, e]));
      const byIndex = new Map<number, { kind: "node" | "edge"; id: string }[]>();
      for (const m of parsed.data.mappings) byIndex.set(m.index, m.reveal);

      const STOPWORDS = new Set([
        "the","a","an","and","or","of","to","in","on","at","for","with","by","is","are","was","were","be","been","being",
        "this","that","these","those","it","its","as","from","into","then","than","so","but","if","not","no","yes",
        "we","you","i","they","he","she","our","your","their","my","his","her",
        "do","does","did","done","can","could","will","would","should","may","might","must","have","has","had",
        "node","step","process","start","end","box","arrow","edge","flow","diagram","next","previous","first","last","new","old",
      ]);
      // Tiny English stemmer — collapses common verb forms / plurals to a
      // shared base so "saves", "saving", "saved" all match label "Save".
      // Applied to both sentence words and label tokens, so set membership
      // works after a single pass on each side.
      function simpleStem(w: string): string {
        if (w.length <= 3) return w;
        let stem = w;
        if (stem.endsWith("ies") && stem.length > 4) stem = stem.slice(0, -3) + "y";
        else if (stem.endsWith("ing") && stem.length > 5) stem = stem.slice(0, -3);
        else if (stem.endsWith("ed") && stem.length > 4) stem = stem.slice(0, -2);
        else if (stem.endsWith("es") && stem.length > 4) stem = stem.slice(0, -2);
        else if (stem.endsWith("s") && stem.length > 3 && !stem.endsWith("ss")) stem = stem.slice(0, -1);
        // Drop a trailing "e" left over after stripping (or on the bare verb)
        // so "save"→"sav" and "saving"→"sav" both reach the same key.
        if (stem.endsWith("e") && stem.length > 3) stem = stem.slice(0, -1);
        return stem;
      }
      function tokens(s: string | undefined | null): string[] {
        if (!s) return [];
        return s
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
          .map(simpleStem);
      }
      function sentenceHasOverlap(sentence: string, labels: (string | undefined)[]): boolean {
        const sTokens = new Set(tokens(sentence));
        if (!sTokens.size) return false;
        for (const lab of labels) {
          const lTokens = tokens(lab);
          if (lTokens.some((t) => sTokens.has(t))) return true;
        }
        return false;
      }

      function labelsFor(r: { kind: "node" | "edge"; id: string }): (string | undefined)[] {
        if (r.kind === "node") return [nodeById.get(r.id)?.label];
        const e = edgeById.get(r.id);
        if (!e) return [];
        return [nodeById.get(e.from)?.label, nodeById.get(e.to)?.label];
      }

      // Pre-tokenize every sentence once — used by bestSentenceForLabels below.
      const sentenceTokenSets = sentences.map((s) => new Set(tokens(s)));

      // For each sentence, count how many of the label's stemmed tokens appear
      // in the sentence's stemmed token set. Edges have two labels; take the
      // best match across them. Return the sentence with the highest
      // matched/total ratio, breaking ties in favor of the AI's pick (when
      // it's in the top group) and otherwise by earliest sentence.
      function bestSentenceForLabels(
        labels: (string | undefined)[],
        aiPick: number,
      ): { idx: number; matched: number; total: number; isMultiToken: boolean; appearances: number } | null {
        const cands: { idx: number; matched: number; total: number }[] = [];

        for (let i = 0; i < sentences.length; i++) {
          const sentSet = sentenceTokenSets[i];
          if (sentSet.size === 0) continue;
          let bestMatched = 0;
          let bestTotal = 0;
          for (const lab of labels) {
            const lTokens = tokens(lab);
            if (lTokens.length === 0) continue;
            let matched = 0;
            for (const t of lTokens) if (sentSet.has(t)) matched++;
            const ratio = matched / lTokens.length;
            const bestRatio = bestTotal === 0 ? 0 : bestMatched / bestTotal;
            if (ratio > bestRatio || (ratio === bestRatio && matched > bestMatched)) {
              bestMatched = matched;
              bestTotal = lTokens.length;
            }
          }
          if (bestMatched > 0) cands.push({ idx: i, matched: bestMatched, total: bestTotal });
        }

        if (cands.length === 0) return null;

        // Pick the highest ratio; ties broken by AI's pick if it's in the top,
        // else by earliest sentence.
        cands.sort((a, b) => {
          const ra = a.matched / a.total;
          const rb = b.matched / b.total;
          if (rb !== ra) return rb - ra;
          return a.idx - b.idx;
        });
        const topRatio = cands[0].matched / cands[0].total;
        const top = cands.filter((c) => c.matched / c.total === topRatio);
        const aiInTop = top.find((c) => c.idx === aiPick);
        const winner = aiInTop ?? top[0];

        // "Multi-token" means at least one label has >= 2 meaningful tokens
        // after filtering+stemming. Single-token labels need the uniqueness
        // safeguard (their token must appear in exactly one sentence).
        const isMultiToken = labels.some((l) => tokens(l).length >= 2);
        return { ...winner, isMultiToken, appearances: cands.length };
      }

      // Map every id to the sentence the AI placed it in (if any), so the
      // scored matcher can respect the AI's vote on ties.
      const aiPickById = new Map<string, number>();
      for (const [sentIdx, reveals] of byIndex) {
        for (const r of reveals) aiPickById.set(`${r.kind}:${r.id}`, sentIdx);
      }

      const reassigned = new Map<number, { kind: "node" | "edge"; id: string }[]>();
      const placedIds = new Set<string>();

      // First pass: scored literal matching. Accept the override when there's
      // enough evidence. Multi-token labels need ratio >= 0.5 OR >= 2 tokens
      // matched. Single-token labels require uniqueness (the token appears
      // in exactly one sentence) — protects short generic tokens like "init"
      // from matching coincidental words like "initially".
      const allIds: Array<{ kind: "node" | "edge"; id: string }> = [
        ...data.diagram.nodes.map((n) => ({ kind: "node" as const, id: n.id })),
        ...data.diagram.edges.map((e) => ({ kind: "edge" as const, id: e.id })),
      ];
      for (const r of allIds) {
        const key = `${r.kind}:${r.id}`;
        const aiPick = aiPickById.get(key) ?? 0;
        const best = bestSentenceForLabels(labelsFor(r), aiPick);
        if (!best) continue;
        const accept = best.isMultiToken
          ? best.matched / best.total >= 0.5 || best.matched >= 2
          : best.appearances === 1; // single-token uniqueness safeguard
        if (!accept) continue;
        const arr = reassigned.get(best.idx) ?? [];
        arr.push(r);
        reassigned.set(best.idx, arr);
        placedIds.add(key);
      }

      // Second pass: fall back to the AI's assignment for ids without a
      // strong literal match. If the AI's chosen sentence has no token
      // overlap at all, hop to the earliest sentence with weak overlap.
      for (let i = 0; i < sentences.length; i++) {
        const raw = byIndex.get(i) ?? [];
        for (const r of raw) {
          const key = `${r.kind}:${r.id}`;
          if (placedIds.has(key)) continue;
          if (r.kind === "node" && !nodeIds.has(r.id)) continue;
          if (r.kind === "edge" && !edgeIds.has(r.id)) continue;
          const labels = labelsFor(r);
          let targetIdx = i;
          if (!sentenceHasOverlap(sentences[i], labels)) {
            const better = sentences.findIndex((s) => sentenceHasOverlap(s, labels));
            if (better >= 0) targetIdx = better;
          }
          const arr = reassigned.get(targetIdx) ?? [];
          arr.push(r);
          reassigned.set(targetIdx, arr);
          placedIds.add(key);
        }
      }

      // Third pass: user-supplied overrides. The client stores them as
      // `{ "node:abc" | "edge:xyz": <full sentence text> }`. We locate the
      // sentence by exact text, then by case-insensitive trimmed match, and
      // forcibly move the reveal there — removing it from any previous
      // placement. Overrides whose target sentence no longer exists are
      // silently dropped (the user can re-establish them).
      if (data.overrides && Object.keys(data.overrides).length > 0) {
        const normalize = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
        const normalizedSentences = sentences.map(normalize);
        for (const [revealKey, hint] of Object.entries(data.overrides)) {
          const colon = revealKey.indexOf(":");
          if (colon < 0) continue;
          const kind = revealKey.slice(0, colon) as "node" | "edge";
          const id = revealKey.slice(colon + 1);
          if (kind !== "node" && kind !== "edge") continue;
          if (kind === "node" && !nodeIds.has(id)) continue;
          if (kind === "edge" && !edgeIds.has(id)) continue;
          let targetIdx = sentences.indexOf(hint);
          if (targetIdx < 0) targetIdx = normalizedSentences.indexOf(normalize(hint));
          if (targetIdx < 0) continue;
          // Remove from current placement(s)
          for (const [idx, arr] of reassigned) {
            const filtered = arr.filter((r) => !(r.kind === kind && r.id === id));
            if (filtered.length !== arr.length) reassigned.set(idx, filtered);
          }
          // Place at target
          const targetArr = reassigned.get(targetIdx) ?? [];
          if (!targetArr.some((r) => r.kind === kind && r.id === id)) {
            targetArr.push({ kind, id });
            reassigned.set(targetIdx, targetArr);
          }
        }
      }

      const msPerWord = 60_000 / wpm;
      let cursor = 0;
      const segments = sentences.map((text, i) => {
        const dur = Math.max(600, countWords(text) * msPerWord);
        const reveal = reassigned.get(i) ?? [];
        const out = { text, startMs: cursor, endMs: cursor + dur, reveal };
        cursor += dur;
        return out;
      });

      const timeline: ScriptTimeline = { wpm, totalMs: cursor, segments };
      return { ok: true as const, timeline };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return { ok: false as const, error: "Alignment timed out. Try again." };
      console.error("alignScriptToDiagram error", err);
      return { ok: false as const, error: "Network error. Try again." };
    }
  });
