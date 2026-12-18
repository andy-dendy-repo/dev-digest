/* TraceBody — the Trace tab content: Configuration, Stats, Findings, Prompt
   assembly, Tool calls, and Raw output sections for one persisted RunTrace. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { RunTrace, FindingRecord } from "@devdigest/shared";
import { PROMPT_COLORS } from "../../constants";
import { useFormat } from "@/lib/use-format";
import { s } from "../../styles";
import { TraceSection } from "../TraceSection";
import { ToolCallRow } from "../ToolCallRow";
import { PromptBlock } from "../PromptBlock";
import { FindingsSection } from "../FindingsSection";
import { Row, Stat } from "../atoms";

export function TraceBody({ trace, findings }: { trace: RunTrace; findings: FindingRecord[] }) {
  const t = useTranslations("runs");
  const format = useFormat();
  const stats = trace.stats;
  const pa = trace.prompt_assembly;
  // Per-slot tokens (M2); empty on older traces, so every block hides its count.
  const tok = pa.section_tokens ?? {};
  // Project-context fields are absent on older traces.
  const skipped = trace.specs_skipped ?? [];
  return (
    <>
      <TraceSection icon="Settings" title={t("trace.configuration")}>
        <div style={s.configList}>
          <Row label={t("trace.config.model")}>
            <span className="mono" style={s.configModel}>
              {trace.config.model}
            </span>
          </Row>
          <Row label={t("trace.config.provider")}>
            <span className="mono" style={s.configProvider}>
              {trace.config.provider ?? "—"}
            </span>
          </Row>
          <Row label={t("trace.config.memoryPulled")}>
            <span>{t("trace.config.items", { count: trace.memory_pulled.length })}</span>
          </Row>
          <Row label={t("trace.config.specsRead")}>
            <div style={s.specsWrap}>
              {trace.specs_read.length === 0 ? (
                <span style={s.specsNone}>{t("trace.config.none")}</span>
              ) : (
                trace.specs_read.map((sp) => (
                  <span key={sp} className="mono" style={s.spec}>
                    {sp}
                  </span>
                ))
              )}
            </div>
          </Row>
          {skipped.length > 0 && (
            <Row label={t("trace.config.specsSkipped")}>
              <ul style={s.skippedList} aria-label={t("trace.config.specsSkipped")}>
                {skipped.map((sk) => (
                  <li key={sk.path} className="mono" style={s.spec}>
                    {sk.path} ({t.has(`trace.config.specSkipReason.${sk.reason}`) ? t(`trace.config.specSkipReason.${sk.reason}`) : sk.reason})
                  </li>
                ))}
              </ul>
            </Row>
          )}
        </div>
      </TraceSection>

      <TraceSection
        icon="Gauge"
        title={t("trace.stats")}
        right={
          <Badge color="var(--ok)" bg="var(--ok-bg)" icon="Check">
            {stats.grounding}
          </Badge>
        }
      >
        <div style={s.statsRow}>
          <Stat label={t("trace.stat.duration")} val={format.seconds(stats.duration_ms)} />
          <Stat label={t("trace.stat.tokens")} val={format.tokenSplit(stats.tokens_in, stats.tokens_out)} />
          {/* Pre-M1 traces have no cost_usd → "—". */}
          <Stat label={t("trace.stat.cost")} val={format.cost(stats.cost_usd)} />
          <Stat label={t("trace.stat.findings")} val={stats.findings} />
        </div>
      </TraceSection>

      <FindingsSection findings={findings} />

      <TraceSection icon="FileText" title={t("trace.promptAssembly")} defaultOpen={false}>
        <PromptBlock
          label={t("trace.prompt.system")}
          text={pa.system}
          color={PROMPT_COLORS.system}
          tokens={tok.system}
        />
        {pa.skills != null && (
          <PromptBlock
            label={t("trace.prompt.skills")}
            text={pa.skills}
            color={PROMPT_COLORS.skills}
            tokens={tok.skills}
            details={
              pa.skills_detail && pa.skills_detail.length > 0 ? (
                <ul style={s.promptDetails} aria-label={t("trace.prompt.skillsListLabel")}>
                  {pa.skills_detail.map((sk) => (
                    <li key={sk.id} className="mono" style={s.promptDetailItem}>
                      {t("trace.prompt.skillLine", { name: sk.name, version: sk.version, tokens: sk.tokens })}
                    </li>
                  ))}
                </ul>
              ) : undefined
            }
          />
        )}
        {pa.memory != null && (
          <PromptBlock label={t("trace.prompt.memory")} text={pa.memory} color={PROMPT_COLORS.memory} tokens={tok.memory} />
        )}
        {pa.repo_map != null && (
          <PromptBlock label={t("trace.prompt.repoMap")} text={pa.repo_map} color={PROMPT_COLORS.repoMap} tokens={tok.repo_map} />
        )}
        {pa.specs != null && (
          <PromptBlock
            label={t("trace.prompt.specs")}
            text={pa.specs}
            color={PROMPT_COLORS.specs}
            tokens={tok.specs}
            details={
              pa.specs_detail && pa.specs_detail.length > 0 ? (
                <ul style={s.promptDetails} aria-label={t("trace.prompt.specsListLabel")}>
                  {pa.specs_detail.map((sp) => (
                    <li key={sp.path} className="mono" style={s.promptDetailItem}>
                      {t("trace.prompt.specLine", { path: sp.path, tokens: sp.tokens, from: sp.from, name: sp.skill_name ?? "" })}
                    </li>
                  ))}
                </ul>
              ) : undefined
            }
          />
        )}
        {pa.callers != null && (
          <PromptBlock label={t("trace.prompt.callers")} text={pa.callers} color={PROMPT_COLORS.callers} tokens={tok.callers} />
        )}
        <PromptBlock label={t("trace.prompt.user")} text={pa.user} color={PROMPT_COLORS.user} tokens={tok.user} />
      </TraceSection>

      <TraceSection
        icon="Wrench"
        title={t("trace.toolCalls")}
        right={<Badge color="var(--text-muted)">{trace.tool_calls.length}</Badge>}
      >
        {trace.tool_calls.length === 0 ? (
          <span style={s.noToolCalls}>{t("trace.noToolCalls")}</span>
        ) : (
          trace.tool_calls.map((tc, i) => <ToolCallRow key={i} tc={tc} />)
        )}
      </TraceSection>

      <TraceSection icon="Code" title={t("trace.rawOutput")} defaultOpen={false}>
        <pre className="mono" style={s.rawPre}>
          {trace.raw_output || "—"}
        </pre>
      </TraceSection>
    </>
  );
}
