import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { SiteHeader } from "@/components/SiteHeader";
import { FlowchartCanvas } from "@/components/FlowchartCanvas";
import { FlowchartChat } from "@/components/FlowchartChat";
import { FlowchartExport } from "@/components/FlowchartExport";
import { DiagramUploader } from "@/components/DiagramUploader";
import { AnimatedImageCanvas, type AnimatedImageCanvasHandle } from "@/components/AnimatedImageCanvas";
import { ImageDiagramExport } from "@/components/ImageDiagramExport";
import { ScriptPanel } from "@/components/ScriptPanel";
import { RevealAssignmentEditor } from "@/components/RevealAssignmentEditor";
import { MusicPanel } from "@/components/MusicPanel";
import { SAMPLE_CHART, getTemplate } from "@/lib/flowchart/templates";
import type { Flowchart } from "@/lib/flowchart/types";
import type { ImageExtractResult, ScriptTimeline } from "@/lib/flowchart/image-diagram";
import { generateFlowchart, editImageDiagram, alignScriptToDiagram } from "@/lib/flowchart/ai.functions";
import { synthesizeNarration } from "@/lib/flowchart/tts.functions";
import { generateMusic } from "@/lib/flowchart/music.functions";
import { buildSentenceTimings } from "@/lib/flowchart/sentence-timings";
import { saveProject, getProject } from "@/lib/flowchart/projects.functions";
import { DEFAULT_SETTINGS, type VoiceSettings } from "@/types/voiceover";
import { VoiceSettingsPanel } from "@/components/VoiceSettingsPanel";


const searchSchema = z.object({
  prompt: z.string().optional(),
  template: z.string().optional(),
  id: z.string().uuid().optional(),
});

export const Route = createFileRoute("/create")({
  validateSearch: searchSchema,
  component: CreatePage,
  head: () => ({ meta: [{ title: "Create — Kinetic" }] }),
});

function CreatePage() {
  const search = useSearch({ from: "/create" });
  const generate = useServerFn(generateFlowchart);
  const editImage = useServerFn(editImageDiagram);
  const alignScript = useServerFn(alignScriptToDiagram);
  const synthesize = useServerFn(synthesizeNarration);
  const genMusic = useServerFn(generateMusic);
  const save = useServerFn(saveProject);
  const load = useServerFn(getProject);

  const [chart, setChart] = useState<Flowchart | null>(null);
  const [imageResult, setImageResult] = useState<ImageExtractResult | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const [animSpeed, setAnimSpeed] = useState(1);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("Untitled flowchart");
  const [projectId, setProjectId] = useState<string | undefined>(search.id);
  const [script, setScript] = useState("");
  const [wpm, setWpm] = useState(160);
  const [scriptTimeline, setScriptTimeline] = useState<ScriptTimeline | null>(null);
  const [alignedScript, setAlignedScript] = useState<string>("");
  const [aligning, setAligning] = useState(false);
  // User-supplied reveal overrides. Keyed by "kind:id"; value is the target
  // sentence text. Sent to alignScriptToDiagram so they survive re-aligns.
  const [revealOverrides, setRevealOverrides] = useState<Record<string, string>>({});
  // Natural pixel dimensions of the imported image — used to size the preview
  // wrapper to the image's aspect so there's no letterboxing whitespace.
  const [imageSize, setImageSize] = useState<{ w: number; h: number } | null>(null);
  // Background music — plays under narration with auto-ducking.
  const [musicBlob, setMusicBlob] = useState<Blob | null>(null);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [musicName, setMusicName] = useState<string | null>(null);
  const [musicVolume, setMusicVolume] = useState(0.5);
  const [voice, setVoice] = useState<VoiceSettings>(DEFAULT_SETTINGS);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioDuration, setAudioDuration] = useState<number | null>(null);
  const imageCanvasRef = useRef<AnimatedImageCanvasHandle | null>(null);

  // Load template if provided
  useEffect(() => {
    if (search.template) {
      const tpl = getTemplate(search.template);
      if (tpl) {
        setChart(tpl.chart);
        setName(tpl.name);
        setAnimKey((k) => k + 1);
      }
    }
  }, [search.template]);

  // Load saved project
  useEffect(() => {
    if (!search.id) return;
    load({ data: { id: search.id } }).then((data) => {
      setName(data.name);
      setChart(data.chart);
      setAnimKey((k) => k + 1);
      setProjectId(search.id);
    }).catch(() => toast.error("Couldn't load project"));
  }, [search.id]);

  // Measure the imported image's natural aspect so the preview wrapper can
  // match it (no letterboxing inside the preview tile).
  useEffect(() => {
    if (!imageResult) { setImageSize(null); return; }
    const img = new Image();
    img.onload = () => setImageSize({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = imageResult.imageDataUrl;
  }, [imageResult]);

  // Initial prompt from landing
  useEffect(() => {
    if (search.prompt && !chart) {
      runGenerate(search.prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function tryParseSpeed(prompt: string): number | null {
    const p = prompt.toLowerCase().trim();
    // explicit multipliers: "2x", "0.5x", "by 2x", "1.5 times"
    const mul = p.match(/(\d+(?:\.\d+)?)\s*(?:x|times|×)/);
    if (mul) {
      const n = parseFloat(mul[1]);
      if (n > 0 && n < 20) {
        if (/slow(er)?|slower|slow down/.test(p)) return Math.max(0.1, animSpeed / n);
        if (/faster|speed up|quicker/.test(p)) return Math.min(4, animSpeed * n);
        // Bare "set to 2x" → absolute
        return Math.max(0.1, Math.min(4, n));
      }
    }
    if (/(reset|normal).*speed|speed.*(reset|normal)/.test(p)) return 1;
    if (/slow(er)?( it)?( down)?$|slow down/.test(p)) return Math.max(0.1, animSpeed / 1.5);
    if (/(faster|speed it up|speed up)$/.test(p)) return Math.min(4, animSpeed * 1.5);
    return null;
  }

  async function runGenerate(prompt: string) {
    if (!prompt.trim()) return;

    // Handle animation-speed commands locally — they're not image edits.
    const newSpeed = tryParseSpeed(prompt);
    if (newSpeed !== null) {
      setAnimSpeed(newSpeed);
      toast.success(`Animation speed: ${newSpeed.toFixed(2)}×`);
      return;
    }

    setLoading(true);
    try {
      // If an imported image is active, edit its diagram in-place (preserves bboxes/background).
      if (imageResult) {
        const res = await editImage({ data: { prompt, current: imageResult.diagram, imageDataUrl: imageResult.imageDataUrl } });
        if (!res.ok) { toast.error(res.error); return; }
        setImageResult(res.result);
        setAnimKey((k) => k + 1);
        return;
      }
      const res = await generate({ data: { prompt, currentChart: chart } });
      if (!res.ok) { toast.error(res.error); return; }
      setChart(res.chart);
      setAnimKey((k) => k + 1);
      if (!chart && res.chart.title) setName(res.chart.title);
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    if (!chart) return;
    try {
      const res = await save({ data: { id: projectId, name, chart } });
      setProjectId(res.id);
      toast.success("Saved");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SiteHeader />
      <div className="flex-1 flex flex-col lg:flex-row max-w-[1600px] w-full mx-auto p-4 gap-4">
        {/* Main preview */}
        <div className="flex-1 flex flex-col gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 bg-transparent text-base font-semibold tracking-tight outline-none px-2 py-1 rounded hover:bg-accent focus:bg-accent"
            />
            <button onClick={handleSave} disabled={!chart} className="text-sm px-3 py-1.5 rounded-md border border-border hover:bg-accent disabled:opacity-50">
              Save
            </button>
            {imageResult ? (
              <ImageDiagramExport
                canvasRef={imageCanvasRef}
                fileName={name}
                disabled={!imageResult}
                audioBlob={audioBlob}
                audioDuration={audioDuration}
                musicBlob={musicBlob}
                musicVolume={musicVolume}
              />
            ) : (
              <FlowchartExport chart={chart} fileName={name} />
            )}
          </div>
          <div
            className={`bg-zinc-50 ring-1 ring-black/5 rounded-2xl p-2 flex items-center justify-center ${
              imageResult || chart ? "flex-1 max-h-[60vh] min-h-[280px]" : "min-h-[280px]"
            }`}
          >
            {imageResult ? (
              <AnimatedImageCanvas
                ref={imageCanvasRef}
                imageDataUrl={imageResult.imageDataUrl}
                diagram={imageResult.diagram}
                loop
                className="w-full h-full"
                showControls
                animationKey={animKey}
                speed={animSpeed}
                onSpeedChange={setAnimSpeed}
                scriptTimeline={scriptTimeline}
                narrationAudioUrl={audioUrl}
                musicUrl={musicUrl}
                musicVolume={musicVolume}
              />
            ) : chart ? (
              <FlowchartCanvas chart={chart} loop className="w-full h-full" showControls animationKey={animKey} />
            ) : (
              <div className="text-center text-muted-foreground">
                <p className="text-sm mb-2">Describe your flowchart on the right →</p>
                <button onClick={() => { setChart(SAMPLE_CHART); setAnimKey((k) => k + 1); }} className="text-xs underline">
                  Or load a sample
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Chat sidebar */}
        <div className="lg:w-[380px] shrink-0 flex flex-col gap-3">
          <DiagramUploader
            onExtracted={(r) => {
              setImageResult(r);
              setChart(null);
              setAnimKey((k) => k + 1);
              setName(r.diagram.title ?? "Imported diagram");
              setScriptTimeline(null);
              setAlignedScript("");
              setRevealOverrides({});
              if (audioUrl) URL.revokeObjectURL(audioUrl);
              setAudioUrl(null);
              setAudioBlob(null);
              setAudioDuration(null);
            }}
          />
          <ScriptPanel
            script={script}
            onScriptChange={setScript}
            wpm={wpm}
            onWpmChange={setWpm}
            loading={aligning}
            hasTimeline={!!scriptTimeline}
            stale={!!scriptTimeline && script !== alignedScript}
            disabled={!imageResult}
            onClear={() => {
              setScriptTimeline(null);
              setAlignedScript("");
              setRevealOverrides({});
              setAnimKey((k) => k + 1);
              if (audioUrl) URL.revokeObjectURL(audioUrl);
              setAudioUrl(null);
              setAudioBlob(null);
              setAudioDuration(null);
            }}
            onAlign={async () => {
              if (!imageResult || !script.trim()) return;
              setAligning(true);
              try {
                // Run mapping + TTS in parallel — mapping doesn't need audio,
                // and we want both for precise timing reconciliation.
                const [res, tts] = await Promise.all([
                  alignScript({ data: { script, diagram: imageResult.diagram, wpm, overrides: revealOverrides } }),
                  synthesize({
                    data: {
                      text: script,
                      voiceId: voice.voiceId,
                      modelId: voice.modelId,
                      stability: voice.stability,
                      similarityBoost: voice.similarityBoost,
                      style: voice.style,
                    },
                  }),
                ]);
                if (!res.ok) { toast.error(res.error); return; }

                let nextTimeline = res.timeline;
                let nextBlob: Blob | null = null;
                let nextDuration: number | null = null;
                let nextUrl: string | null = null;

                if (tts.ok) {
                  const bin = Uint8Array.from(atob(tts.audioBase64), (c) => c.charCodeAt(0));
                  nextBlob = new Blob([bin], { type: tts.mimeType });
                  nextUrl = URL.createObjectURL(nextBlob);
                  nextDuration = await Promise.race([
                    new Promise<number>((resolve) => {
                      const a = new Audio(nextUrl!);
                      a.addEventListener("loadedmetadata", () => resolve(a.duration || 0), { once: true });
                      a.addEventListener("error", () => resolve(0), { once: true });
                    }),
                    new Promise<number>((resolve) => setTimeout(() => resolve(0), 5_000)),
                  ]);

                  // Preferred path: derive per-sentence timings from real
                  // ElevenLabs char timestamps. Falls back to linear scale
                  // if alignment is missing or doesn't match the script.
                  const timings = buildSentenceTimings(script, tts.alignment);
                  const usedCharTimings =
                    timings && timings.length === res.timeline.segments.length;
                  if (usedCharTimings) {
                    const last = timings![timings!.length - 1];
                    nextTimeline = {
                      ...res.timeline,
                      totalMs: Math.max(last.endMs, (nextDuration ?? 0) * 1000),
                      segments: res.timeline.segments.map((s, i) => ({
                        ...s,
                        startMs: timings![i].startMs,
                        endMs: timings![i].endMs,
                      })),
                    };
                    console.log("[align] using ElevenLabs char-level timings");
                  } else if (nextDuration && nextDuration > 0.5 && res.timeline.totalMs > 0) {
                    const scale = (nextDuration * 1000) / res.timeline.totalMs;
                    nextTimeline = {
                      ...res.timeline,
                      totalMs: nextDuration * 1000,
                      segments: res.timeline.segments.map((s) => ({
                        ...s,
                        startMs: s.startMs * scale,
                        endMs: s.endMs * scale,
                      })),
                    };
                    console.log(
                      `[align] char timings unavailable (alignment=${!!tts.alignment}); scaled by audio duration ${nextDuration.toFixed(2)}s`
                    );
                  }
                } else {
                  toast.message(`Narration audio failed: ${tts.error}`);
                }

                if (audioUrl) URL.revokeObjectURL(audioUrl);
                setAudioBlob(nextBlob);
                setAudioUrl(nextUrl);
                setAudioDuration(nextDuration);
                setScriptTimeline(nextTimeline);
                setAlignedScript(script);
                // Snapshot every current placement as an override so the next
                // Re-align preserves the user's full arrangement instead of
                // letting the AI re-decide untouched elements. Overrides for
                // elements whose sentence text no longer exists (after script
                // edits) will silently drop on the server side.
                const snapshotOverrides: Record<string, string> = {};
                for (const seg of nextTimeline.segments) {
                  for (const r of seg.reveal) {
                    snapshotOverrides[`${r.kind}:${r.id}`] = seg.text;
                  }
                }
                setRevealOverrides(snapshotOverrides);
                setAnimKey((k) => k + 1);
                toast.success(`Aligned ${nextTimeline.segments.length} segments${nextBlob ? " · audio ready" : ""}`);
              } finally {
                setAligning(false);
              }
            }}
          />
          {imageResult && (
            <RevealAssignmentEditor
              scriptTimeline={scriptTimeline}
              diagram={imageResult.diagram}
              onMove={(revealKey, newSentenceIdx) => {
                if (!scriptTimeline) return;
                const target = scriptTimeline.segments[newSentenceIdx];
                if (!target) return;
                const colon = revealKey.indexOf(":");
                if (colon < 0) return;
                const kind = revealKey.slice(0, colon) as "node" | "edge";
                const id = revealKey.slice(colon + 1);
                // Update local timeline: remove from any segment, then add to target.
                const nextSegments = scriptTimeline.segments.map((seg, i) => {
                  const filtered = seg.reveal.filter(
                    (r) => !(r.kind === kind && r.id === id),
                  );
                  if (i === newSentenceIdx && !filtered.some((r) => r.kind === kind && r.id === id)) {
                    return { ...seg, reveal: [...filtered, { kind, id }] };
                  }
                  return { ...seg, reveal: filtered };
                });
                setScriptTimeline({ ...scriptTimeline, segments: nextSegments });
                setAnimKey((k) => k + 1);
                setRevealOverrides((prev) => ({ ...prev, [revealKey]: target.text }));
              }}
              onDelete={(revealKey) => {
                if (!imageResult) return;
                const colon = revealKey.indexOf(":");
                if (colon < 0) return;
                const kind = revealKey.slice(0, colon) as "node" | "edge";
                const id = revealKey.slice(colon + 1);
                // Compute removed ids: the target itself + (if node) any edges
                // touching it. Cascade keeps the diagram referentially consistent.
                const removed = new Set<string>([`${kind}:${id}`]);
                const diagram = imageResult.diagram;
                let nextEdges = diagram.edges;
                let nextNodes = diagram.nodes;
                if (kind === "node") {
                  nextNodes = diagram.nodes.filter((n) => n.id !== id);
                  nextEdges = diagram.edges.filter((e) => {
                    if (e.from === id || e.to === id) {
                      removed.add(`edge:${e.id}`);
                      return false;
                    }
                    return true;
                  });
                } else {
                  nextEdges = diagram.edges.filter((e) => e.id !== id);
                }
                setImageResult({
                  ...imageResult,
                  diagram: { ...diagram, nodes: nextNodes, edges: nextEdges },
                });
                if (scriptTimeline) {
                  const nextSegments = scriptTimeline.segments.map((seg) => ({
                    ...seg,
                    reveal: seg.reveal.filter((r) => !removed.has(`${r.kind}:${r.id}`)),
                  }));
                  setScriptTimeline({ ...scriptTimeline, segments: nextSegments });
                }
                setRevealOverrides((prev) => {
                  const next = { ...prev };
                  for (const key of removed) delete next[key];
                  return next;
                });
                setAnimKey((k) => k + 1);
              }}
            />
          )}
          <MusicPanel
            fileName={musicName}
            url={musicUrl}
            volume={musicVolume}
            onVolumeChange={setMusicVolume}
            onFile={(blob, name) => {
              if (musicUrl) URL.revokeObjectURL(musicUrl);
              if (blob) {
                setMusicBlob(blob);
                setMusicUrl(URL.createObjectURL(blob));
                setMusicName(name);
              } else {
                setMusicBlob(null);
                setMusicUrl(null);
                setMusicName(null);
              }
            }}
            onGenerate={async (prompt, duration) => {
              const res = await genMusic({ data: { prompt, duration } });
              if (!res.ok) {
                toast.error(res.error);
                return;
              }
              const bin = Uint8Array.from(atob(res.audioBase64), (c) => c.charCodeAt(0));
              const blob = new Blob([bin], { type: res.mimeType });
              if (musicUrl) URL.revokeObjectURL(musicUrl);
              setMusicBlob(blob);
              setMusicUrl(URL.createObjectURL(blob));
              const trimmed = prompt.length > 40 ? `${prompt.slice(0, 40)}…` : prompt;
              setMusicName(`Generated · ${trimmed}`);
              toast.success(`Generated ${duration}s of music`);
            }}
          />
          <VoiceSettingsPanel settings={voice} onChange={setVoice} disabled={aligning} />
          <FlowchartChat
            onSubmit={runGenerate}
            loading={loading}
            hasChart={!!chart || !!imageResult}
          />
        </div>

      </div>
    </div>
  );
}
