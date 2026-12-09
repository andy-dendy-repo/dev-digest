/* BlastGraph — changed symbols → callers → endpoints/crons as plain SVG (layout in helpers.ts). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { BlastDownstream } from "@devdigest/shared";
import { NODE_H, NODE_W, edgePath, fitLabel, layoutGraph, type GraphNode } from "./helpers";
import { s } from "./styles";

const CAPS = { maxSymbols: 8, maxCallers: 6 } as const;

const NODE_STROKE: Record<GraphNode["kind"], string> = {
  symbol: "var(--accent)",
  caller: "var(--border-strong)",
  endpoint: "var(--accent)",
  cron: "var(--warn)",
  more: "var(--border)",
};

export function BlastGraph({ downstream }: { downstream: BlastDownstream[] }) {
  const t = useTranslations("blast");
  const layout = layoutGraph(downstream, CAPS);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));

  return (
    <div>
      <div style={s.scroll}>
        <svg
          role="img"
          aria-label={t("graph.ariaLabel")}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          width={layout.width}
          height={layout.height}
          style={s.svg}
        >
          {layout.edges.map((e) => {
            const from = byId.get(e.from);
            const to = byId.get(e.to);
            if (!from || !to) return null;
            return (
              <path
                key={`${e.from}>${e.to}`}
                d={edgePath(from, to)}
                fill="none"
                stroke="var(--text-muted)"
                strokeWidth={1}
                strokeOpacity={0.6}
                strokeDasharray={e.dashed ? "4 3" : undefined}
              />
            );
          })}
          {layout.nodes.map((n) => {
            const label = n.kind === "more" ? t("graph.more", { count: n.count ?? 0 }) : fitLabel(n.label);
            return (
              <g key={n.id}>
                <title>{n.kind === "more" ? label : n.label}</title>
                <rect
                  x={n.x}
                  y={n.y}
                  width={NODE_W}
                  height={NODE_H}
                  rx={6}
                  fill="var(--bg-hover)"
                  stroke={NODE_STROKE[n.kind]}
                  strokeWidth={1}
                />
                <text
                  x={n.x + 10}
                  y={n.y + NODE_H / 2}
                  dominantBaseline="central"
                  className="mono"
                  fontSize={12}
                  fill={n.kind === "more" ? "var(--text-muted)" : "var(--text-primary)"}
                >
                  {label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div style={s.legend}>
        <span style={s.legendItem}>
          <span style={s.dot("var(--accent)")} />
          {t("graph.legend.symbol")}
        </span>
        <span style={s.legendItem}>
          <span style={s.dot("var(--border-strong)")} />
          {t("graph.legend.caller")}
        </span>
        <span style={s.legendItem}>
          <span style={s.dot("var(--accent)")} />
          {t("graph.legend.endpoint")}
        </span>
        <span style={s.legendItem}>
          <span style={s.dot("var(--warn)")} />
          {t("graph.legend.cron")}
        </span>
        <span style={s.legendItem}>
          <span style={s.dash} />
          {t("graph.legend.viaCallers")}
        </span>
      </div>
    </div>
  );
}
