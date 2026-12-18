/* useExportWizard — all wizard state (one reducer) and the actions that call the API.
   Requests are started from event handlers, never from effects. */
"use client";

import React from "react";
import type { Agent, CiFile, CiPostAs, CiPreview, CiTrigger } from "@devdigest/shared";
import { downloadBlob } from "@/lib/download";
import { useCiPreview, useCiZip, useExportCi } from "@/lib/hooks/ci";
import { DEFAULT_POST_AS, DEFAULT_TRIGGERS, STEP_INDEX, STEP_KEYS, type StepKey } from "./constants";
import {
  editedFiles,
  initialSelectedPath,
  isValidRepo,
  previewKey,
  requestBody,
  toggleTrigger,
  withEdit,
  withoutEdit,
  zipFilename,
  type WizardChoices,
} from "./helpers";

export type InstallMethod = "pr" | "zip";
export type InstallResult = { kind: "pr"; url: string | null } | { kind: "zip" };

export interface WizardState extends WizardChoices {
  step: StepKey;
  triggers: CiTrigger[];
  edits: Record<string, string>;
  preview: CiPreview | null;
  /** Key of the choices the current/pending preview was requested for. */
  requestedKey: string | null;
  selectedPath: string | null;
  method: InstallMethod;
  result: InstallResult | null;
}

export type WizardAction =
  | { type: "step"; step: StepKey }
  | { type: "repo"; repo: string }
  | { type: "toggleTrigger"; trigger: CiTrigger }
  | { type: "postAs"; postAs: CiPostAs }
  | { type: "previewRequested"; key: string }
  | { type: "previewLoaded"; key: string; preview: CiPreview }
  | { type: "select"; path: string }
  | { type: "edit"; file: CiFile; value: string }
  | { type: "reset"; path: string }
  | { type: "method"; method: InstallMethod }
  | { type: "installed"; result: InstallResult };

export const initialWizardState: WizardState = {
  step: "target",
  repo: "",
  triggers: [...DEFAULT_TRIGGERS],
  postAs: DEFAULT_POST_AS,
  edits: {},
  preview: null,
  requestedKey: null,
  selectedPath: null,
  method: "pr",
  result: null,
};

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case "step":
      return { ...state, step: action.step };
    case "repo":
      // Another repository means other generated files: drop the preview and its edits.
      return action.repo === state.repo
        ? state
        : { ...state, repo: action.repo, preview: null, requestedKey: null, selectedPath: null, edits: {} };
    case "toggleTrigger":
      return { ...state, triggers: toggleTrigger(state.triggers, action.trigger) };
    case "postAs":
      return { ...state, postAs: action.postAs };
    case "previewRequested":
      return { ...state, requestedKey: action.key, preview: null };
    case "previewLoaded":
      if (action.key !== state.requestedKey) return state;
      return {
        ...state,
        preview: action.preview,
        selectedPath: initialSelectedPath(action.preview.files),
      };
    case "select":
      return { ...state, selectedPath: action.path };
    case "edit":
      return { ...state, edits: withEdit(state.edits, action.file, action.value) };
    case "reset":
      return { ...state, edits: withoutEdit(state.edits, action.path) };
    case "method":
      return { ...state, method: action.method };
    case "installed":
      return { ...state, result: action.result };
  }
}

export function useExportWizard(agent: Agent) {
  const [state, dispatch] = React.useReducer(wizardReducer, initialWizardState);
  const previewRequest = useCiPreview();
  const exportCi = useExportCi();
  const zip = useCiZip();

  const stepIndex = STEP_INDEX[state.step];
  const key = previewKey(state);

  const requestPreview = () => {
    dispatch({ type: "previewRequested", key });
    previewRequest.mutate(
      { agentId: agent.id, body: requestBody(state, "open_pr") },
      { onSuccess: (preview) => dispatch({ type: "previewLoaded", key, preview }) },
    );
  };

  const goTo = (step: StepKey) => {
    // Entering Preview generates the files; coming back keeps them unless the inputs changed.
    if (step === "preview" && (state.preview == null || state.requestedKey !== key)) requestPreview();
    dispatch({ type: "step", step });
  };

  const next = () => goTo(STEP_KEYS[Math.min(stepIndex + 1, STEP_KEYS.length - 1)]!);
  const back = () => goTo(STEP_KEYS[Math.max(stepIndex - 1, 0)]!);

  const install = () => {
    if (!state.preview) return;
    const files = editedFiles(state.preview.files, state.edits);
    if (state.method === "pr") {
      exportCi.mutate(
        { agentId: agent.id, body: requestBody(state, "open_pr", files) },
        { onSuccess: (r) => dispatch({ type: "installed", result: { kind: "pr", url: r.pr_url } }) },
      );
    } else {
      zip.mutate(
        { agentId: agent.id, body: requestBody(state, "files", files) },
        {
          onSuccess: (blob) => {
            downloadBlob(blob, zipFilename(state.repo));
            dispatch({ type: "installed", result: { kind: "zip" } });
          },
        },
      );
    }
  };

  const previewPending = previewRequest.isPending;
  const installing = exportCi.isPending || zip.isPending;
  const installError = state.method === "pr" ? exportCi.error : zip.error;

  const canContinue =
    state.step === "target"
      ? isValidRepo(state.repo)
      : state.step === "preview"
        ? state.preview != null && !previewPending && !previewRequest.isError
        : state.step === "configure"
          ? state.triggers.length > 0
          : false;

  return {
    state,
    dispatch,
    stepIndex,
    next,
    back,
    install,
    canContinue,
    requestPreview,
    previewPending,
    previewError: previewRequest.isError ? previewRequest.error : null,
    installing,
    installError,
  };
}
