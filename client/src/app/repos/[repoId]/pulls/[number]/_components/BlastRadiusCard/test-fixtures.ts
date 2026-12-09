import type { BlastRadiusResponse } from "@devdigest/shared";

/** A two-group blast response: `rateLimit` (2 callers, 2 endpoints, 1 cron), `keyFor`, and an uncalled `unused`. */
export function blastFixture(over: Partial<BlastRadiusResponse> = {}): BlastRadiusResponse {
  return {
    changed_symbols: [
      { name: "rateLimit", file: "src/rate.ts", kind: "function" },
      { name: "keyFor", file: "src/key.ts", kind: "function" },
      { name: "unused", file: "src/unused.ts", kind: "function" },
    ],
    downstream: [
      {
        symbol: "rateLimit",
        rank: 0.4,
        truncated: false,
        callers: [
          { name: "publicList", file: "src/api/public/index.ts", line: 23 },
          { name: "adminList", file: "src/api/admin.ts", line: 9 },
        ],
        endpoints_affected: ["GET /api/public/items", "GET /api/admin"],
        crons_affected: ["reset-rate-buckets (hourly)"],
      },
      {
        symbol: "keyFor",
        rank: 0.1,
        truncated: false,
        callers: [{ name: "publicList", file: "src/api/public/index.ts", line: 30 }],
        endpoints_affected: ["GET /api/public/items"],
        crons_affected: [],
      },
    ],
    summary: "3 changed symbols",
    degraded: false,
    reason: null,
    indexed_sha: "idx111",
    limits: { max_callers_per_symbol: 20, bfs_depth: 2 },
    ...over,
  };
}
