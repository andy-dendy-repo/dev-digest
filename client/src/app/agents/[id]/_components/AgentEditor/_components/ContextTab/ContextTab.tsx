/* ContextTab — project documents attached to this agent (injected, in this order,
   into every run of it). A thin wrapper over the shared ContextAttachments. */
"use client";

import React from "react";
import type { Agent } from "@devdigest/shared";
import { ContextAttachments } from "@/components/context-attachments";

export function ContextTab({ agent }: { agent: Agent }) {
  return <ContextAttachments kind="agent" ownerId={agent.id} />;
}
