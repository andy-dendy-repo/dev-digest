"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { parseView } from "./helpers";
import type { RunView } from "./constants";

/** The results page keeps its view (?view) and open trace (?trace) in the URL. */
export function useRunViewParams() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(search.toString());
    if (value == null) next.delete(key);
    else next.set(key, value);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  return {
    view: parseView(search.get("view")),
    traceRunId: search.get("trace"),
    setView: (view: RunView) => setParam("view", view === "columns" ? null : view),
    openTrace: (runId: string) => setParam("trace", runId),
    closeTrace: () => setParam("trace", null),
  };
}
