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

export const generateFlowchart = createServerFn({ method: "POST" })
  .inputValidator((input: { prompt: string; currentChart?: Flowchart | null }) => input)
  .handler(async ({ data }) => {
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) {
      return { ok: false as const, error: "AI is not configured." };
    }

    const userMsg = data.currentChart
      ? `Current flowchart JSON:\n${JSON.stringify(data.currentChart)}\n\nUpdate it per this instruction:\n${data.prompt}`
      : `Create a flowchart for:\n${data.prompt}`;

    try {
      const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "google/gemini-3-flash-preview",
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: userMsg },
          ],
          tools: TOOLS,
          tool_choice: { type: "function", function: { name: "emit_flowchart" } },
        }),
      });

      if (res.status === 429) return { ok: false as const, error: "Rate limit hit — try again in a moment." };
      if (res.status === 402) return { ok: false as const, error: "AI credits exhausted. Add credits in Settings → Workspace → Usage." };
      if (!res.ok) {
        const text = await res.text();
        console.error("AI gateway error", res.status, text);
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
    } catch (err) {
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
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) return { ok: false as const, error: "AI is not configured." };

    try {
      const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "google/gemini-3.5-flash",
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
      if (res.status === 402) return { ok: false as const, error: "AI credits exhausted. Add credits in Settings → Workspace → Usage." };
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
    } catch (err) {
      console.error("extractFlowchartFromImage error", err);
      return { ok: false as const, error: "Network error. Try again." };
    }
  });

async function extractDiagramFromDataUrl(apiKey: string, imageDataUrl: string) {
  const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "google/gemini-3.5-flash",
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
  .handler(async ({ data }) => {
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) return { ok: false as const, error: "AI is not configured." };

    try {
      // Step 1: regenerate the image using Nano Banana image editing.
      const editRes = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash-image",
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: `${IMAGE_EDIT_INSTRUCTION}\n\nInstruction: ${data.prompt}` },
                { type: "image_url", image_url: { url: data.imageDataUrl } },
              ],
            },
          ],
          modalities: ["image", "text"],
        }),
      });
      if (editRes.status === 429) return { ok: false as const, error: "Rate limit hit — try again in a moment." };
      if (editRes.status === 402) return { ok: false as const, error: "AI credits exhausted. Add credits in Settings → Workspace → Usage." };
      if (!editRes.ok) {
        const text = await editRes.text();
        console.error("image edit error", editRes.status, text);
        return { ok: false as const, error: "Image edit failed. Try again." };
      }
      const editBody = await editRes.json();
      const newImageUrl: string | undefined =
        editBody?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
      if (!newImageUrl?.startsWith("data:image/")) {
        return { ok: false as const, error: "AI didn't return a new image." };
      }

      // Step 2: re-extract the diagram geometry from the new image.
      const ext = await extractDiagramFromDataUrl(apiKey, newImageUrl);
      if (!ext.ok) {
        if (ext.status === 429) return { ok: false as const, error: "Rate limit hit — try again." };
        if (ext.status === 402) return { ok: false as const, error: "AI credits exhausted." };
        return { ok: false as const, error: "Couldn't re-read the edited diagram." };
      }

      return { ok: true as const, result: { imageDataUrl: newImageUrl, diagram: ext.diagram } };
    } catch (err) {
      console.error("editImageDiagram error", err);
      return { ok: false as const, error: "Network error. Try again." };
    }
  });

const ALIGN_SYSTEM = `You align a narrator's spoken script to a diagram's nodes and arrows.

You receive:
- A list of NODES (id + label) and EDGES (id, from, to).
- The full SCRIPT.

Split the script into ordered SEGMENTS — one per sentence or short phrase. For each segment decide which nodes/edges the narrator is talking about and should be revealed during that segment. A segment can reveal zero, one, or multiple items. Don't repeat reveals — each node/edge id should appear in at most one segment (the first time it is mentioned). Cover every node and as many edges as the script implies. Order matters: emit segments in script order.

Output ONLY by calling emit_alignment.`;

const ALIGN_TOOLS = [
  {
    type: "function",
    function: {
      name: "emit_alignment",
      description: "Emit ordered narration segments with their reveal targets.",
      parameters: {
        type: "object",
        properties: {
          segments: {
            type: "array",
            items: {
              type: "object",
              properties: {
                text: { type: "string", description: "The verbatim sentence/phrase from the script." },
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
              required: ["text", "reveal"],
              additionalProperties: false,
            },
          },
        },
        required: ["segments"],
        additionalProperties: false,
      },
    },
  },
];

const AlignSchema = z.object({
  segments: z
    .array(
      z.object({
        text: z.string().min(1),
        reveal: z.array(z.object({ kind: z.enum(["node", "edge"]), id: z.string() })),
      })
    )
    .min(1)
    .max(200),
});

function countWords(s: string) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export const alignScriptToDiagram = createServerFn({ method: "POST" })
  .inputValidator((input: { script: string; diagram: ImageDiagram; wpm?: number }) => {
    if (!input?.script?.trim()) throw new Error("Script is empty");
    if (input.script.length > 30_000) throw new Error("Script too long (max ~30k chars)");
    if (!input.diagram?.nodes?.length) throw new Error("Diagram has no nodes");
    return input;
  })
  .handler(async ({ data }) => {
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) return { ok: false as const, error: "AI is not configured." };

    const wpm = Math.max(60, Math.min(300, data.wpm ?? 160));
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

    const userMsg = `NODES:\n${nodesSummary}\n\nEDGES:\n${edgesSummary}\n\nSCRIPT:\n${data.script}`;

    try {
      const res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "google/gemini-3-flash-preview",
          messages: [
            { role: "system", content: ALIGN_SYSTEM },
            { role: "user", content: userMsg },
          ],
          tools: ALIGN_TOOLS,
          tool_choice: { type: "function", function: { name: "emit_alignment" } },
        }),
      });
      if (res.status === 429) return { ok: false as const, error: "Rate limit hit — try again." };
      if (res.status === 402) return { ok: false as const, error: "AI credits exhausted." };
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

      // Filter reveals to ids that actually exist; dedupe across segments.
      const nodeIds = new Set(data.diagram.nodes.map((n) => n.id));
      const edgeIds = new Set(data.diagram.edges.map((e) => e.id));
      const seen = new Set<string>();
      const msPerWord = 60_000 / wpm;
      let cursor = 0;
      const segments = parsed.data.segments.map((s) => {
        const dur = Math.max(600, countWords(s.text) * msPerWord);
        const reveal = s.reveal.filter((r) => {
          const key = `${r.kind}:${r.id}`;
          if (seen.has(key)) return false;
          if (r.kind === "node" && !nodeIds.has(r.id)) return false;
          if (r.kind === "edge" && !edgeIds.has(r.id)) return false;
          seen.add(key);
          return true;
        });
        const out = { text: s.text, startMs: cursor, endMs: cursor + dur, reveal };
        cursor += dur;
        return out;
      });

      const timeline: ScriptTimeline = { wpm, totalMs: cursor, segments };
      return { ok: true as const, timeline };
    } catch (err) {
      console.error("alignScriptToDiagram error", err);
      return { ok: false as const, error: "Network error. Try again." };
    }
  });
