# Animated Flowchart Maker

A clone of easymotion.io/flowchart-animation-maker: describe a flowchart in plain English, get an AI-generated animated diagram with path-tracing animations, refine via chat, and export to MP4.

## Pages (TanStack routes)

- `/` — Landing page (hero with live demo prompt, template gallery, "how it works", CTA)
- `/create` — Main editor: prompt input → AI generates flowchart → animated canvas preview → chat-to-refine sidebar → export controls
- `/templates/$slug` — Remix a starter template (loads preset into `/create`)
- `/projects` — (auth) saved flowcharts list
- `/login`, `/signup` — auth (email/password + Google via Lovable broker)

## Core feature: flowchart data model

A flowchart is JSON:
```
{
  nodes: [{ id, label, shape: 'rect'|'diamond'|'circle'|'pill', x, y, w, h, color }],
  edges: [{ id, from, to, label?, fromSide, toSide }],
  layout: 'TB'|'LR',
  theme: { bg, node, accent, text, font },
  aspectRatio: '16:9'|'9:16'|'1:1'
}
```

Auto-layout: use `dagre` (npm) to compute node positions from a directed graph. Edges routed as orthogonal SVG paths between node anchor points.

## AI generation (Lovable AI Gateway)

`createServerFn` `generateFlowchart({ prompt, currentChart? })`:
- Calls Lovable AI (Gemini Flash) with a strict JSON schema system prompt
- Returns full flowchart JSON
- Same function handles "refine" mode: pass current chart + chat instruction → returns updated JSON

Streaming not needed — full JSON response, then re-layout client-side.

## Animation (path tracing)

Render the chart as SVG. Animate via a single `progress` value (0→1) driven by `requestAnimationFrame`:
- Compute a topological order of nodes
- Each node gets a time window `[tStart, tEnd]` along the timeline
- Edges between scheduled nodes animate their stroke between source-node-complete and target-node-start
- Node entry: fade + scale-in spring
- Edge: `stroke-dasharray` + `stroke-dashoffset` interpolation traces the path
- Arrowhead appears at edge completion
- Total duration scales with node count (e.g., 0.6s per node, capped 8s)

Loop the animation in the preview. Playback controls: play/pause/scrub/restart.

## MP4 export (browser-native)

Render the SVG into an offscreen `<canvas>` frame-by-frame (use `canvg` or hand-drawn canvas commands derived from the same shape/edge model — simpler to render to canvas directly than convert SVG).

Approach:
1. Build a `renderFrame(ctx, progress)` function that draws the entire flowchart state for a given progress value (reused by the live SVG and the canvas exporter)
2. For export: create a canvas at target resolution (1920×1080 for 16:9, etc.), use `MediaRecorder` on `canvas.captureStream(30)` to record 30fps webm
3. Drive `requestAnimationFrame` to advance `progress`, render each frame, hold final frame for ~1s, stop recorder
4. Convert webm→mp4 in-browser via `@ffmpeg/ffmpeg` (WASM) and trigger download

No server-side rendering — fully browser-based as easymotion does.

## Chat-to-refine sidebar (on `/create`)

- Right-side panel with chat history
- Each user message → calls `generateFlowchart` with `currentChart` + instruction
- New JSON swaps in, animation re-runs from scratch
- Quick-action chips: "Change to dark theme", "Make horizontal", "Add error branch"

## Templates

Seed 7 templates matching easymotion's list (Approval Workflow, Skill Tree, Product Development Flow, Project Breakdown, App User Flow, Lifecycle, Hiring). Each stored as a static JSON file under `src/data/templates/`. "Remix" opens `/create` preloaded with the template JSON.

## Backend (Lovable Cloud / Supabase)

Tables:
- `profiles` (id, display_name, avatar_url) — auto-created on signup
- `projects` (id, user_id, name, chart_json, created_at, updated_at)

RLS: users can CRUD only their own `projects`. Read access to templates is via static files, not DB.

Auth: email/password + Google sign-in (via Lovable broker). `/projects` is gated under `_authenticated` layout.

## Design direction

Editorial dark UI inspired by Linear/Vercel:
- Background: near-black with subtle radial gradient
- Accent: electric green or warm amber (single accent)
- Display font: Geist or Inter Display; body: Inter
- Generous whitespace on landing; dense functional layout on `/create`
- Live looping flowchart animation on hero as the product demo

I'll generate 3 design directions before building so you can pick.

## Build order

1. Enable Lovable Cloud + scaffold auth (login/signup, `_authenticated` layout)
2. Create flowchart data model, dagre-based layout, SVG renderer + path-tracing animation (no AI yet — use a hardcoded sample chart)
3. Build `/create` page with side-by-side editor + animated preview
4. Wire Lovable AI Gateway for `generateFlowchart` (initial + refine)
5. Add chat sidebar
6. Add MP4 export (canvas renderer + MediaRecorder + ffmpeg.wasm)
7. Seed templates + `/templates/$slug` remix flow
8. Build landing page with live hero demo
9. Add `/projects` save/load
10. Polish: aspect ratio toggle, theme presets, loading states

## Technical notes

- `dagre` for graph layout, SVG for live preview, canvas+MediaRecorder+ffmpeg.wasm for export
- All AI calls via `createServerFn` using `process.env.LOVABLE_API_KEY` against the Lovable AI Gateway (no separate API key from user)
- ffmpeg.wasm is heavy (~30MB) — lazy-load only when user clicks export
- Animation timeline is deterministic (single progress value), so live preview and exported video are pixel-identical

## Scope notes for v1

- Single-flowchart-per-project (no multi-scene timeline)
- Fixed animation style (path tracing) — animation-style presets deferred
- Export at 1080p, 30fps, MP4
- No audio/voiceover
- No collaborative editing
