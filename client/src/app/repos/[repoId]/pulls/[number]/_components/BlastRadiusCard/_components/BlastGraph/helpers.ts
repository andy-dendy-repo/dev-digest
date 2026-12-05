import type { BlastDownstream } from "@devdigest/shared";

export type GraphNodeKind = "symbol" | "caller" | "endpoint" | "cron" | "more";

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  x: number;
  y: number;
  /** For `more` nodes: how many were left out. */
  count?: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  /** Symbol → endpoint/cron edges are dashed: the facts belong to the symbol's callers as a whole. */
  dashed: boolean;
}

export interface GraphLayout {
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
}

export interface GraphCaps {
  maxSymbols: number;
  maxCallers: number;
}

export const NODE_W = 190;
export const NODE_H = 30;
const COL_GAP = 70;
const ROW_GAP = 12;
const PAD = 8;

const COL_X = [PAD, PAD + NODE_W + COL_GAP, PAD + 2 * (NODE_W + COL_GAP)] as const;

/**
 * Three-column layout: changed symbols | callers | endpoints and crons.
 * Pure and deterministic. Caller nodes are shared per `file:name`; endpoints and crons per text.
 */
export function layoutGraph(downstream: BlastDownstream[], caps: GraphCaps): GraphLayout {
  const shown = downstream.slice(0, caps.maxSymbols);
  const hiddenSymbols = downstream.length - shown.length;

  const symbols: GraphNode[] = [];
  const callers = new Map<string, GraphNode>();
  const facts = new Map<string, GraphNode>();
  const more: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (from: string, to: string, dashed: boolean) => {
    const key = `${from}>${to}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ from, to, dashed });
  };

  for (const g of shown) {
    const symbolId = `s:${g.symbol}`;
    symbols.push({ id: symbolId, kind: "symbol", label: g.symbol, x: COL_X[0], y: 0 });

    const keptCallers = g.callers.slice(0, caps.maxCallers);
    for (const c of keptCallers) {
      const id = `c:${c.file}:${c.name}`;
      if (!callers.has(id)) callers.set(id, { id, kind: "caller", label: c.name, x: COL_X[1], y: 0 });
      addEdge(symbolId, id, false);
    }
    const hiddenCallers = g.callers.length - keptCallers.length;
    if (hiddenCallers > 0) {
      const id = `m:c:${g.symbol}`;
      more.push({ id, kind: "more", label: "", count: hiddenCallers, x: COL_X[1], y: 0 });
      addEdge(symbolId, id, false);
    }

    for (const e of g.endpoints_affected) {
      const id = `e:${e}`;
      if (!facts.has(id)) facts.set(id, { id, kind: "endpoint", label: e, x: COL_X[2], y: 0 });
      addEdge(symbolId, id, true);
    }
    for (const k of g.crons_affected) {
      const id = `k:${k}`;
      if (!facts.has(id)) facts.set(id, { id, kind: "cron", label: k, x: COL_X[2], y: 0 });
      addEdge(symbolId, id, true);
    }
  }

  if (hiddenSymbols > 0) {
    symbols.push({ id: "m:symbols", kind: "more", label: "", count: hiddenSymbols, x: COL_X[0], y: 0 });
  }

  const col1 = [...callers.values(), ...more.filter((n) => n.x === COL_X[1])];
  const col0 = symbols;
  const col2 = [...facts.values()];
  const place = (col: GraphNode[]) => col.forEach((n, i) => (n.y = PAD + i * (NODE_H + ROW_GAP)));
  [col0, col1, col2].forEach(place);

  const rows = Math.max(col0.length, col1.length, col2.length, 1);
  return {
    nodes: [...col0, ...col1, ...col2],
    edges,
    width: COL_X[2] + NODE_W + PAD,
    height: PAD * 2 + rows * NODE_H + (rows - 1) * ROW_GAP,
  };
}

/** Shortens a node label to fit its box; the full text stays in the node's `<title>`. */
export function fitLabel(label: string, max = 26): string {
  return label.length <= max ? label : `${label.slice(0, max - 1)}…`;
}

/** A thin S-curve between the right edge of `from` and the left edge of `to`. */
export function edgePath(from: GraphNode, to: GraphNode): string {
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}
