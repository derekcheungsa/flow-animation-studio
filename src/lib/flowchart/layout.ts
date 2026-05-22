import dagre from "dagre";
import type { Flowchart, LaidOutChart, LaidOutEdge, LaidOutNode } from "./types";

const PAD = 60;

function nodeSize(label: string, kind?: string) {
  const len = Math.max(label.length, (kind ?? "").length);
  const w = Math.min(260, Math.max(140, 22 + len * 8));
  const h = kind ? 64 : 48;
  return { w, h };
}

function pointsToOrthogonalPath(pts: { x: number; y: number }[]): { d: string; len: number } {
  if (pts.length < 2) return { d: "", len: 0 };
  let d = `M ${pts[0].x} ${pts[0].y}`;
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    d += ` L ${b.x} ${b.y}`;
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return { d, len };
}

export function layoutChart(chart: Flowchart): LaidOutChart {
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: chart.layout || "TB",
    nodesep: 50,
    ranksep: 80,
    marginx: PAD,
    marginy: PAD,
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const n of chart.nodes) {
    const { w, h } = nodeSize(n.label, n.kind);
    g.setNode(n.id, { width: w, height: h, label: n.label });
  }
  for (const e of chart.edges) {
    g.setEdge(e.from, e.to, { label: e.label || "" });
  }

  dagre.layout(g);

  const laidNodes: LaidOutNode[] = chart.nodes.map((n) => {
    const gn = g.node(n.id);
    return {
      ...n,
      x: gn.x - gn.width / 2,
      y: gn.y - gn.height / 2,
      w: gn.width,
      h: gn.height,
    };
  });

  const laidEdges: LaidOutEdge[] = chart.edges.map((e) => {
    const ge = g.edge(e.from, e.to);
    const pts = (ge?.points ?? []).map((p: { x: number; y: number }) => ({ x: p.x, y: p.y }));
    const { d, len } = pointsToOrthogonalPath(pts);
    return { ...e, points: pts, pathD: d, length: len };
  });

  const graph = g.graph();
  const width = graph.width || 800;
  const height = graph.height || 600;

  // Timing: topological-ish based on dagre rank
  const ranks = new Map<string, number>();
  for (const id of g.nodes()) ranks.set(id, (g.node(id) as { rank?: number }).rank ?? 0);
  const sorted = [...chart.nodes].sort((a, b) => (ranks.get(a.id)! - ranks.get(b.id)!));

  const perNode = 0.45;
  const stagger = 0.28;
  const nodeWindows = new Map<string, { start: number; end: number }>();
  sorted.forEach((n, i) => {
    const start = i * stagger;
    nodeWindows.set(n.id, { start, end: start + perNode });
  });

  const edgeWindows = new Map<string, { start: number; end: number }>();
  for (const e of chart.edges) {
    const from = nodeWindows.get(e.from);
    const to = nodeWindows.get(e.to);
    if (!from || !to) continue;
    const start = from.end - 0.1;
    const end = Math.max(start + 0.4, to.start + 0.1);
    edgeWindows.set(e.id, { start, end });
  }

  const lastEnd = Math.max(
    ...[...nodeWindows.values()].map((w) => w.end),
    ...[...edgeWindows.values()].map((w) => w.end),
    1
  );
  const duration = Math.min(12, lastEnd + 0.6);

  return { chart, nodes: laidNodes, edges: laidEdges, width, height, nodeWindows, edgeWindows, duration };
}

export function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
}

export function windowProgress(t: number, start: number, end: number) {
  if (t <= start) return 0;
  if (t >= end) return 1;
  return easeOutCubic((t - start) / (end - start));
}
