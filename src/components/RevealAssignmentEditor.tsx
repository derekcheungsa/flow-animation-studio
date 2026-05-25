import { useState, type DragEvent, type MouseEvent } from "react";
import type { ImageDiagram, ScriptTimeline, ScriptRevealRef } from "@/lib/flowchart/image-diagram";

interface Props {
  scriptTimeline: ScriptTimeline | null;
  diagram: ImageDiagram;
  onMove: (revealKey: string, newSentenceIdx: number) => void;
  onDelete: (revealKey: string) => void;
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

function Chip({
  r,
  diagram,
  draggable,
  dragging,
  onDragStart,
  onDragEnd,
  onDelete,
}: {
  r: ScriptRevealRef;
  diagram: ImageDiagram;
  draggable: boolean;
  dragging: boolean;
  onDragStart?: (e: DragEvent) => void;
  onDragEnd?: () => void;
  onDelete: () => void;
}) {
  const handleDeleteClick = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onDelete();
  };
  return (
    <span
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      title={draggable ? "Drag to another sentence" : undefined}
      className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full border text-[11px] select-none ${
        draggable ? "cursor-grab active:cursor-grabbing" : ""
      } ${
        dragging
          ? "opacity-40 border-primary"
          : r.kind === "edge"
          ? "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100"
          : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
      }`}
    >
      {draggable && <span className="opacity-60">⋮⋮</span>}
      <span>{labelForReveal(diagram, r)}</span>
      <button
        type="button"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={handleDeleteClick}
        title="Delete from diagram"
        className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-foreground/10 leading-none text-[13px] text-current/60 hover:text-current"
      >
        ×
      </button>
    </span>
  );
}

export function RevealAssignmentEditor({ scriptTimeline, diagram, onMove, onDelete }: Props) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [open, setOpen] = useState(true);

  const onDragStart = (e: DragEvent, key: string, fromIdx: number) => {
    setDragKey(key);
    setDragFromIdx(fromIdx);
    e.dataTransfer.effectAllowed = "move";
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

  const hasTimeline = !!scriptTimeline && scriptTimeline.segments.length > 0;

  return (
    <div className="bg-card ring-1 ring-black/5 rounded-2xl">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full px-4 py-3 flex items-center justify-between text-left"
      >
        <div>
          <p className="text-sm font-semibold">
            {hasTimeline ? "Reveal sequence" : "Diagram elements"}
          </p>
          <p className="text-xs text-muted-foreground">
            {hasTimeline
              ? "Drag a chip to move it · ✕ to delete"
              : "Click ✕ to remove a node or edge from the animation"}
          </p>
        </div>
        <span className="text-xs text-muted-foreground">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-2">
          {hasTimeline
            ? scriptTimeline!.segments.map((seg, i) => {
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
                          return (
                            <Chip
                              key={key}
                              r={r}
                              diagram={diagram}
                              draggable
                              dragging={dragKey === key}
                              onDragStart={(e) => onDragStart(e, key, i)}
                              onDragEnd={onDragEnd}
                              onDelete={() => onDelete(key)}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            : (
              <>
                {diagram.nodes.length > 0 && (
                  <div className="rounded-md border border-border bg-background px-3 py-2">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Nodes</p>
                    <div className="flex flex-wrap gap-1.5">
                      {diagram.nodes.map((n) => {
                        const r: ScriptRevealRef = { kind: "node", id: n.id };
                        const key = `node:${n.id}`;
                        return (
                          <Chip
                            key={key}
                            r={r}
                            diagram={diagram}
                            draggable={false}
                            dragging={false}
                            onDelete={() => onDelete(key)}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
                {diagram.edges.length > 0 && (
                  <div className="rounded-md border border-border bg-background px-3 py-2">
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">Edges</p>
                    <div className="flex flex-wrap gap-1.5">
                      {diagram.edges.map((e) => {
                        const r: ScriptRevealRef = { kind: "edge", id: e.id };
                        const key = `edge:${e.id}`;
                        return (
                          <Chip
                            key={key}
                            r={r}
                            diagram={diagram}
                            draggable={false}
                            dragging={false}
                            onDelete={() => onDelete(key)}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
                {diagram.nodes.length === 0 && diagram.edges.length === 0 && (
                  <p className="text-xs text-muted-foreground px-1">No elements left in the diagram.</p>
                )}
              </>
            )}
        </div>
      )}
    </div>
  );
}
