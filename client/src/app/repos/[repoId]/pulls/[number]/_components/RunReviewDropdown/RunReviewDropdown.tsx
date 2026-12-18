/* RunReviewDropdown — the PR page's "Run Review" button. Opens an agent picker:
   one agent → a single run (hands the runIds up for live SSE status), two or
   more → one multi-agent run and a jump to its results page. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { useAgents } from "@/lib/hooks/agents";
import { useRunEstimates } from "@/lib/hooks/multi-agent";
import { useRunReview } from "@/lib/hooks/reviews";
import { AgentPickerPanel } from "./AgentPickerPanel";
import { enabledIds, runMode } from "./helpers";
import { s } from "./styles";

export function RunReviewDropdown({
  prId,
  size = "sm",
  kind = "primary",
  warnMerged = false,
  onRunStart,
  onRunsStarted,
  onRunSettled,
}: {
  prId: string;
  size?: "sm" | "md" | "lg";
  kind?: "primary" | "secondary";
  /** PR is already merged/closed — dim the trigger and warn, but still allow. */
  warnMerged?: boolean;
  /** Fired the moment a single-agent run is kicked off (before it completes). */
  onRunStart?: () => void;
  onRunsStarted?: (runIds: string[]) => void;
  /** Fired when a single-agent run request settles (success or error). */
  onRunSettled?: () => void;
}) {
  const t = useTranslations("prReview");
  const router = useRouter();
  const { data: agents } = useAgents();
  const { data: estimates } = useRunEstimates();
  const run = useRunReview();
  const all = agents ?? [];

  const [open, setOpen] = React.useState(false);
  const [checked, setChecked] = React.useState<string[]>([]);
  const wrapRef = React.useRef<HTMLDivElement>(null);

  // Close on an outside press or Escape while the panel is open.
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleOpen = () => {
    if (!open) setChecked(enabledIds(all));
    setOpen((o) => !o);
  };

  const toggleAgent = (agentId: string, on: boolean) =>
    setChecked((cur) => (on ? [...cur, agentId] : cur.filter((id) => id !== agentId)));

  const start = async () => {
    const mode = runMode(checked.length);
    if (mode === "none") return;
    try {
      if (mode === "single") {
        onRunStart?.();
        const res = await run.mutateAsync({ prId, agentId: checked[0] });
        setOpen(false);
        onRunsStarted?.(res.runs.map((r) => r.run_id));
      } else {
        const res = await run.mutateAsync({ prId, agentIds: checked });
        setOpen(false);
        if (res.multi_agent_run_id) router.push(`/multi-agent-review/${res.multi_agent_run_id}`);
      }
    } catch {
      // Failure: the panel and selection stay; the global mutation toast shows the error.
    } finally {
      if (mode === "single") onRunSettled?.();
    }
  };

  return (
    <div ref={wrapRef} style={s.wrap}>
      <span
        title={warnMerged ? t("runReview.mergedTooltip") : undefined}
        style={warnMerged ? { opacity: 0.6 } : undefined}
      >
        <Button
          kind={kind}
          size={size}
          iconRight="ChevronDown"
          icon="Sparkles"
          loading={run.isPending}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggleOpen}
        >
          {run.isPending ? t("runReview.running") : t("runReview.runReview")}
        </Button>
      </span>
      {open && (
        <AgentPickerPanel
          agents={all}
          estimates={estimates ?? []}
          checked={checked}
          pending={run.isPending}
          warnMerged={warnMerged}
          onToggle={toggleAgent}
          onClear={() => setChecked([])}
          onRun={start}
          onConfigure={() => router.push("/agents")}
        />
      )}
    </div>
  );
}
