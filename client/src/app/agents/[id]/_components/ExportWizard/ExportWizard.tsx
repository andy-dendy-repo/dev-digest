/* ExportWizard — "Export to CI" modal: Target → Preview → Configure → Install.
   State and API calls live in useExportWizard; each step is a presentational component. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, ExportWizardSteps, Modal } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { ConfigureStep } from "./_components/ConfigureStep";
import { InstallStep } from "./_components/InstallStep";
import { PreviewStep } from "./_components/PreviewStep";
import { TargetStep } from "./_components/TargetStep";
import { MODAL_WIDTH, STEP_KEYS } from "./constants";
import { isEdited, isWorkflowPath } from "./helpers";
import { useExportWizard } from "./useExportWizard";

const TITLE_ID = "export-wizard-title";
const STEPS_PAD = "16px 24px";
const FOOTER_STYLE: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10 };

export function ExportWizard({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const t = useTranslations("ci");
  const w = useExportWizard(agent);
  const { state, dispatch } = w;
  const labels = STEP_KEYS.map((k) => t(`wizard.steps.${k}`));
  const files = state.preview?.files ?? null;
  const workflowEdited = !!files && files.some((f) => isWorkflowPath(f.path) && isEdited(f, state.edits));
  const done = state.result != null;

  const footer = (
    <div style={FOOTER_STYLE}>
      {!done && state.step !== "target" && (
        <Button kind="secondary" icon="ChevronLeft" onClick={w.back} disabled={w.installing}>
          {t("wizard.back")}
        </Button>
      )}
      <div style={{ marginLeft: "auto" }}>
        {done ? (
          <Button kind="primary" onClick={onClose}>
            {t("wizard.install.close")}
          </Button>
        ) : state.step === "install" ? (
          <Button kind="primary" icon="Check" onClick={w.install} disabled={w.installing || !state.preview}>
            {w.installing ? t("wizard.installing") : t("wizard.installButton")}
          </Button>
        ) : (
          <Button kind="primary" iconRight="ArrowRight" onClick={w.next} disabled={!w.canContinue}>
            {t("wizard.continue")}
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <Modal
      width={MODAL_WIDTH}
      title={t("wizard.title")}
      ariaLabelledBy={TITLE_ID}
      subtitle={t("wizard.subtitle", { agentName: agent.name })}
      onClose={onClose}
      footer={footer}
    >
      <div style={{ padding: STEPS_PAD, borderBottom: "1px solid var(--border)" }}>
        <ExportWizardSteps step={w.stepIndex} labels={labels} />
      </div>
      {state.step === "target" && <TargetStep repo={state.repo} onRepo={(repo) => dispatch({ type: "repo", repo })} />}
      {state.step === "preview" && (
        <PreviewStep
          files={files}
          pending={w.previewPending}
          error={w.previewError}
          selectedPath={state.selectedPath}
          edits={state.edits}
          onSelect={(path) => dispatch({ type: "select", path })}
          onEdit={(file, value) => dispatch({ type: "edit", file, value })}
          onReset={(path) => dispatch({ type: "reset", path })}
          onRetry={w.requestPreview}
        />
      )}
      {state.step === "configure" && state.preview && (
        <ConfigureStep
          repo={state.repo}
          triggers={state.triggers}
          postAs={state.postAs}
          secrets={state.preview.secrets}
          failOn={agent.ci_fail_on}
          locked={workflowEdited}
          onToggleTrigger={(trigger) => dispatch({ type: "toggleTrigger", trigger })}
          onPostAs={(postAs) => dispatch({ type: "postAs", postAs })}
        />
      )}
      {state.step === "install" && (
        <InstallStep
          repo={state.repo}
          fileCount={files?.length ?? 0}
          method={state.method}
          onMethod={(method) => dispatch({ type: "method", method })}
          disabled={w.installing}
          error={w.installError}
          result={state.result}
        />
      )}
    </Modal>
  );
}
