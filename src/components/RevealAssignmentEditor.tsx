import { useState, type DragEvent } from "react";
import type { ImageDiagram, ScriptTimeline, ScriptRevealRef } from "@/lib/flowchart/image-diagram";

interface Props {
  scriptTimeline: ScriptTimeline;
  diagram: ImageDiagram;
  onMove: (revealKey: string, newSentenceIdx: number) => void;
}

function labelForReveal(diagram: ImageDiagram, r: ScriptRevealRef): string {
  if (r.kind === "node") {
    return diagram.nodes.find((n) => n.id === r.id)?.label ?? r.id;
  }
  const e = diagram.edges.find((edge) => edge.id === r.id);
  if (!e) return r.id;
  const from = diagram.nodes.find((n) => n.id === e.from)?.label ?? e.from;
  const to = diagram.nodes.find((n) => n.id === e.to)?.label ?? e.to;
  return `${from} → ${to}`;
}

export function RevealAssignmentEditor({ scriptTimeline, diagram, onMove }: Props) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [open, setOpen] = useState(true);

  const onDragStart = (e: DragEvent, key: string, fromIdx: number) => {
    setDragKey(key);
    setDragFromIdx(fromIdx);
    e.dataTransfer.effectAllowed = "move";
    // Firefox requires non-empty payload
    e.dataTransfer.setData("text/plain", key);
  };
  const onDragEnd = () => {
    setDragKey(null);
    setDragFromIdx(null);
    setHoverIdx(null);
  };
  const onDragOver = (e: DragEvent, idx: number) => {
    if (dragKey == null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (hoverIdx !== idx) setHoverIdx(idx);
  };
  const onDrop = (e: DragEvent, idx: number) => {
    e.preventDefault();
    if (dragKey != null && dragFromIdx !== idx) onMove(dragKey, idx);
    onDragEnd();
  };

  return (
    <div className="bg-card ring-1 ring-black/5 rounded-2xl">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-4 py-3 flex items-center justify-between text-left"
      >
        <div>
          <p className="text-sm font-semibold">Reveal sequence</p>
          <p className="text-xs text-muted-foreground">
            Drag a chip to move it to a different sentence
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-2">
          {scriptTimeline.segments.map((seg, i) => {
            const isHover = hoverIdx === i && dragFromIdx !== i;
            return (
              <div
                key={i}
                onDragOver={(e) => onDragOver(e, i)}
                onDragLeave={() => hoverIdx === i && setHoverIdx(null)}
                onDrop={(e) => onDrop(e, i)}
                className={`rounded-md border px-3 py-2 text-xs transition-colors ${
                  isHover ? "border-primary bg-primary/5" : "border-border bg-background"
                }`}
              >
                <div className="flex gap-2">
                  <span className="text-muted-foreground shrink-0 w-5">{i + 1}.</span>
                  <p className="text-foreground leading-snug">{seg.text}</p>
                </div>
                {seg.reveal.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5 pl-7">
                    {seg.reveal.map((r) => {
                      const key = `${r.kind}:${r.id}`;
                      const dragging = dragKey === key;
                      return (
                        <span
                          key={key}
                          draggable
                          onDragStart={(e) => onDragStart(e, key, i)}
                          onDragEnd={onDragEnd}
                          title="Drag to another sentence"
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] cursor-grab active:cursor-grabbing select-none ${
                            dragging
                              ? "opacity-40 border-primary"
                              : r.kind === "edge"
                              ? "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100"
                              : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
                          }`}
                        >
                          <span className="opacity-60">⋮⋮</span>
                          {labelForReveal(diagram, r)}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
