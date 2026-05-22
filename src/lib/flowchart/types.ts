export type NodeShape = "rect" | "diamond" | "pill" | "circle";

export interface FlowNode {
  id: string;
  label: string;
  shape?: NodeShape;
  /** semantic label shown above title, e.g. "TRIGGER", "DECISION" */
  kind?: string;
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export type LayoutDir = "TB" | "LR";

export interface Flowchart {
  title?: string;
  layout: LayoutDir;
  nodes: FlowNode[];
  edges: FlowEdge[];
  aspectRatio?: "16:9" | "9:16" | "1:1";
}

export interface LaidOutNode extends FlowNode {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LaidOutEdge extends FlowEdge {
  points: { x: number; y: number }[];
  pathD: string;
  length: number;
}

export interface LaidOutChart {
  chart: Flowchart;
  nodes: LaidOutNode[];
  edges: LaidOutEdge[];
  width: number;
  height: number;
  /** per-node timing window in seconds */
  nodeWindows: Map<string, { start: number; end: number }>;
  edgeWindows: Map<string, { start: number; end: number }>;
  /** total duration in seconds */
  duration: number;
}
