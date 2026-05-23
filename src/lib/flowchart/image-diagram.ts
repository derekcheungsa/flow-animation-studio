export interface ImageNode {
  id: string;
  label?: string;
  bbox: { x: number; y: number; w: number; h: number }; // normalized 0..1
  shape?: "rect" | "diamond" | "ellipse";
}

export interface ImageEdge {
  id: string;
  from: string;
  to: string;
  points: { x: number; y: number }[]; // normalized 0..1
}

export interface ImageDiagram {
  title?: string;
  imageWidth?: number;
  imageHeight?: number;
  nodes: ImageNode[];
  edges: ImageEdge[];
}

export interface ImageExtractResult {
  imageDataUrl: string;
  diagram: ImageDiagram;
}

export interface ScriptRevealRef {
  kind: "node" | "edge";
  id: string;
}

export interface ScriptSegment {
  text: string;
  startMs: number;
  endMs: number;
  reveal: ScriptRevealRef[];
}

export interface ScriptTimeline {
  wpm: number;
  totalMs: number;
  segments: ScriptSegment[];
}

